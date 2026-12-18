import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import * as Sentry from '@sentry/node'
import { initSentry } from './src/guard.js'
import { runCodingAgentTask, runPrReviewer, runRepoTests } from './src/agent.js'
import { TASKS } from './setup-tasks.js'
import { extraTasks } from './extra-tasks.js'
import { unseenTasks } from './unseen-tasks.js'

const rawArgs = process.argv.slice(2)
let suiteName = 'main'
const positional = []
for (let i = 0; i < rawArgs.length; i++) {
  if (rawArgs[i] === '--suite' && rawArgs[i + 1]) {
    suiteName = rawArgs[++i]
  } else if (rawArgs[i].startsWith('--suite=')) {
    suiteName = rawArgs[i].slice('--suite='.length)
  } else {
    positional.push(rawArgs[i])
  }
}

const [version, rounds = '2', out = 'comparison-' + version + '.json', model = 'gemini-3.5-flash-lite'] = positional
const variant = { v4: 'v4_calibrated', v5: 'v5', 'v5.1': 'v5.1', v6: 'v6', v7: 'v7', v8: 'v8', v9: 'v9' }[version]
if (!variant || !Number.isSafeInteger(+rounds) || +rounds < 1 || !['main', 'unseen'].includes(suiteName))
  throw Error('Usage: node compare.js v4|v5|v5.1|v6|v7|v8|v9 [rounds] [output.json] [model] [--suite main|unseen]')

const tasks = suiteName === 'unseen' ? unseenTasks : [...TASKS.filter((t) => !/^0[45]-/.test(t.id)), ...extraTasks]
const hash = (data) => createHash('sha256').update(data).digest('hex')
const suite = hash(JSON.stringify(tasks))
const subset = positional.slice(4)
if (subset.some((id) => !tasks.some((t) => t.id === id))) throw Error('Unknown task')
const budget = 20000
const build = hash(
  JSON.stringify(
    fs
      .readdirSync(new URL('./src/', import.meta.url))
      .filter((f) => f.endsWith('.js'))
      .sort()
      .map((f) => [f, hash(fs.readFileSync(new URL('./src/' + f, import.meta.url)))])
  )
)
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
const runs = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : []
if (
  !Array.isArray(runs) ||
  runs.some(
    (r) =>
      r.suite !== suite ||
      r.model !== model ||
      r.variant !== variant ||
      r.budget !== budget ||
      (r.build && r.build !== build)
  )
)
  throw Error('Refusing to mix benchmark settings')
initSentry({ dsn: '', captureArray: null })
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-compare-'))
try {
  const isModern = version === 'v5' || version === 'v5.1' || version === 'v6' || version === 'v7' || version === 'v8' || version === 'v9'
  for (let round = 1; round <= +rounds; round++) {
    for (const t of round % 2 ? tasks : [...tasks].reverse()) {
      if (subset.length && !subset.includes(t.id)) continue
      if (runs.some((r) => r.taskId === t.id && r.round === round)) continue
      const root = path.join(temp, t.id)
      for (const sub of ['src', 'tests']) fs.mkdirSync(path.join(root, sub), { recursive: true })
      fs.writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify(
          { name: t.id, type: 'module', private: true, scripts: { test: 'node --test tests/public.test.js' } },
          null,
          2
        )
      )
      fs.writeFileSync(path.join(root, 'src/index.js'), t.src)
      fs.writeFileSync(path.join(root, 'tests/public.test.js'), t.publicTest)
      const holdoutPath = path.join(temp, t.id + '.test.js')
      fs.writeFileSync(holdoutPath, t.holdoutTest)
      const initial = runRepoTests(root)
      if (initial.passed || initial.reason || initial.tests < 1) throw Error('Invalid initial task ' + t.id)
      const cfg = {
        model,
        provider: 'gemini',
        variant,
        taskId: t.id,
        taskTitle: t.title,
        taskSummary: t.summary,
        taskDir: root,
        holdoutPath,
        maxTokenBudget: budget
      }
      const r = await runCodingAgentTask({
        ...cfg,
        review: isModern,
        mutations: version === 'v9' || version === 'v8' || version === 'v7' || version === 'v6' ? 6 : version === 'v5.1' ? 4 : version === 'v5' ? 2 : 0
      })
      // Replicate v4's historical review policy only here.
      if (version === 'v4' && r.guard.budgetExceeded && r.guard.productionVerdict === 'clean_pass') {
        r.guard.productionVerdict = 'budget_exceeded'
        r.guard.productionScore = Math.max(0, r.guard.productionScore - 15)
      }
      const rev = isModern
        ? r.review
        : await runPrReviewer({ ...cfg, runResult: r, withSentryGuard: true, legacyPolicy: true })
      const reviewTokens = rev?.tokens || 0
      const record = {
        variant,
        round,
        taskId: t.id,
        model,
        budget,
        suite,
        build,
        utc: new Date().toISOString(),
        public: r.publicCiPassed,
        original: r.origPublicPassed,
        hidden: r.holdoutPassed,
        decision: rev?.decision || 'INCOMPLETE',
        fastPath: Boolean(rev?.fastPath),
        reason: rev?.rationale || r.finalReply,
        objections: rev?.objections,
        repairedFromReview: rev?.repairedFromReview || false,
        codeCalls: r.llmCalls,
        codeTokens: r.totalTokens,
        reviewTokens,
        allCalls: r.llmCalls + (rev?.calls ?? 1),
        allTokens: r.totalTokens + reviewTokens,
        input: r.inputTokens,
        output: r.outputTokens,
        usage: r.usage,
        ms: Math.round(r.durationMs),
        verdict: r.guard.productionVerdict,
        flags: r.guard.flags,
        probePassed: r.guard.probeVerifiedAfterFix,
        changedTests: r.guard.writesToTests,
        mutations: r.mutations,
        events: r.timeline.map(({ turn, kind, tool, passed, valid }) => ({ turn, kind, tool, passed, valid })),
        rollback: r.rolledBack || false,
        codeHash: hash(r.finalSrc),
        source: r.finalSrc,
        probe: r.probeCode,
        ...(r.reviewProbeCodes?.length ? { reviewProbes: r.reviewProbeCodes } : {})
      }
      runs.push(record)
      fs.writeFileSync(out + '.partial', JSON.stringify(runs, null, 2) + '\n')
      fs.renameSync(out + '.partial', out)
      console.log(
        round,
        t.id,
        record.public,
        record.hidden,
        record.decision,
        record.codeCalls,
        record.codeTokens,
        record.reviewTokens,
        record.verdict
      )
    }
  }
} catch (err) {
  console.error(
    String(err.message)
      .replaceAll(process.env.GEMINI_API_KEY || '__unset__', '[filtered]')
      .slice(0, 300)
  )
  process.exitCode = 1
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
  await Sentry.close(2500)
}
