import fs from 'node:fs'
import assert from 'node:assert/strict'
import { TASKS } from './setup-tasks.js'
import { hash, unifiedPatch } from './src/patch.js'
import { checkPatch } from './check-patch.js'

// Additional, post-trial regression tests. Never feed their outcomes to the agent.
const rows = []
for (const [name, id] of [
  ['csv', '02-csv-parser'],
  ['operations', '08-json-patch']
]) {
  const task = TASKS.find((t) => t.id === id)
  const code = fs.readFileSync('examples/' + name + '.mjs', 'utf8')
  assert.equal(fs.readFileSync('tasks/' + id + '/src/index.js', 'utf8'), task.src)
  function measure(version, round, patch) {
    const result = checkPatch('tasks/' + id, patch, [{ name, code }])
    const check = result.checks[0]
    assert.equal(check.valid, true, 'Regression script must actually exercise the candidate')
    rows.push({
      taskId: id,
      version,
      round,
      public: result.publicRun.passed,
      additional: check.passed,
      hash: result.patchSha256,
      regression: check.sha256,
      tokens: result.tokens
    })
  }
  for (const version of ['v4', 'trial/v5', 'v5', 'v5.1', 'v6', 'v7', 'v8', 'v9']) {
    if (!fs.existsSync('benchmarks/' + version + '.json')) continue
    const records = JSON.parse(fs.readFileSync('benchmarks/' + version + '.json', 'utf8')).filter(
      (r) => r.taskId === id
    )
    assert.equal(records.length, 2)
    for (const r of records) {
      assert.equal(hash(r.source), r.codeHash)
      measure(version, r.round, unifiedPatch({ 'src/index.js': task.src }, { 'src/index.js': r.source }))
    }
  }
  measure('reference', null, fs.readFileSync('examples/' + name + '.patch', 'utf8'))
  assert.equal(rows.at(-1).additional, true)
}
fs.writeFileSync('benchmarks/regressions.json', JSON.stringify(rows, null, 2) + '\n')
console.table(
  rows.map(({ version, round, taskId, additional, public: visible }) => ({
    version,
    round,
    taskId,
    visible,
    additional
  }))
)
