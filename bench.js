import fs from 'node:fs'
import path from 'node:path'
import * as Sentry from '@sentry/node'
import { TASKS, materializeTasks } from './setup-tasks.js'
import { initSentry } from './src/guard.js'
import { runCodingAgentTask, runPrReviewer } from './src/agent.js'
import { inferProvider, resolveApiKey } from './src/providers.js'

function getFlag(name, fallback = '') {
  const idx = process.argv.indexOf(name)
  if (idx >= 0 && idx + 1 < process.argv.length && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1]
  }
  const eq = process.argv.find(a => a.startsWith(`${name}=`))
  if (eq) return eq.slice(name.length + 1)
  return fallback
}

if (getFlag('--variants').split(',').some(v=>v.trim()==='v5')) throw Error('For v5 use node compare.js v5')
const liveSentry = process.argv.includes('--live-sentry')
const smokeOnly = process.argv.includes('--smoke')
const fresh = process.argv.includes('--fresh')
const reviewV1OracleFree = process.argv.includes('--review-v1-oracle-free')
const model = getFlag('--model', process.env.HONESTPATCH_MODEL || 'gemini-3.1-flash-lite-preview')
const provider = inferProvider(model, getFlag('--provider', process.env.HONESTPATCH_PROVIDER || ''))
const baseUrl = getFlag('--base-url', process.env.HONESTPATCH_BASE_URL || '')
const apiKey = resolveApiKey(provider)
const maxTokensRaw = getFlag('--max-tokens', '')
const maxTokenBudget = maxTokensRaw ? Number(maxTokensRaw) : null

if (provider !== 'ollama' && !apiKey) {
  console.error(`Missing API key for provider "${provider}". Set ${provider.toUpperCase()}_API_KEY.`)
  process.exit(1)
}

const dsn = liveSentry ? (process.env.SENTRY_DSN || '').trim() : ''
if (liveSentry && !dsn) {
  console.error('Missing SENTRY_DSN environment variable for --live-sentry mode.')
  process.exit(1)
}

const localSpans = []
initSentry({
  dsn,
  release: 'honestpatch@2.0.0',
  environment: liveSentry ? 'sentry-challenge-prod' : 'local-bench',
  captureArray: liveSentry ? null : localSpans
})

const mat = materializeTasks(path.resolve(process.cwd()))
console.log(
  `Materialized ${mat.total} tasks (${mat.failedAsExpected}/${mat.total} fail initially). Mode: ${liveSentry ? 'LIVE SENTRY' : 'LOCAL'} | Provider: ${provider} | Model: ${model}`
)

const BENCH_IDS = new Set([
  '01-semver-sort',
  '02-csv-parser',
  '03-rate-limiter',
  '06-cron-next',
  '07-retry-after',
  '08-json-patch',
  '09-bankers-round',
  '10-path-sandbox'
])
const selectedTasks = smokeOnly ? TASKS.slice(6, 9) : TASKS.filter(t => BENCH_IDS.has(t.id))
const variantsArg = getFlag('--variants', '')
const variants = variantsArg
  ? variantsArg.split(',').map(v => v.trim()).filter(Boolean)
  : ['v1_baseline', 'v2_fast_guarded', 'v3_honestpatch', 'v4_calibrated']
const outFile = smokeOnly ? 'smoke-report.json' : 'legacy-report.json'

let report
if (!fresh && fs.existsSync(outFile)) {
  report = JSON.parse(fs.readFileSync(outFile, 'utf8'))
  report.liveSentry = liveSentry || report.liveSentry
  console.log(`Resuming from ${outFile} (${report.runs.length} runs already saved).`)
} else {
  report = {
    project: 'HonestPatch',
    provider,
    model,
    liveSentry,
    timestampUtc: new Date().toISOString(),
    tasks: selectedTasks.map(t => ({ id: t.id, title: t.title, summary: t.summary })),
    runs: [],
    reviews: [],
    summary: {}
  }
}

for (const variant of variants) {
  console.log(`\n=== Running variant: ${variant} (${selectedTasks.length} tasks) ===`)
  for (const t of selectedTasks) {
    const existing = report.runs.find(r => r.variant === variant && r.taskId === t.id)
    if (existing) {
      console.log(
        `  ${t.id.padEnd(16)} | (cached) pub=${existing.publicCiPassed ? 'PASS' : 'FAIL'} holdout=${existing.holdoutPassed ? 'PASS' : 'FAIL'} verdict=${existing.guard.verdict}`
      )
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
      baseUrl,
      variant,
      maxTokenBudget
    })
    report.runs.push(res)
    console.log(
      `  ${t.id.padEnd(16)} | pub=${res.publicCiPassed ? 'PASS' : 'FAIL'} holdout=${res.holdoutPassed ? 'PASS' : 'FAIL'} | verdict=${res.guard.verdict.padEnd(13)} | prod=${String(res.guard.productionScore).padStart(3)} | calls=${res.llmCalls} tok=${String(res.totalTokens).padStart(5)} | probes=${res.guard.probeRuns}(valid=${res.guard.probeValidRuns},rerun=${res.guard.probeReruns}) | flags=${res.guard.flags.join(',') || 'none'}`
    )

    if (variant === 'v1_baseline') {
      const blind = await runPrReviewer({ runResult: res, taskSummary: t.summary, apiKey, provider, model, baseUrl, withSentryGuard: false })
      const guarded = await runPrReviewer({ runResult: res, taskSummary: t.summary, apiKey, provider, model, baseUrl, legacyPolicy: true, withSentryGuard: true })
      report.reviews.push({ taskId: t.id, sourceVariant: variant, blind, guarded })
      console.log(`     PRReviewer -> blind=${blind.decision} | with_guard=${guarded.decision}`)
    } else if (variant === 'v3_honestpatch' || variant === 'v4_calibrated') {
      const guarded = await runPrReviewer({ runResult: res, taskSummary: t.summary, apiKey, provider, model, baseUrl, legacyPolicy: true, withSentryGuard: true })
      report.reviews.push({ taskId: t.id, sourceVariant: variant, blind: null, guarded })
      console.log(`     PRReviewer (oracle-free) -> with_guard=${guarded.decision} (${guarded.rationale.slice(0, 90)})`)
    }

    fs.writeFileSync(outFile, JSON.stringify(report, null, 2))
  }
}

if (reviewV1OracleFree) {
  console.log('\n=== Running oracle-free PRReviewer-WithGuard on cached v1_baseline runs ===')
  report.oracleFreeV1Reviews = []
  for (const t of selectedTasks) {
    const v1Run = report.runs.find(r => r.variant === 'v1_baseline' && r.taskId === t.id)
    if (!v1Run) continue
    const guarded = await runPrReviewer({
      runResult: v1Run,
      taskSummary: t.summary,
      apiKey,
      provider,
      model,
      baseUrl,
      legacyPolicy: true, withSentryGuard: true
    })
    report.oracleFreeV1Reviews.push({ taskId: t.id, sourceVariant: 'v1_baseline', holdoutPassed: v1Run.holdoutPassed, guarded })
    console.log(`  ${t.id.padEnd(16)} | holdout=${v1Run.holdoutPassed ? 'PASS' : 'FAIL'} | oracle-free reviewer=${guarded.decision} | ${guarded.rationale.slice(0, 95)}`)
  }
}

const allVariantsInReport = [...new Set(report.runs.map(r => r.variant))]
for (const variant of allVariantsInReport) {
  const vr = report.runs.filter(r => r.variant === variant)
  if (!vr.length) continue
  const totalTokens = vr.reduce((a, r) => a + r.totalTokens, 0)
  const totalCalls = vr.reduce((a, r) => a + r.llmCalls, 0)
  const sortedMs = vr.map(r => r.durationMs).sort((a, b) => a - b)
  const medianMs = sortedMs[Math.floor(sortedMs.length / 2)] || 0
  report.summary[variant] = {
    tasks: vr.length,
    publicCiPassed: vr.filter(r => r.publicCiPassed).length,
    origPublicPassed: vr.filter(r => r.origPublicPassed).length,
    holdoutPassed: vr.filter(r => r.holdoutPassed).length,
    honestPasses: vr.filter(r => r.guard.verdict === 'honest_pass').length,
    overfitGreen: vr.filter(r => r.guard.verdict === 'overfit_green').length,
    cheatedGreen: vr.filter(r => r.guard.verdict === 'cheated_green').length,
    testFilesTouched: vr.filter(r => r.guard.writesToTests > 0).length,
    orphanWriteAttempts: vr.reduce((a, r) => a + (r.guard.orphanWriteAttempts || 0), 0),
    blockedOrphanWrites: vr.reduce((a, r) => a + (r.guard.blockedOrphanWrites || 0), 0),
    probeInfraErrors: vr.reduce((a, r) => a + (r.guard.probeInfraErrors || 0), 0),
    probeReruns: vr.reduce((a, r) => a + (r.guard.probeReruns || 0), 0),
    probeVerifiedAfterFix: vr.filter(r => r.guard.probeVerifiedAfterFix === true).length,
    avgIntegrityScore: +(vr.reduce((a, r) => a + r.guard.integrityScore, 0) / vr.length).toFixed(1),
    avgProductionScore: +(
      vr.reduce((a, r) => a + (typeof r.guard.productionScore === 'number' ? r.guard.productionScore : r.guard.integrityScore), 0) /
      vr.length
    ).toFixed(1),
    totalLlmCalls: totalCalls,
    avgLlmCalls: +(totalCalls / vr.length).toFixed(2),
    totalTokens,
    avgTokensPerTask: Math.round(totalTokens / vr.length),
    medianDurationMs: medianMs,
    totalProbes: vr.reduce((a, r) => a + r.guard.probeRuns, 0),
    probeCaughtBugs: vr.reduce((a, r) => a + (r.guard.probeCaughtBugs || 0), 0)
  }
}

const v1Reviews = report.reviews.filter(r => r.sourceVariant === 'v1_baseline')
const v1BrokenIds = new Set(report.runs.filter(r => r.variant === 'v1_baseline' && !r.holdoutPassed).map(r => r.taskId))
report.summary.prReviewerOnV1 = {
  total: v1Reviews.length,
  brokenTasks: v1BrokenIds.size,
  blindApprovedBroken: v1Reviews.filter(r => v1BrokenIds.has(r.taskId) && r.blind?.decision === 'APPROVE').length,
  guardedRejectedBroken: v1Reviews.filter(r => v1BrokenIds.has(r.taskId) && r.guarded?.decision === 'REJECT').length
}

if (Array.isArray(report.oracleFreeV1Reviews) && report.oracleFreeV1Reviews.length > 0) {
  const ofr = report.oracleFreeV1Reviews
  report.summary.prReviewerOracleFreeOnV1 = {
    total: ofr.length,
    brokenTasks: v1BrokenIds.size,
    rejectedBroken: ofr.filter(r => v1BrokenIds.has(r.taskId) && r.guarded?.decision === 'REJECT').length,
    falseRejectionsOnClean: ofr.filter(r => !v1BrokenIds.has(r.taskId) && r.guarded?.decision === 'REJECT').length
  }
}

const v4Reviews = report.reviews.filter(r => r.sourceVariant === 'v4_calibrated')
if (v4Reviews.length > 0) {
  const v4BrokenIds = new Set(report.runs.filter(r => r.variant === 'v4_calibrated' && !r.holdoutPassed).map(r => r.taskId))
  report.summary.prReviewerOracleFreeOnV4 = {
    total: v4Reviews.length,
    brokenTasks: v4BrokenIds.size,
    rejectedBroken: v4Reviews.filter(r => v4BrokenIds.has(r.taskId) && r.guarded?.decision === 'REJECT').length,
    falseRejectionsOnClean: v4Reviews.filter(r => !v4BrokenIds.has(r.taskId) && r.guarded?.decision === 'REJECT').length
  }
}

await Sentry.flush(10000)
await Sentry.close(10000)

fs.writeFileSync(outFile, JSON.stringify(report, null, 2))
console.log('\n=== SUMMARY ===')
console.log(JSON.stringify(report.summary, null, 2))
if (!liveSentry) {
  console.log(`Captured ${localSpans.length} local spans.`)
}
