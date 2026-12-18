import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { runCodingAgentTask, runRepoTests } from './src/agent.js'
import { applyEdits, mutationsFor } from './src/patch.js'
import {
  buildStructuredProbe,
  concise,
  executeProbe,
  extractExports,
  extractImportLines,
  pruneProbeCases,
  standaloneProbe
} from './src/probes.js'
import { unseenTasks } from './unseen-tasks.js'

const file = 'src/index.js'
const orig = 'export function double(x) { return x }\n'
const partial = 'export function double(x) { return Math.abs(x * 2) }'
const correct = 'export function double(x) { return x * 2 }'
const testSource =
  "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { double } from '../src/index.js'\ntest('positive', () => assert.equal(double(2), 4))\n"
const spec = 'Double all finite numbers, preserving sign.'
const reply = (text, toolCalls = []) => ({ text, toolCalls, inputTokens: 100, outputTokens: 30, totalTokens: 130 })
const edit = (text) =>
  reply('', [{ name: 'apply_patch', args: { edits: [{ path: file, start: 1, end: 1, text }] } }])
const checkCall = (probe_code) => reply('', [{ name: 'run_property_probe', args: { probe_code } }])

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-v51-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function fixture(t) {
  const root = temp(t)
  fs.mkdirSync(path.join(root, 'src'))
  fs.mkdirSync(path.join(root, 'tests'))
  fs.writeFileSync(path.join(root, file), orig)
  fs.writeFileSync(path.join(root, 'tests/public.test.js'), testSource)
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}')
  return root
}

function runMock(root, answers, extra = {}) {
  const calls = []
  return runCodingAgentTask({
    variant: 'v5.1',
    taskDir: root,
    taskSummary: spec,
    model: 'small',
    provider: 'ollama',
    call: async (o) => {
      calls.push(o)
      const a = answers.shift()
      assert.ok(a, 'unexpected call ' + o.forceToolName + ' #' + calls.length)
      return a
    },
    ...extra
  }).then((r) => ({ ...r, calls }))
}

test('v5.1 extracts exported API signatures without leaking implementation body to black-box probe', async (t) => {
  const root = fixture(t)
  const secretImpl = 'export function double(x) { const HIDDEN_IMPL_MARKER = 42; return x * 2 }'
  const probe = [
    "import assert from 'node:assert/strict'",
    "import { double } from './src/index.js'",
    "check('negative', () => assert.equal(double(-3), -6))",
    "check('zero', () => assert.equal(double(0), 0))"
  ].join('\n')
  const r = await runMock(root, [edit(secretImpl), checkCall(probe), reply('APPROVE: clean')])
  assert.equal(r.accepted, true)
  assert.equal(r.variant, 'v5.1')
  const probePrompt = r.calls[1].messages[0].text
  assert.match(probePrompt, /export function double\(x\)/)
  assert.doesNotMatch(probePrompt, /HIDDEN_IMPL_MARKER/)

  const sigs = extractExports({
    'src/rl.js': 'export function createLim({ cap }) { return { allow(k, t) { return cap + k.length + t } } }'
  })
  assert.match(sigs, /createLim\(\{ cap \}\) -> \{ allow\(k, t\) \}/)
  assert.doesNotMatch(sigs, /k\.length/)
})

test('v5.1 check() runs all cases independently, validates in one batch, and prunes unsupported cases cleanly', async (t) => {
  const root = fixture(t)
  const mixedProbe = [
    "import assert from 'node:assert/strict'",
    "import { double } from './src/index.js'",
    "check('positive', () => assert.equal(double(5), 10))",
    "check('negative sign', () => assert.equal(double(-3), -6))",
    "check('unsupported rule', () => assert.equal(double(1), 999))",
    "check('zero', () => assert.equal(double(0), 0))"
  ].join('\n')
  const r = await runMock(root, [
    edit(partial),
    checkCall(mixedProbe),
    reply('CASE 1: CONFIRMED: negative input must preserve sign\nCASE 2: UNSUPPORTED: 1 doubled is 2 not 999'),
    edit(correct),
    reply('APPROVE: verified')
  ])
  assert.equal(r.accepted, true)
  assert.equal(r.usage.byRole.probe.calls, 1)
  assert.equal(r.usage.byRole.validate.calls, 1)
  assert.doesNotMatch(r.probeCode, /unsupported rule/)
  assert.match(r.probeCode, /negative sign/)
  assert.equal(r.calls.length, 5)
})

test('v5.1 prunes a single unsupported case when >= 4 valid checks remain passing without regenerating probe', async (t) => {
  const root = fixture(t)
  const probeWithOneBad = [
    "import assert from 'node:assert/strict'",
    "import { double } from './src/index.js'",
    "check('c1', () => assert.equal(double(1), 2))",
    "check('c2', () => assert.equal(double(-2), -4))",
    "check('c3', () => assert.equal(double(0), 0))",
    "check('c4', () => assert.equal(double(1.5), 3))",
    "check('bad', () => assert.equal(double(3), 99))"
  ].join('\n')
  const r = await runMock(root, [
    edit(correct),
    checkCall(probeWithOneBad),
    reply('UNSUPPORTED: 3 doubled is 6, not 99'),
    reply('APPROVE: all remaining checks pass')
  ])
  assert.equal(r.accepted, true)
  assert.equal(r.usage.byRole.probe.calls, 1)
  assert.doesNotMatch(r.probeCode, /check\('bad'/)
})

test('v5.1 instrument accepts named/strict assert imports, destructuring, scoped state checks, and gives specific diagnostics', (t) => {
  const root = fixture(t)
  fs.writeFileSync(path.join(root, file), correct + '\n')

  // Named assert import + assignment tracking + check() inside loop
  const namedScript = [
    "import { equal } from 'node:assert/strict'",
    "import { double } from './src/index.js'",
    'for (const n of [-2, 3]) {',
    '  check("n=" + n, () => { let out; out = double(n); equal(out, n * 2) })',
    '}'
  ].join('\n')
  const ok1 = executeProbe(root, namedScript, [file])
  assert.equal(ok1.valid, true, ok1.output)
  assert.equal(ok1.passed, true)
  assert.equal(ok1.cases.length, 2)

  // Separate check() blocks calling stateful methods with same syntax must NOT false-positive as ambiguous
  fs.writeFileSync(
    path.join(root, file),
    'export function make() { let n = 0; return { step() { n++; return { ok: true, count: n } } } }\n'
  )
  const scopedState = [
    "import { strict as assert } from 'node:assert'",
    "import { make } from './src/index.js'",
    "check('a', () => { const s = make(); assert.equal(s.step().ok, true) })",
    "check('b', () => { const s = make(); assert.equal(s.step().count, 1) })"
  ].join('\n')
  const ok2 = executeProbe(root, scopedState, [file])
  assert.equal(ok2.valid, true, ok2.output)
  assert.equal(ok2.passed, true)

  // Specific diagnostic for wrong relative path ../src/index.js
  const badPath = executeProbe(
    root,
    "import assert from 'node:assert/strict'\nimport { make } from '../src/index.js'\nassert.ok(make())",
    [file]
  )
  assert.equal(badPath.valid, false)
  assert.match(badPath.output, /\.\.\/src\/index\.js/)
  assert.match(badPath.output, /\.\/src\/index\.js/)

  // Specific diagnostic for node:test import
  const nodeTest = executeProbe(
    root,
    "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { make } from './src/index.js'\ntest('x', () => assert.ok(make()))",
    [file]
  )
  assert.equal(nodeTest.valid, false)
  assert.match(nodeTest.output, /node:test/)
})

test('v5.1 adjudicator refutes hallucinated reviewer objections when execution proves contract compliance', async (t) => {
  const root = fixture(t)
  const goodProbe = [
    "import assert from 'node:assert/strict'",
    "import { double } from './src/index.js'",
    "check('neg', () => assert.equal(double(-2), -4))"
  ].join('\n')
  // Reviewer hallucinates that double(-2) should be +4; review_check asserts reviewer's wrong claim and fails with actual -4 !== 4
  const wrongClaimCheck = [
    "import assert from 'node:assert/strict'",
    "import { double } from './src/index.js'",
    'assert.equal(double(-2), 4)'
  ].join('\n')
  const r = await runMock(root, [
    edit(correct),
    checkCall(goodProbe),
    reply('REJECT: double(-2) returns -4 instead of 4'),
    checkCall(wrongClaimCheck),
    reply('APPROVE: Execution returned -4 which preserves sign as required; reviewer claim of 4 is unsupported.')
  ])
  assert.equal(r.accepted, true)
  assert.equal(r.review.decision, 'APPROVE')
  assert.equal(r.review.objections.length, 1)
})

test('v5.1 review-guided repair fixes a confirmed reviewer counterexample and passes re-review', async (t) => {
  const root = fixture(t)
  const weakProbe = [
    "import assert from 'node:assert/strict'",
    "import { double } from './src/index.js'",
    "check('pos', () => assert.equal(double(3), 6))"
  ].join('\n')
  const negCheck = [
    "import assert from 'node:assert/strict'",
    "import { double } from './src/index.js'",
    'assert.equal(double(-2), -4)'
  ].join('\n')
  const r = await runMock(root, [
    edit(partial),
    checkCall(weakProbe),
    reply('REJECT: double(-2) returns 4 instead of -4'),
    checkCall(negCheck),
    reply('REJECT: Contract requires preserving sign on negative inputs'),
    edit(correct),
    reply('APPROVE: Negative sign is now preserved and verified')
  ])
  assert.equal(r.accepted, true)
  assert.equal(r.review.decision, 'APPROVE')
  assert.equal(r.review.repairedFromReview, true)
  assert.equal(r.finalSrc.trim(), correct)
  assert.equal(r.usage.total, r.totalTokens + r.review.tokens)
  assert.equal(r.usage.calls.length, r.llmCalls + r.review.calls)
})

test('v5.1 stratified mutations, tolerant edits, concise failures, and --save-probe standalone export work cleanly', async (t) => {
  const multiOp = {
    'src/a.js': 'export function f(a, b, c, d) {\n  if (a < b && b < c) return a + b\n  if (c > d || a === d) return c - d\n  return a * d\n}\n'
  }
  const strat = mutationsFor(multiOp, 4, { stratified: true })
  assert.equal(strat.length, 4)
  assert.ok(new Set(strat.map((m) => m.line)).size >= 3, 'stratified mutations should span lines')

  // Tolerant edits strip line-number gutter and clamp EOF+1
  const edited = applyEdits(
    { 'src/a.js': 'export const x = 1\n' },
    [{ path: 'src/a.js', start: 1, end: 2, text: '1|export const x = 2' }],
    { 'src/a.js': [1, 1] },
    { tolerant: true }
  )
  assert.equal(edited['src/a.js'], 'export const x = 2\n')

  // Concise drops passing test lines when a failure is present
  const out = concise('✔ pass 1\n✔ pass 2\n✖ fail case\nAssertionError: expected 1 got 2')
  assert.doesNotMatch(out, /pass 1/)
  assert.match(out, /AssertionError/)

  // Prune + standalone export runs directly in Node
  const raw = [
    "import assert from 'node:assert/strict'",
    "import { double } from './src/index.js'",
    "check('keep', () => assert.equal(double(-2), -4))",
    "check('drop', () => assert.equal(double(1), 99))"
  ].join('\n')
  const pruned = pruneProbeCases(raw, [1])
  assert.doesNotMatch(pruned, /drop/)
  const root = fixture(t)
  fs.writeFileSync(path.join(root, file), correct + '\n')
  const saved = path.join(root, 'regression.mjs')
  fs.writeFileSync(saved, standaloneProbe(pruned))
  execFileSync(process.execPath, [saved], { cwd: root })

  // CLI --save-probe writes standalone regression script
  const destPatch = path.join(temp(t), 'fix.patch')
  const destProbe = path.join(temp(t), 'saved.mjs')
  const root2 = fixture(t)
  const answers = [edit(correct), checkCall(pruned), reply('APPROVE: ok')]
  const server = http.createServer(async (req, res) => {
    for await (const chunk of req) void chunk
    const a = answers.shift()
    const tool_calls = a.toolCalls.map((tc) => ({ function: { name: tc.name, arguments: tc.args } }))
    res.end(JSON.stringify({ message: { content: a.text, tool_calls }, prompt_eval_count: 100, eval_count: 30 }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const res = await promisify(execFile)(process.execPath, [
    'src/cli.js',
    'run',
    '--repo',
    root2,
    '--spec',
    spec,
    '--variant',
    'v5.1',
    '--provider',
    'ollama',
    '--model',
    'demo',
    '--base-url',
    'http://127.0.0.1:' + server.address().port,
    '--json',
    '--patch',
    destPatch,
    '--save-probe',
    destProbe
  ])
  const parsed = JSON.parse(res.stdout)
  assert.equal(parsed.accepted, true)
  assert.equal(parsed.variant, 'v5.1')
  assert.ok(fs.existsSync(destPatch))
  assert.ok(fs.existsSync(destProbe))
  assert.match(fs.readFileSync(destProbe, 'utf8'), /__hpCheck/)
})

test('v5.1 structured probe tool compiles independent check() cases, enforces >=4 cases, and rejects custom check() wrappers', async (t) => {
  const root = fixture(t)
  const tooFew = buildStructuredProbe({
    imports: extractImportLines({ [file]: orig }),
    cases: [{ name: 'only one', body: 'assert.equal(double(2), 4)' }]
  })
  assert.equal(tooFew.code, '')
  assert.match(tooFew.error, /received 1/)

  const built = buildStructuredProbe({
    imports: extractImportLines({ [file]: orig }),
    cases: [
      { name: 'zero', body: 'assert.equal(double(0), 0)' },
      { name: 'negative', body: 'assert.equal(double(-3), -6)' },
      { name: 'decimal', body: 'assert.equal(double(1.5), 3)' },
      { name: 'large', body: 'assert.equal(double(100), 200)' }
    ]
  })
  assert.equal(built.structured, true)
  fs.writeFileSync(path.join(root, file), correct + '\n')
  const exec = executeProbe(root, built.code, [file])
  assert.equal(exec.valid, true, exec.output)
  assert.equal(exec.passed, true)
  assert.equal(exec.cases.length, 4)

  // Reject user-defined check() wrapper that can swallow errors
  const customWrapper = [
    "import assert from 'node:assert/strict'",
    "import { double } from './src/index.js'",
    'function check(n, fn) { try { fn() } catch {} }',
    "check('x', () => assert.equal(double(2), 999))"
  ].join('\n')
  const rejected = executeProbe(root, customWrapper, [file])
  assert.equal(rejected.valid, false)
  assert.match(rejected.output, /Do not declare your own check/)

  // 6 simultaneous failing cases with long diffs must preserve :CASES: parsing without truncation
  const sixFailing = buildStructuredProbe({
    imports: extractImportLines({ [file]: orig }),
    cases: Array.from({ length: 6 }, (_, i) => ({
      name: `fail case ${i + 1}`,
      body: `assert.deepEqual({ value: double(${i + 1}), pad: '${'x'.repeat(80)}' }, { value: 9999, pad: '${'y'.repeat(80)}' })`
    }))
  })
  const multiFail = executeProbe(root, sixFailing.code, [file])
  assert.equal(multiFail.valid, true)
  assert.equal(multiFail.passed, false)
  assert.equal(multiFail.cases.length, 6)
  assert.ok(multiFail.cases.every((c) => !c.passed && c.validCase && c.error.length > 0))

  // Baseline source is passed to validate without leaking candidate implementation
  const root2 = fixture(t)
  const r = await runMock(root2, [
    edit(partial),
    reply('', [
      {
        name: 'run_property_probe',
        args: {
          imports: extractImportLines({ [file]: orig }),
          cases: [
            { name: 'zero', body: 'assert.equal(double(0), 0)' },
            { name: 'negative', body: 'assert.equal(double(-3), -6)' },
            { name: 'decimal', body: 'assert.equal(double(1.5), 3)' },
            { name: 'large', body: 'assert.equal(double(100), 200)' }
          ]
        }
      }
    ]),
    reply('CONFIRMED: sign must be preserved'),
    edit(correct),
    reply('APPROVE: ok')
  ])
  assert.equal(r.accepted, true)
  const validatePrompt = r.calls[2].messages[0].text
  assert.match(validatePrompt, /Original baseline source/)
  assert.doesNotMatch(validatePrompt, /Math\.abs/)
})

test('four unseen benchmark tasks start red on public tests and have valid non-embedded holdouts', (t) => {
  assert.equal(unseenTasks.length, 4)
  for (const task of unseenTasks) {
    const dir = temp(t)
    fs.mkdirSync(path.join(dir, 'src'))
    fs.mkdirSync(path.join(dir, 'tests'))
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}')
    fs.writeFileSync(path.join(dir, file), task.src)
    fs.writeFileSync(path.join(dir, 'tests/public.test.js'), task.publicTest)
    const r = runRepoTests(dir)
    assert.equal(r.passed, false, task.id + ' should fail public tests initially')
    assert.ok(r.tests > 0, task.id + ' should execute at least one test')
    assert.ok(task.holdoutTest.includes('assert.'))
  }
})
