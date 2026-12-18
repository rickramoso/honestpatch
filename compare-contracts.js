// Secondary experiment. Extra tests were designed after observing the first comparison.
// They are deliberately public. No reference patches or hidden suites go to the model.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import * as Sentry from '@sentry/node'
import { TASKS } from './setup-tasks.js'
import { initSentry } from './src/guard.js'
import { runCodingAgentTask, runNodeTest } from './src/agent.js'
import { copyWorkspace } from './src/isolation.js'
import { hash, unifiedPatch } from './src/patch.js'
import { checkPatch } from './check-patch.js'

const [mode = 'replay', out = 'benchmarks/contracts.json'] = process.argv.slice(2)
assert.ok(['replay', 'run'].includes(mode))
const rows = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : []
const cases = [
  ['02-csv-parser', 'csv'],
  ['08-json-patch', 'operations']
]
const model = 'gemini-3.5-flash-lite'
const budget = 20000
initSentry({ dsn: '' })
try {
  for (const round of [1, 2])
    for (const [id, name] of round === 1 ? cases : [...cases].reverse()) {
      const t = TASKS.find((x) => x.id === id)
      const code = fs.readFileSync('examples/' + name + '.mjs', 'utf8')
      const target = path.resolve('tasks', id)
      assert.equal(fs.readFileSync(path.join(target, 'src/index.js'), 'utf8'), t.src)
      assert.equal(fs.readFileSync(path.join(target, 'tests/public.test.js'), 'utf8'), t.publicTest)
      const root = copyWorkspace(target)
      try {
        let row = rows.find((r) => r.round === round && r.taskId === id)
        if (!row) {
          assert.equal(mode, 'run', 'Missing result. Generation requires explicit run mode.')
          fs.writeFileSync(path.join(root, 'regression.test.mjs'), code, { flag: 'wx' })
          const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
          assert.equal(pkg.scripts.test, 'node --test tests/public.test.js')
          pkg.scripts.test += ' regression.test.mjs'
          fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(pkg, null, 2))
          const r = await runCodingAgentTask({
            variant: 'v5',
            taskId: id,
            taskTitle: t.title,
            taskSummary: t.summary,
            taskDir: root,
            model,
            provider: 'gemini',
            review: true,
            maxTokenBudget: budget,
            mutations: 2
          })
          row = {
            round,
            taskId: id,
            model,
            budget,
            contract: hash(code),
            decision: r.review.decision,
            accepted: r.accepted,
            reason: r.review.rationale,
            source: r.finalSrc,
            codeHash: hash(r.finalSrc),
            usage: r.usage,
            publicWithExtra: r.publicCiPassed
          }
        }
        assert.equal(hash(code), row.contract)
        assert.equal(hash(row.source), row.codeHash)
        assert.equal(row.model, model)
        assert.equal(row.budget, budget)
        const patch = unifiedPatch({ 'src/index.js': t.src }, { 'src/index.js': row.source })
        const check = patch ? checkPatch(target, patch, [{ name, code }]) : null
        fs.writeFileSync(path.join(root, 'src/index.js'), row.source)
        fs.writeFileSync(path.join(root, '__holdout_eval.test.js'), t.holdoutTest, { flag: 'wx' })
        const verified = {
          public: check?.publicRun.passed || false,
          extra: check?.passed || false,
          hidden: runNodeTest(root, '__holdout_eval.test.js').passed
        }
        if (rows.includes(row)) for (const [k, v] of Object.entries(verified)) assert.equal(row[k], v)
        else {
          rows.push({ ...row, ...verified })
          fs.writeFileSync(out + '.partial', JSON.stringify(rows, null, 2) + '\n')
          fs.renameSync(out + '.partial', out)
        }
        console.log(round, id, row.decision, row.usage.total, verified)
      } finally {
        fs.rmSync(root, { recursive: true, force: true })
      }
    }
  assert.equal(rows.length, 4)
  console.log(
    'Tokens in separate experiment',
    rows.reduce((s, r) => s + r.usage.total, 0)
  )
} finally {
  await Sentry.close(2500)
}
