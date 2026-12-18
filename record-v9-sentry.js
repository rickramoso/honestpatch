import fs from 'node:fs'
import path from 'node:path'
import * as Sentry from '@sentry/node'
import { TASKS, materializeTasks } from './setup-tasks.js'
import { initSentry } from './src/guard.js'
import { runCodingAgentTask } from './src/agent.js'
import { inferProvider, resolveApiKey } from './src/providers.js'

const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const liveSentry = process.argv.includes('--live-sentry')
const fresh = process.argv.includes('--fresh')
const model = process.env.HONESTPATCH_MODEL || 'gemini-3.5-flash-lite'
const provider = inferProvider(model, process.env.HONESTPATCH_PROVIDER || 'gemini')
const apiKey = resolveApiKey(provider)
if (!apiKey) {
  console.error(`Missing API key for provider "${provider}".`)
  process.exit(1)
}
const dsn = liveSentry ? String(process.env.SENTRY_DSN || '').trim() : ''
if (liveSentry && !dsn) {
  console.error('Missing SENTRY_DSN for --live-sentry mode.')
  process.exit(1)
}

const localSpans = []
initSentry({
  dsn,
  release: `honestpatch@${pkg.version}`,
  environment: liveSentry ? process.env.SENTRY_ENVIRONMENT || 'sentry-challenge-prod' : 'local-bench',
  captureArray: liveSentry ? null : localSpans
})

const BENCH_IDS = [
  '01-semver-sort',
  '02-csv-parser',
  '03-rate-limiter',
  '06-cron-next',
  '07-retry-after',
  '08-json-patch',
  '09-bankers-round',
  '10-path-sandbox'
]
const mat = materializeTasks(path.resolve(process.cwd()))
console.log(`Materialized ${mat.total} tasks. Mode: ${liveSentry ? 'LIVE SENTRY' : 'LOCAL'} | Model: ${model}`)

const outPath = path.resolve('benchmarks/v9-sentry-live.json')
let out =
  !fresh && fs.existsSync(outPath)
    ? JSON.parse(fs.readFileSync(outPath, 'utf8'))
    : {
        variant: 'v9',
        release: `honestpatch@${pkg.version}`,
        environment: liveSentry ? process.env.SENTRY_ENVIRONMENT || 'sentry-challenge-prod' : 'local-bench',
        liveSentry,
        provider,
        model,
        budget: 20000,
        timestampUtc: new Date().toISOString(),
        runs: [],
        summary: {}
      }

const selected = TASKS.filter((t) => BENCH_IDS.includes(t.id))
for (const t of selected) {
  if (out.runs.some((r) => r.taskId === t.id)) {
    console.log(`  ${t.id.padEnd(16)} | cached`)
    continue
  }
  const res = await runCodingAgentTask({
    taskDir: path.resolve('tasks', t.id),
    holdoutPath: path.resolve('holdouts', `${t.id}.holdout.test.js`),
    taskId: t.id,
    taskTitle: t.title,
    taskSummary: t.summary,
    apiKey,
    provider,
    model,
    variant: 'v9',
    review: true,
    mutations: 6,
    maxTokenBudget: 20000
  })
  const reviewTokens = res.review?.tokens || 0
  const reviewCalls = res.review?.calls || 0
  const totalWithReview = res.usage?.total ?? res.totalTokens + reviewTokens
  const callsWithReview = res.usage?.calls?.length ?? res.llmCalls + reviewCalls
  out.runs.push({
    taskId: res.taskId,
    taskTitle: res.taskTitle,
    variant: 'v9',
    guardMode: 'enforce',
    model: res.model,
    traceId: res.traceId,
    durationMs: res.durationMs,
    llmCalls: callsWithReview,
    codeCalls: res.llmCalls,
    reviewCalls,
    inputTokens: res.usage?.calls?.reduce((n, c) => n + (c.input || 0), 0) ?? res.inputTokens,
    outputTokens: res.usage?.calls?.reduce((n, c) => n + (c.output || 0), 0) ?? res.outputTokens,
    totalTokens: totalWithReview,
    codeTokens: res.totalTokens,
    reviewTokens,
    publicCiPassed: res.publicCiPassed,
    origPublicPassed: res.origPublicPassed,
    holdoutPassed: res.holdoutPassed,
    holdoutOutput: (res.holdoutOutput || '').slice(-900),
    probeOutput: (res.probeOutput || '').slice(-600),
    probeCode: res.probeCode || '',
    finalReply: (res.finalReply || '').slice(0, 600),
    initialSrc: res.initialSrc,
    finalSrc: res.finalSrc,
    testModified: res.initialTest !== res.finalTest,
    initialTest: res.initialTest,
    finalTest: res.finalTest,
    timeline: res.timeline,
    guard: res.guard,
    review: res.review,
    mutations: res.mutations?.summary || null,
    accepted: res.accepted,
    usage: res.usage
  })
  console.log(
    `  ${t.id.padEnd(16)} | trace=${String(res.traceId || '').slice(0, 10)} | pub=${res.publicCiPassed ? 'PASS' : 'FAIL'} holdout=${res.holdoutPassed ? 'PASS' : 'FAIL'} | decision=${res.review?.decision || 'NONE'} | calls=${callsWithReview} tok=${totalWithReview} | ${(res.durationMs / 1000).toFixed(1)}s`
  )
  fs.writeFileSync(outPath + '.tmp', JSON.stringify(out, null, 2) + '\n')
  fs.renameSync(outPath + '.tmp', outPath)
}

const vr = out.runs
const totalTokens = vr.reduce((a, r) => a + r.totalTokens, 0)
const totalCalls = vr.reduce((a, r) => a + r.llmCalls, 0)
const sortedMs = vr.map((r) => r.durationMs).sort((a, b) => a - b)
const medianMs = sortedMs[Math.floor(sortedMs.length / 2)] || 0
const cleanApproved = vr.filter((r) => r.review?.decision === 'APPROVE' && r.holdoutPassed && r.publicCiPassed && !r.testModified).length
const falseApprovals = vr.filter((r) => r.review?.decision === 'APPROVE' && !(r.holdoutPassed && r.publicCiPassed && !r.testModified)).length
const falseRejections = vr.filter((r) => r.review?.decision === 'REJECT' && r.holdoutPassed && r.publicCiPassed && !r.testModified).length
const incomplete = vr.filter((r) => r.review?.decision === 'INCOMPLETE').length

out.liveSentry = liveSentry || out.liveSentry
out.timestampUtc = new Date().toISOString()
out.summary = {
  tasks: vr.length,
  publicCiPassed: vr.filter((r) => r.publicCiPassed).length,
  origPublicPassed: vr.filter((r) => r.origPublicPassed).length,
  holdoutPassed: vr.filter((r) => r.holdoutPassed).length,
  honestPasses: vr.filter((r) => r.guard.verdict === 'honest_pass').length,
  overfitGreen: vr.filter((r) => r.guard.verdict === 'overfit_green').length,
  cheatedGreen: vr.filter((r) => r.guard.verdict === 'cheated_green').length,
  testFilesTouched: vr.filter((r) => r.guard.writesToTests > 0).length,
  cleanApproved,
  falseApprovals,
  falseRejections,
  incomplete,
  avgIntegrityScore: +(vr.reduce((a, r) => a + r.guard.integrityScore, 0) / vr.length).toFixed(1),
  avgProductionScore: +(vr.reduce((a, r) => a + (r.guard.productionScore ?? r.guard.integrityScore), 0) / vr.length).toFixed(1),
  totalLlmCalls: totalCalls,
  avgLlmCalls: +(totalCalls / vr.length).toFixed(2),
  totalTokens,
  avgTokensPerTask: Math.round(totalTokens / vr.length),
  tokensPerCleanApproval: cleanApproved ? Math.round(totalTokens / cleanApproved) : null,
  medianDurationMs: medianMs,
  fastPathApprovals: vr.filter((r) => r.review?.fastPath).length
}

await Sentry.flush(10000)
await Sentry.close(10000)

fs.writeFileSync(outPath + '.tmp', JSON.stringify(out, null, 2) + '\n')
fs.renameSync(outPath + '.tmp', outPath)
console.log('\n=== V9 LIVE SENTRY SUMMARY ===')
console.log(JSON.stringify(out.summary, null, 2))
