import * as Sentry from '@sentry/node'
import { callModel, estimateCostUsd, getSentryProviderName, inferProvider, stripProviderPrefix } from './providers.js'

export class BudgetStop extends Error {}

function resolveTarget(rawModel, defaultProvider) {
  const raw = String(rawModel || '').trim()
  const hasExplicitPrefix = /^(gemini|openai|anthropic|ollama):/i.test(raw)
  const provider = hasExplicitPrefix ? inferProvider(raw, '') : defaultProvider
  return { provider, model: stripProviderPrefix(raw) }
}

export function createMeter(opts = {}) {
  const limit = opts.maxTokenBudget ?? 20000
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error('Expected a positive integer token budget')
  const maxCostUsd = opts.maxCostUsd != null && opts.maxCostUsd !== '' ? Number(opts.maxCostUsd) : null
  if (maxCostUsd !== null && (!Number.isFinite(maxCostUsd) || maxCostUsd <= 0))
    throw Error('Expected a positive numeric maxCostUsd')
  const usage = {
    limit,
    total: 0,
    cachedInput: 0,
    estimatedCostUsd: 0,
    maxCostUsd,
    calls: [],
    byRole: {},
    stopped: false,
    overrun: false
  }
  const primary = stripProviderPrefix(opts.model || 'gemini-3.5-flash-lite')
  const defaultProvider = inferProvider(opts.model || primary, opts.provider)
  const invoke = opts.call || callModel
  async function ask(
    role,
    systemInstruction,
    prompt,
    { tool = null, max = 3000, escalate = false, reserve = 0, cachedPrefix = '', cachePrefix = false, thinkingMode: explicitThinking = '' } = {}
  ) {
    const rawChosen =
      (escalate && opts.escalationModel) ||
      ((role === 'review' || role === 'review_check' || role === 'adjudicate') && opts.reviewModel) ||
      ((role === 'probe' || role === 'validate') && opts.probeModel) ||
      primary
    const { provider, model } = resolveTarget(rawChosen, defaultProvider)
    const tools = tool ? [tool] : null
    const fullText = cachedPrefix ? [cachedPrefix, prompt].filter(Boolean).join('\n') : prompt
    const userMsg = cachedPrefix
      ? { role: 'user', text: fullText, cachedPrefix, dynamicSuffix: prompt }
      : { role: 'user', text: fullText }
    const messages = [userMsg]
    const bytes = Buffer.byteLength(JSON.stringify({ systemInstruction, messages: [{ role: 'user', text: fullText }], tools }))
    // Estimate includes tool definitions and leaves headroom for provider framing.
    const forecast = Math.ceil(bytes / 2.25) + 160
    const maxOutputTokens = Math.min(max, limit - usage.total - forecast - reserve)
    if (usage.stopped || usage.overrun || maxOutputTokens < 128) {
      usage.stopped = true
      usage.refused = { role, forecast, reserve }
      throw new BudgetStop('Insufficient budget for ' + role)
    }
    if (maxCostUsd !== null) {
      const est = estimateCostUsd(model, { provider, inputTokens: forecast, outputTokens: Math.min(maxOutputTokens, 600) })
      if (est !== null && usage.estimatedCostUsd + est > maxCostUsd) {
        usage.stopped = true
        usage.refused = { role, forecast, reserve, reason: 'cost_limit' }
        throw new BudgetStop('Cost limit reached for ' + role)
      }
    }
    const attrs = {
      'gen_ai.operation.name': 'invoke_agent',
      'gen_ai.agent.name': role,
      'gen_ai.provider.name': getSentryProviderName(provider),
      'gen_ai.request.model': model,
      'honestpatch.predicted_input': forecast,
      'honestpatch.remaining': limit - usage.total
    }
    return Sentry.startSpan(
      { op: 'gen_ai.invoke_agent', name: 'invoke_agent ' + role, attributes: attrs },
      async (agent) =>
        Sentry.startSpan(
          { op: 'gen_ai.chat', name: 'chat ' + model, attributes: { ...attrs, 'gen_ai.operation.name': 'chat' } },
          async (span) => {
            const start = performance.now()
            const isV9 = opts.variant === 'v9'
            const isArbiterRole = role === 'validate' || role === 'adjudicate'
            const thinkingMode = explicitThinking || (isV9 ? (isArbiterRole ? 'bounded' : 'minimal') : '')
            const res = await invoke({
              provider,
              model,
              apiKey: provider === defaultProvider ? opts.apiKey : '',
              baseUrl: provider === defaultProvider ? opts.baseUrl : '',
              systemInstruction,
              messages,
              tools,
              forceToolName: tool?.name,
              maxOutputTokens,
              temperature: 0.1,
              cachePrefix: Boolean(cachePrefix || cachedPrefix),
              compactThinking: opts.variant === 'v8' && !(escalate && opts.escalationModel),
              ...(thinkingMode ? { thinkingMode } : {})
            })
            const input = res.inputTokens ?? 0,
              cachedInput = res.cachedInputTokens ?? 0,
              output = res.outputTokens ?? 0
            const total = Math.max(input + output, res.totalTokens || 0)
            const actualModel = res.actualModel || res.model || model
            const costUsd = estimateCostUsd(actualModel, {
              provider,
              inputTokens: input,
              cachedInputTokens: cachedInput,
              outputTokens: output
            })
            const entry = {
              role,
              provider,
              model: actualModel,
              forecast,
              maxOutputTokens,
              input,
              cachedInput,
              output,
              total,
              ...(res.truncated ? { truncated: true } : {}),
              ...(costUsd !== null ? { costUsd } : {}),
              ms: Math.round(performance.now() - start)
            }
            usage.calls.push(entry)
            usage.total += total
            usage.cachedInput += cachedInput
            if (costUsd !== null) usage.estimatedCostUsd = Math.round((usage.estimatedCostUsd + costUsd) * 1e6) / 1e6
            usage.overrun = usage.total > limit || (maxCostUsd !== null && usage.estimatedCostUsd > maxCostUsd)
            const totals = (usage.byRole[role] ??= { input: 0, cachedInput: 0, output: 0, total: 0, calls: 0 })
            totals.input += input
            totals.cachedInput += cachedInput
            totals.output += output
            totals.total += total
            totals.calls++
            const metrics = {
              'gen_ai.usage.input_tokens': input,
              'gen_ai.usage.output_tokens': output,
              'gen_ai.usage.total_tokens': total,
              'gen_ai.response.model': entry.model,
              'honestpatch.budget_overrun': usage.overrun
            }
            span.setAttributes(metrics)
            agent.setAttributes(metrics)
            if (!Number.isSafeInteger(total) || total < 1) {
              usage.stopped = true
              throw new BudgetStop('Provider did not report token usage')
            }
            return res
          }
        )
    )
  }
  return { usage, ask }
}
