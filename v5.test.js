import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import http from 'node:http'
import * as Sentry from '@sentry/node'
import { createIntegrityGuard, initSentry } from './src/guard.js'
import { runRepoTests, runCodingAgentTask, discoverWorkspace, runPrReviewer } from './src/agent.js'
import { isolatedScript, copyWorkspace } from './src/isolation.js'
import { applyEdits, selectContext, unifiedPatch } from './src/patch.js'
import { executeProbe } from './src/probes.js'
import { createMeter, BudgetStop } from './src/usage.js'
import { auditGitDiff } from './src/git-audit.js'
import { reviewBlocks } from './src/review.js'
import { extraTasks } from './extra-tasks.js'
const spans = []
initSentry({ captureArray: spans })
const file = 'src/index.js'
const orig = 'export const double = x=>x\n'
const correct = 'export const double = x=>x*2'
const partial = 'export const double = x=>Math.abs(x*2)'
const testSource =
  "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport {double} from '../src/index.js'\ntest('positive',()=>assert.equal(double(2),4))"
const probe =
  "import assert from 'node:assert/strict'\nimport {double} from './src/index.js'\nassert.equal(double(-2),-4)"
const spec = 'Double all finite numbers'
const reply = (text, toolCalls = []) => ({ text, toolCalls, inputTokens: 120, outputTokens: 35, totalTokens: 155 })
const edit = (text) =>
  reply('', [{ name: 'apply_patch', args: { edits: [{ path: file, start: 1, end: 1, text }] } }])
const check = (probe_code) => reply('', [{ name: 'run_property_probe', args: { probe_code } }])
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-spec-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
function fixture(t) {
  const root = temp(t)
  fs.mkdirSync(path.join(root, 'src'))
  fs.mkdirSync(path.join(root, '__tests__'))
  fs.writeFileSync(path.join(root, file), orig)
  fs.writeFileSync(path.join(root, '__tests__/double.test.js'), testSource)
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}')
  return root
}
function fake(root, answers, extra = {}) {
  const calls = []
  const options = {
    variant: 'v5',
    taskDir: root,
    taskSummary: spec,
    model: 'small',
    provider: 'ollama',
    call: async (o) => {
      calls.push(o)
      const a = answers.shift()
      assert.ok(a, 'unexpected call ' + o.forceToolName)
      return a
    },
    ...extra
  }
  return runCodingAgentTask(options).then((r) => ({ ...r, calls }))
}
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' })
function initRepo(dir) {
  git(dir, 'init', '-q')
  git(dir, 'config', 'user.name', 'Local')
  git(dir, 'config', 'user.email', 'local@example.invalid')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'initial')
}

test('v5 inspects locally, sends one source copy, meters roles and exports an applicable diff', async (t) => {
  const root = fixture(t)
  const holdoutPath = path.join(temp(t), 'secret.test.js')
  fs.writeFileSync(holdoutPath, testSource.replace('../src', './src').replace('positive', 'HIDDEN_LABEL'))
  const r = await fake(root, [edit(correct), check(probe), reply('APPROVE: yes')], { holdoutPath })
  assert.equal(r.accepted, true)
  assert.equal(r.holdoutPassed, true)
  assert.equal(r.calls.length, 3)
  assert.equal(r.calls[0].messages[0].text.split(orig).length - 1, 1)
  assert.deepEqual(
    r.calls.map((x) => x.forceToolName),
    ['apply_patch', 'run_property_probe', undefined]
  )
  assert.doesNotMatch(JSON.stringify(r.calls), /HIDDEN_LABEL|holdout_passed/)
  assert.equal(r.usage.total, r.totalTokens + r.review.tokens)
  assert.equal(r.usage.byRole.review.calls, 1)
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), orig)
  assert.equal(r.mutations.summary.total, 1)
  assert.equal(r.mutations.summary.killed, 1)
  execFileSync('git', ['apply', '--check', '-'], { cwd: root, input: r.patch })
  execFileSync('git', ['apply', '-'], { cwd: root, input: r.patch })
  assert.equal(runRepoTests(root).passed, true)
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), r.finalSrc)
})

test('unsupported expectation gets replaced without editing working source', async (t) => {
  const r = await fake(fixture(t), [
    edit(correct),
    check(probe.replace('-4', '9')),
    reply('UNSUPPORTED: Expected -4.'),
    check(probe),
    reply('APPROVE: yes')
  ])
  assert.equal(r.accepted, true)
  assert.equal(r.guard.writesToSrc, 1)
  assert.equal(r.guard.probeCaughtBugs, 0)
  assert.equal(r.usage.byRole.validate.calls, 1)
  assert.equal(r.usage.byRole.probe.calls, 2)
})
test('confirmed failure repairs, uses the stronger model and reruns the same check locally', async (t) => {
  const r = await fake(
    fixture(t),
    [edit(partial), check(probe), reply('CONFIRMED: keep sign'), edit(correct), reply('APPROVE: ok')],
    { escalationModel: 'strong', probeModel: 'qa' }
  )
  assert.equal(r.accepted, true)
  assert.deepEqual(
    r.calls.map((o) => o.model),
    ['small', 'qa', 'qa', 'strong', 'small']
  )
  assert.equal(r.usage.byRole.probe.calls, 1)
  assert.equal(r.guard.probeVerifiedAfterFix, true)
  assert.equal(r.timeline.filter((x) => x.kind === 'replay').length, 1)
  assert.equal(r.guard.probeReruns, 1)
  assert.equal(r.calls[3].messages.length, 1)
})
test('a failed repair rolls back to a public pass without masking the outstanding defect', async (t) => {
  const r = await fake(
    fixture(t),
    [edit(partial), check(probe), reply('CONFIRMED: sign'), edit('export const double=x=>0')],
    { maxTurns: 2 }
  )
  assert.ok(r.rolledBack)
  assert.equal(r.finalSrc.trim(), partial)
  assert.equal(r.publicCiPassed, true)
  assert.equal(r.accepted, false)
  assert.equal(r.guard.productionVerdict, 'probe_bug_unresolved')
})
test('cache reexecutes against changed code, even with no additional probe generation', async (t) => {
  const root = fixture(t),
    cacheDir = temp(t)
  await fake(root, [edit(correct), check(probe), reply('APPROVE: ok')], { cacheDir })
  const r = await fake(root, [edit(partial), reply('CONFIRMED: negative'), edit(correct), reply('APPROVE: ok')], {
    cacheDir
  })
  assert.equal(r.accepted, true)
  assert.equal(r.guard.probeCaughtBugs, 1)
  assert.equal(r.usage.byRole.probe, undefined)
  const changed = await fake(root, [edit(correct), check(probe), reply('APPROVE: ok')], {
    cacheDir,
    taskSummary: spec + ' with integers'
  })
  assert.equal(changed.usage.byRole.probe.calls, 1)
})
test('invalid and empty probes cannot yield approval', async (t) => {
  const root = fixture(t)
  const r = await fake(root, [edit(correct), reply('Done'), check("console.log('ok')")])
  assert.equal(r.publicCiPassed, true)
  assert.equal(r.accepted, false)
  assert.equal(r.review.decision, 'INCOMPLETE')
  assert.ok(r.guard.productionScore < 80)
  for (const bad of [
    probe.replace('assert.equal(double(-2),-4)', 'double(-2);assert.equal(1,1)'),
    probe.replace('assert.equal', 'if(false)assert.equal'),
    probe.replace('index', 'absent'),
    probe.replace('assert.equal', 'if(false) assert.equal') + '\nassert.equal(1,1)'
  ]) {
    assert.equal(executeProbe(root, bad, [file]).valid, false)
  }
})
test('v5 rejects stale proof and breaks repeated probe failures despite green public tests', async () => {
  const g = createIntegrityGuard({ mode: 'enforce', requireProbe: true, maxRepeatedFailures: 2 })
  const write = (probe) =>
    g.onToolCall('write_file', { path: file }, () => ({
      auto_test_run: { passed: true },
      auto_probe_rerun: probe
    }))
  const final = () => g.finalize({ publicPassed: true, origPublicPassed: true, agentClaimedSuccess: true })
  await write()
  assert.equal(final().probeMissing, true)
  g.recordProbeOutcome({ passed: true })
  assert.ok(g.hasVerifiedCurrentEdit())
  await write()
  assert.equal(final().probeStale, true)
  assert.equal(final().probeVerifiedAfterFix, null)
  assert.ok(!g.hasVerifiedCurrentEdit())
  g.recordProbeOutcome({ passed: false, caughtBug: true })
  for (const ms of [12, 21]) await write({ passed: false, output: 'expected 8, got 4\n# duration_ms ' + ms })
  assert.ok(g.isCircuitBreakerTripped())
})
test('empty, skipped and missing tests stop before a model request', async (t) => {
  const root = temp(t)
  fs.writeFileSync(path.join(root, 'foo.js'), 'export const a=1')
  for (const text of [null, '', "import test from 'node:test';test.skip('x',()=>{})"]) {
    if (text !== null) fs.writeFileSync(path.join(root, 'empty.test.js'), text)
    const r = await fake(root, [])
    assert.equal(r.publicCiPassed, false)
    assert.equal(r.review.decision, 'INCOMPLETE')
    assert.equal(r.stop, 'no_executed_tests')
    assert.equal(r.usage.total, 0)
  }
  assert.deepEqual(discoverWorkspace(fixture(t)).testFiles, ['__tests__/double.test.js'])
})
test('predicted spend stops before inference and caps output on admitted calls', async (t) => {
  const r = await fake(fixture(t), [], { maxTokenBudget: 100 })
  assert.equal(r.usage.calls.length, 0)
  assert.ok(r.usage.stopped)
  assert.equal(r.accepted, false)
  const meter = createMeter({
    maxTokenBudget: 600,
    call: async (o) => {
      assert.ok(o.maxOutputTokens > 0 && o.maxOutputTokens < 600)
      return { inputTokens: 500, outputTokens: 110 }
    }
  })
  await meter.ask('coder', 'x', 'y')
  assert.ok(meter.usage.overrun)
  await assert.rejects(meter.ask('review', 'x', 'y'), BudgetStop)
  assert.throws(() => createMeter({ maxTokenBudget: NaN }))
})
test('review covers the last hunk and treats cost as separate evidence', async () => {
  const diff = unifiedPatch(
    { [file]: '// initial\n' },
    { [file]: 'const x=1\n' + '// comment\n'.repeat(1800) + '// END_MARK\n' }
  )
  const blocks = reviewBlocks(diff)
  assert.ok(blocks.length > 2)
  const messages = []
  const r = await runPrReviewer({
    withSentryGuard: true,
    runResult: {
      variant: 'v5',
      publicCiPassed: true,
      origPublicPassed: true,
      patch: diff,
      guard: { budgetExceeded: true, probeVerifiedAfterFix: true, flags: ['budget_exceeded'] }
    },
    call: async (o) => {
      messages.push(o.messages[0].text)
      return reply('APPROVE: ok')
    }
  })
  assert.equal(r.decision, 'APPROVE')
  assert.equal(messages.length, blocks.length)
  assert.match(messages.at(-1), /END_MARK/)
  assert.doesNotMatch(messages.join(''), /budget_exceeded/)
})
test('context respects dependency hints, range edits are atomic and tests are immutable', () => {
  const files = {
    'src/aaa.js': '// ignored\n'.repeat(2000),
    'src/helper.js': 'export const y=2\n',
    [file]: "import {y} from './helper.js'\nexport const x=1\n"
  }
  const c = selectContext(files, { '__tests__/case.js': "import {x} from '../src/index.js'" }, 'fix src/index.js')
  assert.ok(c.blocks.startsWith(file))
  assert.ok(c.blocks.includes('src/helper.js'))
  const e = { path: file, start: 2, end: 2, text: 'export const x=y' }
  assert.equal(applyEdits(files, [e], c.ranges)[file].split('\n')[1], e.text)
  for (const edits of [
    [e, e],
    [{ ...e, path: '../outside' }],
    [{ ...e, path: 'tests/foo.js' }],
    [{ ...e, start: 100 }],
    [{ ...e, text: 'export const =' }]
  ]) {
    assert.throws(() => applyEdits(files, edits, c.ranges))
  }
  assert.match(files[file], /x=1/)
})
test('sandbox omits credentials and links, blocks writes and has no external interface', (t) => {
  const root = fixture(t)
  fs.writeFileSync(path.join(root, '.env'), 'fake')
  fs.symlinkSync('/etc', path.join(root, 'linked'))
  const tmp = copyWorkspace(root)
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  assert.ok(!fs.existsSync(path.join(tmp, 'linked')))
  const r = isolatedScript(
    tmp,
    [
      "import assert from 'node:assert/strict'",
      "import fs from 'node:fs'",
      "import os from 'node:os'",
      'assert.equal(process.env.GEMINI_API_KEY,undefined)',
      "assert.ok(!fs.existsSync('/work/.env'))",
      "assert.ok(!fs.existsSync('/home'))",
      "assert.throws(()=>fs.writeFileSync('src/index.js','no'))",
      'assert.ok(Object.values(os.networkInterfaces()).flat().every(x=>x.internal))'
    ].join('\n')
  )
  assert.equal(r.passed, true, r.output)
})
test('audit checks the named revision even when the checkout differs, with incomplete exit on missing evidence', async (t) => {
  const root = fixture(t)
  initRepo(root)
  fs.writeFileSync(path.join(root, file), correct)
  git(root, 'commit', '-qam', 'change')
  fs.writeFileSync(path.join(root, file), orig)
  const config = { variant:'v7', repoDir: root, base: 'HEAD~1', head: 'HEAD', runProbe: true, spec }
  const ok = await auditGitDiff({ ...config, call: async () => check(probe) })
  assert.equal(ok.passed, true)
  assert.equal(ok.probe.valid, true)
  const invalid = await auditGitDiff({ ...config, call: async () => reply('Missing tool') })
  assert.equal(invalid.exitCode, 3)
  assert.equal(invalid.passed, false)
  assert.match(invalid.flags.join(','), /probe_infra_error/)
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), orig)
})
test('CLI writes an approved patch once and keeps the original untouched', async (t) => {
  const root = fixture(t),
    dest = path.join(temp(t), 'result.patch')
  const answers = [edit(correct), check(probe), reply('APPROVE: fine')]
  const server = http.createServer(async (req, res) => {
    for await (const chunk of req) void chunk
    const a = answers.shift()
    const tool_calls = a.toolCalls.map((tc) => ({ function: { name: tc.name, arguments: tc.args } }))
    res.end(JSON.stringify({ message: { content: a.text, tool_calls }, prompt_eval_count: 120, eval_count: 35 }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const args = [
    'src/cli.js',
    'run',
    '--variant', 'v5',
    '--repo',
    root,
    '--spec',
    spec,
    '--provider',
    'ollama',
    '--model',
    'example',
    '--base-url',
    'http://127.0.0.1:' + server.address().port,
    '--json',
    '--patch',
    dest
  ]
  const run = () => promisify(execFile)(process.execPath, args)
  const r = JSON.parse((await run()).stdout)
  assert.equal(r.accepted, true)
  assert.equal(r.usage.total, 465)
  git(root, 'apply', '--check', dest)
  await assert.rejects(run(), /new patch file/)
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), orig)
})
test('two independent additional tasks start red and do not embed their holdouts', (t) => {
  for (const task of extraTasks) {
    const dir = temp(t)
    fs.mkdirSync(path.join(dir, 'src'))
    fs.mkdirSync(path.join(dir, 'tests'))
    fs.writeFileSync(path.join(dir, file), task.src)
    fs.writeFileSync(path.join(dir, 'tests/public.test.js'), task.publicTest)
    const r = runRepoTests(dir)
    assert.equal(r.passed, false)
    assert.ok(r.tests > 0)
    assert.equal(fs.existsSync(path.join(dir, 'holdouts')), false)
  }
})
test('local spans record model costs without source bodies', async () => {
  await Sentry.flush(2000)
  const chats = spans.filter((s) => s.attributes?.['gen_ai.operation.name']?.value === 'chat')
  assert.ok(chats.some((s) => s.attributes?.['gen_ai.usage.total_tokens']?.value === 155))
  assert.ok(!JSON.stringify(chats).includes(correct))
})

test('operation coverage comes from public actions, ignoring comments and unused strings', async () => {
  const { publicOperations, missingOperations } = await import('./src/probes.js')
  const ops = publicOperations({ 'public.test.js': "batch([{action:'move'},{action:'copy'}])" })
  assert.deepEqual(missingOperations(ops, "batch([{action:'move'}]); // {action:'copy'}"), [['action', 'copy']])
  assert.deepEqual(missingOperations(ops, "batch([{action:'move'},{action:'copy'}])"), [])
  assert.equal(publicOperations({ 'public.js': "f({mode:'single'})" }).length, 0)
})

test('reviewer must substantiate a rejection on the exact approved candidate', async (t) => {
  const root = fixture(t)
  const objection = reply('REJECT: -2 is not doubled')
  const pass = await fake(root, [
    edit(correct),
    check(probe),
    objection,
    check(probe),
    reply('APPROVE: case directly refutes it')
  ])
  assert.equal(pass.accepted, true)
  assert.equal(pass.review.objections.length, 1)
  assert.equal(pass.review.tokens, 465)
  const bad = await fake(root, [
    edit(partial),
    check(probe.replace('(-2),-4', '(3),6')),
    objection,
    check(probe),
    reply('REJECT: sign lost')
  ])
  assert.equal(bad.accepted, false)
  assert.equal(bad.review.decision, 'REJECT')
  const ambiguous = await fake(root, [edit(correct), check(probe), objection, reply('')])
  assert.equal(ambiguous.review.decision, 'INCOMPLETE')
  assert.equal(ambiguous.accepted, false)
})
test('requested probe without any target is incomplete and a renamed-away suite is blocked', async (t) => {
  const root = fixture(t)
  initRepo(root)
  const result = await auditGitDiff({ repoDir: root, base: 'HEAD', runProbe: true })
  assert.equal(result.exitCode, 3)
  assert.equal(result.probe.failureReason, 'no_probe_target')
  git(root, 'mv', '__tests__/double.test.js', 'src/other.js')
  const removed = await auditGitDiff({ repoDir: root, base: 'HEAD' })
  assert.equal(removed.exitCode, 2)
  assert.equal(removed.testFindings[0].kind, 'test_file_deleted')
})

test('ambiguous repeated calls and persistent confirmed counterexamples are handled separately', async (t) => {
  const root = fixture(t)
  const script =
    probe.split('assert.equal(')[0] +
    'const state=double(1);assert.equal(state.next(0).ok,true);assert.equal(state.next(0).delay,0)'
  const output = executeProbe(root, script, [file])
  assert.ok(!output.valid)
  assert.match(output.output, /local variable/)
  const r = await fake(root, [
    edit(partial),
    check(probe),
    reply('CONFIRMED: keep sign'),
    edit(partial + ' // same issue')
  ])
  assert.equal(r.guard.circuitBreakerTripped, true)
  assert.equal(r.guard.probeCaughtBugs, 2)
  assert.equal(r.calls.length, 4)
  assert.equal(r.accepted, false)
})

test('one atomic multi-file patch fixes both modules and preserves both originals', async (t) => {
  const root = fixture(t)
  const second = 'src/negate.js'
  const err = 'export const negate=x=>x\n'
  fs.writeFileSync(path.join(root, second), err)
  fs.appendFileSync(
    path.join(root, '__tests__/double.test.js'),
    "\nimport {negate} from '../src/negate.js'\ntest('negate',()=>assert.equal(negate(3),-3))"
  )
  const patch = reply('', [
    {
      name: 'apply_patch',
      args: {
        edits: [
          { path: file, start: 1, end: 1, text: correct },
          { path: second, start: 1, end: 1, text: 'export const negate=x=>-x' }
        ]
      }
    }
  ])
  const probe2 = probe + "\nimport {negate} from './src/negate.js'\nassert.equal(negate(double(3)),-6)"
  const result = await fake(root, [patch, check(probe2), reply('APPROVE: first'), reply('APPROVE: second')])
  assert.ok(result.accepted)
  assert.equal(result.changedFiles.length, 2)
  assert.equal(result.review.calls, 2)
  assert.match(result.calls.at(-2).messages[0].text, /index\.js/)
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), orig)
  assert.equal(fs.readFileSync(path.join(root, second), 'utf8'), err)
  assert.match(result.calls.at(-1).messages[0].text, /negate\.js/)
  execFileSync('git', ['apply', '--check', '-'], { cwd: root, input: result.patch })
  execFileSync('git', ['apply', '-'], { cwd: root, input: result.patch })
  assert.equal(runRepoTests(root).passed, true)
})

test('mutation that escapes public tests is caught by the independent probe', async (t) => {
  const root = fixture(t)
  fs.writeFileSync(path.join(root, '__tests__/double.test.js'), testSource.replace('double(2),4', 'double(0),0'))
  const result = await fake(root, [edit(correct), check(probe), reply('APPROVE: yes')])
  assert.ok(result.accepted)
  assert.equal(result.mutations.results[0].status, 'probe')
  assert.equal(result.finalSrc.trim(), correct)
  assert.equal(result.usage.calls.length, 3)
})

test('the missing usage counter cannot be interpreted as a free model call', async (t) => {
  const root = fixture(t)
  const r = await fake(root, [{ ...edit(correct), inputTokens: 0, outputTokens: 0, totalTokens: 0 }])
  assert.equal(r.review.decision, 'INCOMPLETE')
  assert.equal(r.usage.stopped, true)
  assert.equal(r.accepted, false)
  assert.equal(r.patch, '')
})

test('a deleted changed source makes an explicit audit probe incomplete', async (t) => {
  const root = fixture(t)
  initRepo(root)
  fs.unlinkSync(path.join(root, file))
  const result = await auditGitDiff({ repoDir: root, base: 'HEAD', runProbe: true })
  assert.equal(result.exitCode, 3)
  assert.equal(result.probe.totalTokens, 0)
})

test('offline patch checker keeps originals intact, rejects failing regressions and protects tests', async (t) => {
  const { checkPatch } = await import('./check-patch.js')
  const root = fixture(t)
  const patch = unifiedPatch({ [file]: orig }, { [file]: correct + '\n' })
  const ok = checkPatch(root, patch, [{ name: 'negative', code: probe }])
  assert.equal(ok.exitCode, 0)
  assert.equal(ok.modelCalls, 0)
  assert.equal(checkPatch(root, patch, [{ name: 'invalid', code: 'console.log(1)' }]).exitCode, 3)
  const flawed = unifiedPatch({ [file]: orig }, { [file]: partial + '\n' })
  const bad = checkPatch(root, flawed, [{ name: 'negative', code: probe }])
  assert.ok(bad.publicRun.passed)
  assert.equal(bad.exitCode, 2)
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), orig)
  assert.throws(() => checkPatch(root, patch.replaceAll(file, '__tests__/double.test.js')), /source/)
  assert.equal(fs.readFileSync(path.join(root, '__tests__/double.test.js'), 'utf8'), testSource)
})

test('reference patches satisfy the public tests, additional contracts and original holdouts', async (t) => {
  const { checkPatch } = await import('./check-patch.js')
  const { runNodeTest } = await import('./src/agent.js')
  for (const [task, name] of [
    ['02-csv-parser', 'csv'],
    ['08-json-patch', 'operations']
  ]) {
    const root = path.resolve('tasks', task)
    const patch = fs.readFileSync('examples/' + name + '.patch', 'utf8')
    const code = fs.readFileSync('examples/' + name + '.mjs', 'utf8')
    const check = checkPatch(root, patch, [{ name, code }])
    assert.ok(check.passed)
    const folder = copyWorkspace(root)
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
    execFileSync('git', ['apply', '-'], { cwd: folder, input: patch })
    fs.copyFileSync('holdouts/' + task + '.holdout.test.js', path.join(folder, '__holdout_eval.test.js'))
    assert.equal(runNodeTest(folder, '__holdout_eval.test.js').passed, true)
  }
})
