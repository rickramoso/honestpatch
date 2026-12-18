import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { hash, unifiedPatch } from './src/patch.js'
import { executeProbe } from './src/probes.js'
import { runNodeTest, runProbeScript } from './src/agent.js'
import { TASKS } from './setup-tasks.js'
import { extraTasks } from './extra-tasks.js'
import { unseenTasks } from './unseen-tasks.js'

const mainTasks = [...TASKS.filter((t) => !/^0[45]-/.test(t.id)), ...extraTasks]
const mainSuite = hash(JSON.stringify(mainTasks))
const unseenSuite = hash(JSON.stringify(unseenTasks))

const input = process.argv.slice(2)
const defaultOutputs = [
  'benchmarks/v4.json',
  'benchmarks/v5.json',
  'benchmarks/v5.1.json',
  'benchmarks/v6.json',
  'benchmarks/v7.json',
  'benchmarks/v8.json',
  'benchmarks/v9.json'
].filter((f) => fs.existsSync(f))
const outputs = input.length ? input : defaultOutputs

for (const out of outputs) {
  const runs = JSON.parse(fs.readFileSync(out, 'utf8'))
  let verified = 0
  for (const r of runs) {
    const name = [r.variant, r.taskId, r.round].join('/')
    const tasks = r.suite === unseenSuite ? unseenTasks : mainTasks
    const suite = r.suite === unseenSuite ? unseenSuite : mainSuite
    const t = tasks.find((t) => t.id === r.taskId)
    assert.ok(t, 'Unknown task ' + r.taskId)
    assert.equal(suite, r.suite)
    assert.equal(hash(r.source), r.codeHash)
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-replay-'))
    try {
      for (const sub of ['src', 'tests']) fs.mkdirSync(path.join(temp, sub))
      const file = 'src/index.js'
      fs.writeFileSync(path.join(temp, 'package.json'), '{"type":"module"}')
      fs.writeFileSync(path.join(temp, file), t.src)
      fs.writeFileSync(path.join(temp, 'tests/public.test.js'), t.publicTest)
      const patch = unifiedPatch({ [file]: t.src }, { [file]: r.source })
      if (patch)
        execFileSync('git', ['apply', '--whitespace=nowarn', '-'], { cwd: temp, input: patch, stdio: 'pipe' })
      assert.equal(fs.readFileSync(path.join(temp, file), 'utf8'), r.source, name)
      assert.equal(runNodeTest(temp, 'tests/public.test.js').passed, r.original, name + ' public')
      if (r.probe && r.probePassed === true) {
        const result =
          r.variant === 'v4_calibrated' ? runProbeScript(temp, r.probe) : executeProbe(temp, r.probe, [file])
        assert.ok(result.passed, name + ' probe ' + result.output)
        verified++
      }
      if (Array.isArray(r.reviewProbes) && r.probePassed === true) {
        for (const rp of r.reviewProbes) {
          const rr = executeProbe(temp, rp, [file])
          assert.ok(rr.passed, name + ' reviewProbe ' + rr.output)
        }
      }
      fs.writeFileSync(path.join(temp, '__holdout_eval.test.js'), t.holdoutTest)
      assert.equal(runNodeTest(temp, '__holdout_eval.test.js').passed, r.hidden, name + ' holdout')
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  }
  console.log(
    out,
    runs.length,
    'source files and original public/hidden outcomes matched.',
    verified,
    'recorded positive probes replayed.'
  )
}
