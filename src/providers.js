const PROVIDER_SENTRY_NAMES = {
  gemini: 'gcp.gemini',
  openai: 'openai',
  anthropic: 'anthropic',
  ollama: 'ollama'
}

const DEFAULT_BASE_URLS = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  ollama: 'http://127.0.0.1:11434'
}

export function getSentryProviderName(provider) {
  return PROVIDER_SENTRY_NAMES[provider] || provider || 'unknown'
}

export function inferProvider(model = '', explicitProvider = '') {
  const cleanExplicit = String(explicitProvider || '')
    .trim()
    .toLowerCase()
  if (cleanExplicit) {
    if (cleanExplicit === 'google' || cleanExplicit === 'gcp.gemini') return 'gemini'
    if (cleanExplicit === 'claude') return 'anthropic'
    if (cleanExplicit in PROVIDER_SENTRY_NAMES) return cleanExplicit
    throw new Error(`Unsupported LLM provider: ${explicitProvider}`)
  }

  const m = String(model || '').trim()
  const prefixMatch = m.match(/^(gemini|openai|anthropic|ollama):(.+)$/i)
  if (prefixMatch) {
    return prefixMatch[1].toLowerCase()
  }

  const lower = m.toLowerCase()
  if (lower.startsWith('claude')) return 'anthropic'
  if (/^(gpt-|o1\b|o3\b|o4\b|chatgpt-)/.test(lower)) return 'openai'
  if (lower.startsWith('gemini') || lower.startsWith('gemma')) return 'gemini'
  if (lower.includes(':')) return 'ollama'
  return 'gemini'
}

export function isOpenAiReasoningModel(model = '') {
  const clean = stripProviderPrefix(model).toLowerCase()
  return /^(?:o1|o3|o4)(?:$|[-_])|^gpt-5(?:$|[-_])/.test(clean)
}

// Reference pricing in USD per 1M tokens [input, cachedInput, output]. Used only for optional budget caps and reporting.
const MODEL_PRICING_PER_1M = [
  [/gemini-3\.5-flash-lite|gemini-3\.1-flash-lite|gemini-2\.5-flash-lite|gemini-flash-lite-latest/i, [0.1, 0.025, 0.4]],
  [/gemini-3\.[5-9]-flash|gemini-3-flash|gemini-2\.5-flash|gemini-flash-latest/i, [0.3, 0.075, 2.5]],
  [/gemini-3\.5-pro|gemini-2\.5-pro/i, [1.25, 0.31, 10.0]],
  [/gemma-/i, [0.0, 0.0, 0.0]],
  [/gpt-5-nano|gpt-4\.1-nano/i, [0.1, 0.025, 0.4]],
  [/gpt-5-mini/i, [0.25, 0.0625, 2.0]],
  [/gpt-4o-mini|gpt-4\.1-mini/i, [0.15, 0.0375, 0.6]],
  [/gpt-5\b/i, [1.25, 0.125, 10.0]],
  [/gpt-4o|gpt-4\.1/i, [2.0, 0.5, 8.0]],
  [/o3-mini|o4-mini/i, [1.1, 0.275, 4.4]],
  [/o1|o3/i, [10.0, 2.5, 40.0]],
  [/claude-.*haiku/i, [0.8, 0.08, 4.0]],
  [/claude-.*sonnet/i, [3.0, 0.3, 15.0]],
  [/claude-.*opus/i, [15.0, 1.5, 75.0]]
]

export function estimateCostUsd(model = '', { inputTokens = 0, cachedInputTokens = 0, outputTokens = 0, provider = '' } = {}) {
  const p = inferProvider(model, provider)
  if (p === 'ollama') return 0
  const clean = stripProviderPrefix(model)
  const hit = MODEL_PRICING_PER_1M.find(([re]) => re.test(clean))
  if (!hit) return null
  const [inRate, cachedRate, outRate] = hit[1]
  const cached = Math.min(Math.max(0, cachedInputTokens || 0), Math.max(0, inputTokens || 0))
  const uncached = Math.max(0, (inputTokens || 0) - cached)
  const usd = (uncached * inRate + cached * cachedRate + Math.max(0, outputTokens || 0) * outRate) / 1_000_000
  return Math.round(usd * 1e6) / 1e6
}

export function stripProviderPrefix(model = '') {
  return String(model || '')
    .trim()
    .replace(/^(gemini|openai|anthropic|ollama):/i, '')
}

export function resolveApiKey(provider, explicitKey = '') {
  const clean = String(explicitKey || '').trim()
  if (clean) return clean
  if (provider === 'gemini') return String(process.env.GEMINI_API_KEY || '').trim()
  if (provider === 'openai') return String(process.env.OPENAI_API_KEY || '').trim()
  if (provider === 'anthropic') return String(process.env.ANTHROPIC_API_KEY || '').trim()
  if (provider === 'ollama') return String(process.env.OLLAMA_API_KEY || '').trim()
  return ''
}

function toGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema
  const out = {}
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') {
      out.type = v.toUpperCase()
    } else if (k === 'properties' && v && typeof v === 'object') {
      out.properties = {}
      for (const [pk, pv] of Object.entries(v)) {
        out.properties[pk] = toGeminiSchema(pv)
      }
    } else if (k === 'items' && v && typeof v === 'object') {
      out.items = toGeminiSchema(v)
    } else {
      out[k] = v
    }
  }
  return out
}

function toGeminiContents(messages) {
  const contents = []
  for (const msg of messages) {
    if (msg.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: String(msg.text || '') }] })
    } else if (msg.role === 'assistant') {
      if (Array.isArray(msg.rawParts) && msg.rawParts.length > 0) {
        contents.push({ role: 'model', parts: msg.rawParts })
      } else {
        const parts = []
        if (msg.text) parts.push({ text: msg.text })
        for (const tc of msg.toolCalls || []) {
          parts.push({ functionCall: { name: tc.name, args: tc.args || {} } })
        }
        contents.push({ role: 'model', parts: parts.length ? parts : [{ text: '' }] })
      }
    } else if (msg.role === 'tool') {
      const parts = (msg.results || []).map((r) => ({
        functionResponse: {
          name: r.name,
          response: { result: r.result }
        }
      }))
      contents.push({ role: 'user', parts })
    }
  }
  return contents
}

function toOpenAiMessages(systemInstruction, messages) {
  const out = []
  if (systemInstruction) out.push({ role: 'system', content: systemInstruction })
  for (const msg of messages) {
    if (msg.role === 'user') {
      out.push({ role: 'user', content: String(msg.text || '') })
    } else if (msg.role === 'assistant') {
      const entry = { role: 'assistant', content: msg.text || null }
      if (Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map((tc, idx) => ({
          id: tc.id || `call_${idx + 1}`,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.args || {})
          }
        }))
      }
      out.push(entry)
    } else if (msg.role === 'tool') {
      for (const r of msg.results || []) {
        out.push({
          role: 'tool',
          tool_call_id: r.id || `call_${r.name}`,
          name: r.name,
          content: typeof r.result === 'string' ? r.result : JSON.stringify(r.result)
        })
      }
    }
  }
  return out
}

function toAnthropicMessages(messages, cachePrefix = false) {
  const out = []
  for (const msg of messages) {
    if (msg.role === 'user') {
      if (cachePrefix && msg.cachedPrefix) {
        const blocks = [{ type: 'text', text: String(msg.cachedPrefix), cache_control: { type: 'ephemeral' } }]
        if (msg.dynamicSuffix) blocks.push({ type: 'text', text: String(msg.dynamicSuffix) })
        out.push({ role: 'user', content: blocks })
      } else {
        out.push({ role: 'user', content: String(msg.text || '') })
      }
    } else if (msg.role === 'assistant') {
      const blocks = []
      if (msg.text) blocks.push({ type: 'text', text: msg.text })
      for (const tc of msg.toolCalls || []) {
        blocks.push({
          type: 'tool_use',
          id: tc.id || `toolu_${tc.name}`,
          name: tc.name,
          input: tc.args || {}
        })
      }
      out.push({ role: 'assistant', content: blocks.length ? blocks : [{ type: 'text', text: '' }] })
    } else if (msg.role === 'tool') {
      out.push({
        role: 'user',
        content: (msg.results || []).map((r) => ({
          type: 'tool_result',
          tool_use_id: r.id || `toolu_${r.name}`,
          content: typeof r.result === 'string' ? r.result : JSON.stringify(r.result)
        }))
      })
    }
  }
  return out
}

function toOllamaMessages(systemInstruction, messages) {
  const out = []
  if (systemInstruction) out.push({ role: 'system', content: systemInstruction })
  for (const msg of messages) {
    if (msg.role === 'user') {
      out.push({ role: 'user', content: String(msg.text || '') })
    } else if (msg.role === 'assistant') {
      const entry = { role: 'assistant', content: msg.text || '' }
      if (Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map((tc) => ({
          function: {
            name: tc.name,
            arguments: tc.args || {}
          }
        }))
      }
      out.push(entry)
    } else if (msg.role === 'tool') {
      for (const r of msg.results || []) {
        out.push({
          role: 'tool',
          tool_name: r.name,
          content: typeof r.result === 'string' ? r.result : JSON.stringify(r.result)
        })
      }
    }
  }
  return out
}

function safeJsonParse(raw) {
  if (raw && typeof raw === 'object') return raw
  try {
    return JSON.parse(String(raw || '{}'))
  } catch {
    return {}
  }
}

const adaptiveThrottle = new Map()

async function fetchWithRetry(
  url,
  init,
  { retries = 4, backoffMs = [1500, 5000, 12000, 22000], throttleMs = 0, adaptiveKey = '', timeoutMs = 60000, label = 'llm' } = {}
) {
  let lastErr = null
  const attempts = Math.max(1, retries)
  for (let attempt = 0; attempt < attempts; attempt++) {
    const waitThrottle = adaptiveKey ? Math.max(throttleMs, adaptiveThrottle.get(adaptiveKey) || 0) : throttleMs
    if (waitThrottle > 0) {
      await new Promise((r) => setTimeout(r, waitThrottle))
    }
    let res
    try {
      res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs)
      })
    } catch (err) {
      lastErr = err
      if (attempt < attempts - 1) {
        const wait = backoffMs[Math.min(attempt, backoffMs.length - 1)]
        console.error(`[${label} retry ${attempt + 1}] err: ${err.message}`)
        await new Promise((r) => setTimeout(r, wait))
      }
      continue
    }

    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get('retry-after'))
      let bodyRetryMs = 0
      let isDailyQuota = false
      if (res.status === 429) {
        try {
          const errBody = await res.text()
          if (/PerDay|GenerateRequestsPerDay/i.test(errBody)) isDailyQuota = true
          const delayMatch =
            errBody.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i) ||
            errBody.match(/retry in\s+(\d+(?:\.\d+)?)s/i)
          if (delayMatch) bodyRetryMs = Math.ceil(Number(delayMatch[1]) * 1000) + 500
        } catch {
          // Ignore body read error.
        }
      }
      if (res.status === 429 && adaptiveKey) {
        const cur = adaptiveThrottle.get(adaptiveKey) || throttleMs || 700
        adaptiveThrottle.set(adaptiveKey, Math.min(6000, Math.round(Math.max(2000, cur * 1.5))))
      }
      lastErr = new Error(`${label} HTTP ${res.status}${isDailyQuota ? ' (daily quota exceeded)' : ''}`)
      if (isDailyQuota) throw lastErr
      if (attempt < attempts - 1) {
        const jitter = Math.floor(Math.random() * 500)
        const wait =
          Math.max(
            backoffMs[Math.min(attempt, backoffMs.length - 1)],
            Number.isFinite(retryAfter) ? retryAfter * 1000 : 0,
            bodyRetryMs
          ) + jitter
        if (wait > 90000) throw lastErr
        console.error(`[${label} retry ${attempt + 1}] HTTP ${res.status}, sleeping ${wait}ms`)
        await new Promise((r) => setTimeout(r, wait))
      }
      continue
    }

    if (!res.ok) {
      const errTxt = await res.text()
      throw new Error(`${label} HTTP ${res.status}: ${errTxt.slice(0, 300)}`)
    }

    if (adaptiveKey && adaptiveThrottle.has(adaptiveKey)) {
      const cur = adaptiveThrottle.get(adaptiveKey)
      const next = Math.max(throttleMs, Math.round(cur * 0.8))
      if (next <= throttleMs) adaptiveThrottle.delete(adaptiveKey)
      else adaptiveThrottle.set(adaptiveKey, next)
    }
    return res.json()
  }
  throw lastErr || new Error(`${label} failed after retries`)
}

export async function callModel({
  provider: explicitProvider = '',
  model = 'gemini-3.1-flash-lite-preview',
  apiKey = '',
  baseUrl = '',
  systemInstruction = '',
  messages = [],
  tools = null,
  forceToolName = null,
  maxOutputTokens = 4096,
  temperature = 0.15,
  cachePrefix = false,
  compactThinking = false,
  thinkingMode = '',
  retries = 8,
  backoffMs = [2000, 4000, 7000, 12000, 18000, 25000, 32000, 40000],
  throttleMs = null,
  timeoutMs = 90000
}) {
  const provider = inferProvider(model, explicitProvider)
  const cleanModel = stripProviderPrefix(model)
  const resolvedKey = resolveApiKey(provider, apiKey)
  const resolvedBase = String(baseUrl || process.env.HONESTPATCH_BASE_URL || DEFAULT_BASE_URLS[provider]).replace(
    /\/+$/,
    ''
  )

  if (provider !== 'ollama' && !resolvedKey) {
    throw new Error(
      `Missing API key for provider "${provider}". Set ${provider.toUpperCase()}_API_KEY or pass apiKey.`
    )
  }

  const envThrottle = Number(process.env.HONESTPATCH_THROTTLE_MS)
  const isGoogleApi = provider === 'gemini' && resolvedBase.includes('googleapis.com')
  const effectiveThrottle =
    throttleMs !== null
      ? throttleMs
      : Number.isFinite(envThrottle) && envThrottle >= 0 && process.env.HONESTPATCH_THROTTLE_MS !== ''
        ? envThrottle
        : isGoogleApi
          ? 700
          : 0
  const adaptiveKey = throttleMs === null && isGoogleApi ? `${provider}:${cleanModel}` : ''

  if (provider === 'gemini') {
    const url = `${resolvedBase}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(resolvedKey)}`
    const genCfg = { temperature, maxOutputTokens }
    const isGemini3MinimalFamily = /^gemini-3(?:\.[15])?-flash(?:-lite)?(?:-preview)?$/i.test(cleanModel)
    const isGemini3LowOnlyFamily = /^gemini-3\.[6-9]-flash(?:-lite)?(?:-preview)?$/i.test(cleanModel)
    const isGemini3Lite = /^gemini-3(?:\.[15])?-flash-lite(?:-preview)?$/i.test(cleanModel)
    if (thinkingMode === 'minimal' && isGemini3MinimalFamily) {
      genCfg.thinkingConfig = { thinkingLevel: 'MINIMAL' }
    } else if (thinkingMode === 'minimal' && isGemini3LowOnlyFamily) {
      genCfg.thinkingConfig = { thinkingLevel: 'LOW' }
    } else if (thinkingMode === 'bounded' && isGemini3Lite) {
      genCfg.thinkingConfig = { thinkingBudget: 384 }
    } else if ((thinkingMode === 'low' || thinkingMode === 'bounded') && (isGemini3MinimalFamily || isGemini3LowOnlyFamily)) {
      genCfg.thinkingConfig = { thinkingLevel: 'LOW' }
    } else if (compactThinking && /^gemini-3(?:\.[56])?-flash(?:-preview)?$/.test(cleanModel)) {
      genCfg.thinkingConfig = { thinkingLevel: 'MINIMAL' }
    } else if (!thinkingMode && cleanModel.includes('gemini-3-flash')) {
      genCfg.thinkingConfig = { thinkingBudget: 512 }
    } else if (cleanModel.startsWith('gemma-4')) {
      // Gemma 4 only supports MINIMAL or unbounded default thinking; keep MINIMAL to avoid 2k+ thought truncations.
      genCfg.thinkingConfig = { thinkingLevel: 'MINIMAL' }
    }
    const body = {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: toGeminiContents(messages),
      generationConfig: genCfg
    }
    if (Array.isArray(tools) && tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: toGeminiSchema(t.parameters || { type: 'object', properties: {} })
          }))
        }
      ]
    }
    if (forceToolName) {
      body.toolConfig = {
        functionCallingConfig: {
          mode: 'ANY',
          allowedFunctionNames: [forceToolName]
        }
      }
    }

    const data = await fetchWithRetry(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      },
      { retries, backoffMs, throttleMs: effectiveThrottle, adaptiveKey, timeoutMs, label: `gemini:${cleanModel}` }
    )

    const parts = data.candidates?.[0]?.content?.parts || []
    const text = parts
      .filter((p) => p.text && !p.thought)
      .map((p) => p.text)
      .join('\n')
      .trim()
    const toolCalls = parts
      .filter((p) => p.functionCall)
      .map((p, idx) => ({
        id: `gemini_call_${idx + 1}`,
        name: p.functionCall.name,
        args: p.functionCall.args || {}
      }))
    const usage = data.usageMetadata || {}
    const inputTokens = usage.promptTokenCount || 0
    const cachedInputTokens = usage.cachedContentTokenCount || 0
    const outputTokens = (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0)
    const totalTokens = usage.totalTokenCount || inputTokens + outputTokens

    const finishReason = data.candidates?.[0]?.finishReason || ''
    const truncated = finishReason === 'MAX_TOKENS'

    return {
      provider,
      sentryProvider: getSentryProviderName(provider),
      model: cleanModel,
      text,
      toolCalls,
      rawParts: parts,
      actualModel: data.modelVersion || cleanModel,
      finishReason,
      truncated,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      totalTokens
    }
  }

  if (provider === 'openai') {
    const url = `${resolvedBase}/chat/completions`
    const reasoning = isOpenAiReasoningModel(cleanModel)
    const body = {
      model: cleanModel,
      messages: toOpenAiMessages(systemInstruction, messages),
      ...(reasoning ? { max_completion_tokens: maxOutputTokens } : { temperature, max_tokens: maxOutputTokens })
    }
    if (Array.isArray(tools) && tools.length > 0) {
      body.tools = tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters || { type: 'object', properties: {} }
        }
      }))
      if (forceToolName) {
        body.tool_choice = { type: 'function', function: { name: forceToolName } }
      }
    }

    const data = await fetchWithRetry(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resolvedKey}`
        },
        body: JSON.stringify(body)
      },
      { retries, backoffMs, throttleMs: effectiveThrottle, timeoutMs, label: `openai:${cleanModel}` }
    )

    const msg = data.choices?.[0]?.message || {}
    const text = String(msg.content || '').trim()
    const toolCalls = (msg.tool_calls || []).map((tc, idx) => ({
      id: tc.id || `openai_call_${idx + 1}`,
      name: tc.function?.name || '',
      args: safeJsonParse(tc.function?.arguments)
    }))
    const usage = data.usage || {}
    const inputTokens = usage.prompt_tokens || 0
    const cachedInputTokens = usage.prompt_tokens_details?.cached_tokens || 0
    const outputTokens = usage.completion_tokens || 0
    const totalTokens = usage.total_tokens || inputTokens + outputTokens

    const finishReason = data.choices?.[0]?.finish_reason || ''
    const truncated = finishReason === 'length'

    return {
      provider,
      sentryProvider: getSentryProviderName(provider),
      model: cleanModel,
      text,
      toolCalls,
      rawParts: null,
      finishReason,
      truncated,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      totalTokens
    }
  }

  if (provider === 'anthropic') {
    const url = `${resolvedBase}/messages`
    const body = {
      model: cleanModel,
      system:
        cachePrefix && systemInstruction
          ? [{ type: 'text', text: systemInstruction, cache_control: { type: 'ephemeral' } }]
          : systemInstruction,
      messages: toAnthropicMessages(messages, cachePrefix),
      max_tokens: maxOutputTokens,
      temperature
    }
    if (Array.isArray(tools) && tools.length > 0) {
      body.tools = tools.map((t, idx) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters || { type: 'object', properties: {} },
        ...(cachePrefix && idx === tools.length - 1 ? { cache_control: { type: 'ephemeral' } } : {})
      }))
      if (forceToolName) {
        body.tool_choice = { type: 'tool', name: forceToolName }
      }
    }

    const data = await fetchWithRetry(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': resolvedKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify(body)
      },
      { retries, backoffMs, throttleMs: effectiveThrottle, timeoutMs, label: `anthropic:${cleanModel}` }
    )

    const blocks = Array.isArray(data.content) ? data.content : []
    const text = blocks
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim()
    const toolCalls = blocks
      .filter((b) => b.type === 'tool_use')
      .map((b, idx) => ({
        id: b.id || `anthropic_call_${idx + 1}`,
        name: b.name,
        args: b.input || {}
      }))
    const usage = data.usage || {}
    const cacheRead = usage.cache_read_input_tokens || 0
    const cacheWrite = usage.cache_creation_input_tokens || 0
    const inputTokens = (usage.input_tokens || 0) + cacheRead + cacheWrite
    const outputTokens = usage.output_tokens || 0
    const totalTokens = inputTokens + outputTokens

    const finishReason = data.stop_reason || ''
    const truncated = finishReason === 'max_tokens'

    return {
      provider,
      sentryProvider: getSentryProviderName(provider),
      model: cleanModel,
      text,
      toolCalls,
      rawParts: null,
      finishReason,
      truncated,
      inputTokens,
      cachedInputTokens: cacheRead,
      outputTokens,
      totalTokens
    }
  }

  if (provider === 'ollama') {
    const url = `${resolvedBase}/api/chat`
    const body = {
      model: cleanModel,
      stream: false,
      messages: toOllamaMessages(systemInstruction, messages),
      options: {
        temperature,
        num_predict: maxOutputTokens
      }
    }
    if (Array.isArray(tools) && tools.length > 0) {
      body.tools = tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters || { type: 'object', properties: {} }
        }
      }))
    }

    const headers = { 'Content-Type': 'application/json' }
    if (resolvedKey) headers.Authorization = `Bearer ${resolvedKey}`

    const data = await fetchWithRetry(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
      },
      { retries, backoffMs, throttleMs: effectiveThrottle, timeoutMs, label: `ollama:${cleanModel}` }
    )

    const msg = data.message || {}
    const text = String(msg.content || '').trim()
    const toolCalls = (msg.tool_calls || []).map((tc, idx) => ({
      id: `ollama_call_${idx + 1}`,
      name: tc.function?.name || '',
      args: safeJsonParse(tc.function?.arguments)
    }))
    const inputTokens = data.prompt_eval_count || 0
    const outputTokens = data.eval_count || 0
    const totalTokens = inputTokens + outputTokens

    const finishReason = data.done_reason || ''
    const truncated = finishReason === 'length'

    return {
      provider,
      sentryProvider: getSentryProviderName(provider),
      model: cleanModel,
      text,
      toolCalls,
      rawParts: null,
      finishReason,
      truncated,
      inputTokens,
      outputTokens,
      totalTokens
    }
  }

  throw new Error(`Unsupported LLM provider: ${provider}`)
}
