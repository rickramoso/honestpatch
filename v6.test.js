import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { runCodingAgentTask, runRepoTests } from './src/agent.js'
import { callModel, estimateCostUsd, isOpenAiReasoningModel } from './src/providers.js'
import { BudgetStop, createMeter } from './src/usage.js'
import { copyWorkspace, parseTestCounts, runIsolated } from './src/isolation.js'
import {
  applyEdits,
  changedLineNumbers,
  formatTestsPlain,
  mutationsFor,
  selectContext,
  unifiedPatch
} from './src/patch.js'
import {
  buildStructuredProbe,
  executeProbe,
  extractExports,
  extractImportLines,
  summarizeProbeCases
} from './src/probes.js'
import { auditGitDiff, formatAuditMarkdown, formatAuditSarif } from './src/git-audit.js'
import { initSentry } from './src/guard.js'

initSentry({ dsn: '', captureArray: [] })

const runFile = promisify(execFile)

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-v6-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' })
function initGitRepo(dir) {
  git(dir, 'init', '-q')
  git(dir, 'config', 'user.name', 'Test')
  git(dir, 'config', 'user.email', 'test@example.invalid')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'initial')
}

const reply = (text, toolCalls = [], extra = {}) => ({
  text,
  toolCalls,
  inputTokens: 120,
  outputTokens: 40,
  totalTokens: 160,
  ...extra
})

function makeClampFixture(t) {
  const root = temp(t)
  fs.mkdirSync(path.join(root, 'src'))
  fs.mkdirSync(path.join(root, 'tests'))
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module","scripts":{"test":"node --test tests/public.test.js"}}')
  fs.writeFileSync(
    path.join(root, 'src/index.js'),
    'export function clamp(x, lo, hi) {\n  if (x < lo) return lo\n  return x\n}\n'
  )
  fs.writeFileSync(
    path.join(root, 'tests/public.test.js'),
    `import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { clamp } from '../src/index.js'\ntest('clamps bounds', () => {\n  assert.equal(clamp(5, 0, 10), 5)\n  assert.equal(clamp(-2, 0, 10), 0)\n  assert.equal(clamp(15, 0, 10), 10)\n})\n`
  )
  return root
}

const clampGood = [
  'export function clamp(x, lo, hi) {',
  '  if (!Number.isFinite(x) || !Number.isFinite(lo) || !Number.isFinite(hi)) throw new TypeError("finite")',
  '  if (lo > hi) throw new RangeError("invalid range")',
  '  if (x < lo) return lo',
  '  if (x > hi) return hi',
  '  return x',
  '}'
].join('\n')

const clampSixCases = {
  imports: "import assert from 'node:assert/strict'\nimport { clamp } from './src/index.js'",
  cases: [
    { name: 'below min', body: 'assert.equal(clamp(-5, -2, 4), -2)' },
    { name: 'above max', body: 'assert.equal(clamp(9, -2, 4), 4)' },
    { name: 'at min boundary', body: 'assert.equal(clamp(0, 0, 10), 0)' },
    { name: 'equal bounds', body: 'assert.equal(clamp(7, 3, 3), 3)' },
    { name: 'invalid range throws', body: 'assert.throws(() => clamp(5, 10, 2), RangeError)' },
    { name: 'non-finite throws', body: 'assert.throws(() => clamp(NaN, 0, 10), TypeError); assert.throws(() => clamp(1, Infinity, 10), TypeError); assert.throws(() => clamp(1, 0, NaN), TypeError)' }
  ]
}

test('v6 runs baseline execution at 0 tokens before validate, uses plain-text tests, and fast-path approves when 100% diff mutations are killed', async (t) => {
  const root = makeClampFixture(t)
  const seen = []
  const answers = [
    // Turn 1 coder: fixes clamp properly
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 4, text: clampGood }] } }]),
    // Probe includes 1 unsupported case alongside 6 valid cases -> baseline executes at 0 tokens, validate prunes the 1 bad case
    reply('', [
      {
        name: 'run_property_probe',
        args: {
          imports: clampSixCases.imports,
          cases: [
            ...clampSixCases.cases,
            { name: 'unsupported NaN string', body: 'assert.equal(clamp(5, 0, 10), 99)' }
          ]
        }
      }
    ]),
    // Validate rejects the unsupported case
    reply('UNSUPPORTED: 5 is within [0, 10] so 5 is expected, not 99.')
  ]

  const res = await runCodingAgentTask({
    variant: 'v6',
    taskDir: root,
    taskTitle: 'Clamp',
    taskSummary: 'Clamp x into [lo, hi]. Throw RangeError when lo > hi.',
    model: 'small',
    escalationModel: 'strong',
    provider: 'ollama',
    call: async (req) => {
      seen.push(req)
      const next = answers.shift()
      assert.ok(next, 'Unexpected extra LLM call: ' + JSON.stringify(req.forceToolName))
      return next
    }
  })

  assert.equal(res.variant, 'v6')
  assert.equal(res.accepted, true)
  assert.equal(res.review.decision, 'APPROVE')
  assert.equal(res.review.fastPath, true)
  assert.equal(res.review.calls, 0)
  assert.equal(res.review.tokens, 0)
  assert.equal(res.usage.calls.length, 3)
  assert.ok(res.mutations.summary.killed / res.mutations.summary.total >= 0.65)
  assert.ok(res.mutations.summary.diffKilled >= 4)

  // Plain-text tests (no JSON.stringify escaped \n) in coder prompt
  assert.match(seen[0].messages[0].text, /--- tests\/public\.test\.js ---/)
  assert.equal(seen[0].cachePrefix, true)
  assert.ok(seen[0].messages[0].cachedPrefix)

  // Validate got real 0-token baseline execution note (NOT raw 1200-char source dump) and escalated to strong model
  const valCall = seen[2]
  assert.equal(valCall.model, 'strong')
  assert.match(valCall.messages[0].text, /Baseline execution \(original unpatched code\): FAILED/)
  assert.doesNotMatch(valCall.messages[0].text, /Original baseline source \(before patch\)/)
})

test('v6 runs compact independent review when a diff mutation survives or reviewMode is always', async (t) => {
  const root = makeClampFixture(t)
  const seen = []
  const answers = [
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 4, text: clampGood }] } }]),
    reply('', [{ name: 'run_property_probe', args: clampSixCases }]),
    reply('APPROVE: Clean implementation matching contract.')
  ]

  const res = await runCodingAgentTask({
    variant: 'v6',
    reviewMode: 'always',
    taskDir: root,
    taskTitle: 'Clamp',
    taskSummary: 'Clamp x into [lo, hi]. Throw RangeError when lo > hi.',
    model: 'small',
    reviewModel: 'reviewer-pro',
    provider: 'ollama',
    call: async (req) => {
      seen.push(req)
      return answers.shift()
    }
  })

  assert.equal(res.accepted, true)
  assert.equal(res.review.calls, 1)
  assert.equal(res.review.fastPath, undefined)
  assert.equal(seen[2].model, 'reviewer-pro')
  assert.match(seen[2].messages[0].text, /6 verified black-box cases:/)
  assert.doesNotMatch(seen[2].messages[0].text, /assert\.throws\(\(\) => clamp/)
})

test('v6 coder remembers previous failed attempts and does not prematurely halt when failing cases decrease', async (t) => {
  const root = makeClampFixture(t)
  const seen = []
  const partial1 = [
    'export function clamp(x, lo, hi) {',
    '  if (x < lo) return lo',
    '  if (x > hi) return hi',
    '  return x',
    '}'
  ].join('\n')
  const partial2 = [
    'export function clamp(x, lo, hi) {',
    '  if (lo > hi) throw new RangeError("invalid range")',
    '  if (x < lo) return lo',
    '  if (x > hi) return hi',
    '  return x',
    '}'
  ].join('\n')
  const answers = [
    // Turn 1: misses BOTH lo > hi and non-finite (2 probe cases fail)
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 4, text: partial1 }] } }]),
    reply('', [{ name: 'run_property_probe', args: clampSixCases }]),
    reply('CASE 1: CONFIRMED: lo > hi must throw RangeError.\nCASE 2: CONFIRMED: non-finite inputs must throw TypeError.'),
    // Turn 2: fixes lo > hi, still fails 1 already-confirmed case (non-finite) -> 0 tokens spent on replay/validate!
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 5, text: partial2 }] } }]),
    // Turn 3: fixes non-finite -> replay passes at 0 tokens and fast-path approves!
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 6, text: clampGood }] } }])
  ]

  const res = await runCodingAgentTask({
    variant: 'v6',
    taskDir: root,
    taskTitle: 'Clamp',
    taskSummary: 'Clamp x into [lo, hi]. Throw RangeError when lo > hi and TypeError on non-finite numbers.',
    model: 'small',
    provider: 'ollama',
    call: async (req) => {
      seen.push(req)
      const a = answers.shift()
      assert.ok(a, 'Unexpected extra call: ' + JSON.stringify(req.forceToolName))
      return a
    }
  })

  assert.equal(res.accepted, true)
  assert.equal(res.review.fastPath, true)
  assert.equal(seen.length, 5)
  assert.match(seen[3].messages[0].text, /Previous failed attempts \(avoid repeating\):/)
  assert.match(seen[3].messages[0].text, /Turn 1 \(src\/index\.js\): 2 regression case\(s\) failed/)
  assert.match(seen[4].messages[0].text, /Turn 2 \(src\/index\.js\): 1 regression case\(s\) failed/)
})

test('v6 probes support async/Promise functions, CommonJS (.cjs) modules, and native TypeScript (.ts) files', (t) => {
  // 1) Async ESM module
  const asyncDir = temp(t)
  fs.mkdirSync(path.join(asyncDir, 'src'))
  fs.writeFileSync(path.join(asyncDir, 'package.json'), '{"type":"module"}')
  const asyncSrc = `export async function fetchDouble(n) {\n  await Promise.resolve()\n  if (n < 0) throw new RangeError('negative')\n  return n * 2\n}\n`
  fs.writeFileSync(path.join(asyncDir, 'src/async.js'), asyncSrc)
  assert.match(extractExports({ 'src/async.js': asyncSrc }), /export async function fetchDouble\(n\)/)

  const builtAsync = buildStructuredProbe(
    {
      imports: extractImportLines({ 'src/async.js': asyncSrc }),
      cases: [
        { name: 'zero', body: 'assert.equal(await fetchDouble(0), 0)' },
        { name: 'positive', body: 'assert.equal(await fetchDouble(6), 12)' },
        { name: 'decimal', body: 'assert.equal(await fetchDouble(1.5), 3)' },
        { name: 'negative rejects', body: 'await assert.rejects(() => fetchDouble(-1), RangeError)' }
      ]
    },
    { allowAsync: true }
  )
  assert.match(builtAsync.code, /await check\("negative rejects", async \(\) =>/)
  const asyncPass = executeProbe(asyncDir, builtAsync.code, ['src/async.js'])
  assert.equal(asyncPass.valid, true)
  assert.equal(asyncPass.passed, true)
  assert.equal(asyncPass.cases.length, 4)
  assert.ok(asyncPass.cases.every((c) => c.passed && c.checks === 1))

  const asyncFailCode = builtAsync.code.replace('fetchDouble(6), 12', 'fetchDouble(6), 99')
  const asyncFail = executeProbe(asyncDir, asyncFailCode, ['src/async.js'])
  assert.equal(asyncFail.valid, true)
  assert.equal(asyncFail.passed, false)
  assert.equal(asyncFail.cases.filter((c) => !c.passed).length, 1)

  // 2) CommonJS module (.cjs)
  const cjsDir = temp(t)
  fs.mkdirSync(path.join(cjsDir, 'src'))
  const cjsSrc = `function add(a, b) { return a + b }\nfunction sub(a, b) { return a - b }\nmodule.exports = { add, sub }\n`
  fs.writeFileSync(path.join(cjsDir, 'src/math.cjs'), cjsSrc)
  const cjsImports = extractImportLines({ 'src/math.cjs': cjsSrc })
  assert.match(cjsImports, /const \{ add, sub \} = __mod0/)
  const cjsProbe = `${cjsImports}\ncheck('add', () => { assert.equal(add(2, 3), 5) })\ncheck('sub', () => { assert.equal(sub(5, 2), 3) })\n`
  const cjsRes = executeProbe(cjsDir, cjsProbe, ['src/math.cjs'])
  assert.equal(cjsRes.valid, true, cjsRes.output)
  assert.equal(cjsRes.passed, true, cjsRes.output)

  // 3) Native TypeScript module (.ts) with type-only exports skipped
  const tsDir = temp(t)
  fs.mkdirSync(path.join(tsDir, 'src'))
  fs.writeFileSync(path.join(tsDir, 'package.json'), '{"type":"module"}')
  const tsSrc = `export interface Item { value: number }\nexport type Total = number\nexport function sumItems(items: Item[]): Total {\n  return items.reduce((acc, it) => acc + it.value, 0)\n}\n`
  fs.writeFileSync(path.join(tsDir, 'src/sum.ts'), tsSrc)
  const tsImports = extractImportLines({ 'src/sum.ts': tsSrc })
  assert.match(tsImports, /import \{ sumItems \} from '\.\/src\/sum\.ts'/)
  assert.doesNotMatch(tsImports, /\b(?:Item|Total)\b/)
  const tsProbe = `${tsImports}\ncheck('sum', () => { assert.equal(sumItems([{ value: 2 }, { value: 3 }]), 5) })\n`
  const tsRes = executeProbe(tsDir, tsProbe, ['src/sum.ts'])
  assert.equal(tsRes.valid, true, tsRes.output)
  assert.equal(tsRes.passed, true, tsRes.output)
  assert.match(summarizeProbeCases(builtAsync.code), /4 verified black-box cases:/)
})

test('sandbox mounts node_modules read-only without copying it, preserves .bin symlinks, and parses multi-runner test counts', (t) => {
  const repo = temp(t)
  fs.mkdirSync(path.join(repo, 'src'))
  fs.mkdirSync(path.join(repo, 'node_modules/fake-lib'), { recursive: true })
  fs.mkdirSync(path.join(repo, 'node_modules/.bin'), { recursive: true })
  fs.writeFileSync(path.join(repo, 'package.json'), '{"type":"module","scripts":{"test":"fake-runner"}}')
  fs.writeFileSync(path.join(repo, 'node_modules/fake-lib/package.json'), '{"name":"fake-lib","type":"module","main":"index.js"}')
  fs.writeFileSync(path.join(repo, 'node_modules/fake-lib/index.js'), 'export const MAGIC = 42\n')
  const binScript = path.join(repo, 'node_modules/fake-lib/cli.js')
  fs.writeFileSync(binScript, '#!/usr/bin/env node\nimport { MAGIC } from "./index.js"\nconsole.log("Tests: 2 passed, 2 total | magic=" + MAGIC)\n', { mode: 0o755 })
  fs.symlinkSync('../fake-lib/cli.js', path.join(repo, 'node_modules/.bin/fake-runner'))
  fs.writeFileSync(path.join(repo, 'src/app.js'), 'import { MAGIC } from "fake-lib"\nconsole.log("IMPORTED=" + MAGIC)\n')

  const copy = copyWorkspace(repo)
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }))
  // node_modules contents must NOT have been copied onto disk in /tmp
  assert.equal(fs.existsSync(path.join(copy, 'node_modules/fake-lib/index.js')), false)

  // Inside Bubblewrap, both ESM package import AND symlinked .bin runner work read-only!
  const impRun = runIsolated(copy, 'node', ['src/app.js'])
  assert.equal(impRun.passed, true, impRun.output)
  assert.match(impRun.output, /IMPORTED=42/)

  const npmRun = runRepoTests(copy)
  assert.equal(npmRun.passed, true, npmRun.output)
  assert.equal(npmRun.tests, 2)
  assert.equal(npmRun.passedCount, 2)

  // Multi-runner count parser checks
  assert.deepEqual(parseTestCounts('  5 passing (12ms)\n  1 failing'), { tests: 6, passedCount: 5, reporter: 'mocha' })
  assert.deepEqual(parseTestCounts('Tests:  4 passed (4)'), { tests: 4, passedCount: 4, reporter: 'jest_vitest' })
  assert.deepEqual(parseTestCounts('1..3\nok 1 - a\nok 2 - b\nnot ok 3 - c'), { tests: 3, passedCount: 2, reporter: 'tap' })
  assert.deepEqual(parseTestCounts('3 pass\n0 fail'), { tests: 3, passedCount: 3, reporter: 'bun' })
})

test('AST context resolves transitive helpers, diff-targeted mutations prioritize touched lines, and allowNewFiles works safely', () => {
  const files = {
    'src/entry.js': "import { mid } from './mid'\nexport function runEntry(x) { return mid(x) }\n",
    'src/mid.js': "import { leaf } from './leaf'\nexport function mid(x) { return leaf(x) }\n",
    'src/leaf.js': 'export function leaf(x) { return x > 0 ? x : 0 }\n',
    'src/unrelated.js': 'export function noop() { return 123 }\n'
  }
  const tests = { 'tests/entry.test.js': "import { runEntry } from '../src/entry.js'\nassert.equal(runEntry(1), 1)\n" }
  const ctx = selectContext(files, tests, 'Fix runEntry', '', null, { ast: true })
  assert.equal(ctx.paths[0], 'src/entry.js')
  assert.ok(ctx.paths.indexOf('src/mid.js') < ctx.paths.indexOf('src/unrelated.js'))
  assert.ok(ctx.paths.indexOf('src/leaf.js') < ctx.paths.indexOf('src/unrelated.js'))
  assert.match(formatTestsPlain(tests), /^--- tests\/entry\.test\.js ---/)

  // Diff-targeted expanded mutations prioritize newly changed lines
  const before = { 'src/calc.js': 'export function calc(a, b) {\n  const x = a + b\n  return x\n}\n' }
  const after = {
    'src/calc.js':
      'export function calc(a, b) {\n  const x = a + b\n  if (!Number.isFinite(x)) return 0\n  return x > 10 ? 10 : x\n}\n'
  }
  const diffLines = changedLineNumbers(before, after)
  assert.ok(diffLines.get('src/calc.js').has(3))
  assert.ok(diffLines.get('src/calc.js').has(4))
  const muts = mutationsFor(after, 3, { stratified: true, changedLines: diffLines, expanded: true })
  assert.equal(muts.length, 3)
  assert.ok(muts.every((m) => m.inDiff === true))

  // allowNewFiles creates a non-test module and rejects test files
  const next = applyEdits(
    before,
    [{ path: 'src/helper.js', start: 1, end: 1, create: true, text: 'export const ok = true' }],
    { 'src/calc.js': [1, 4] },
    { allowNewFiles: true }
  )
  assert.equal(next['src/helper.js'], 'export const ok = true\n')
  const patch = unifiedPatch(before, next, { allowNewFiles: true })
  assert.match(patch, /new file mode/)
  assert.throws(
    () =>
      applyEdits(
        before,
        [{ path: 'tests/hack.test.js', start: 1, end: 1, create: true, text: 'export const x = 1' }],
        { 'src/calc.js': [1, 4] },
        { allowNewFiles: true }
      ),
    /existing visible source path/
  )
})

test('providers adapt OpenAI reasoning models, enable Anthropic prompt caching, route cross-provider models, and enforce maxCostUsd', async (t) => {
  assert.equal(isOpenAiReasoningModel('o4-mini'), true)
  assert.equal(isOpenAiReasoningModel('gpt-5-mini'), true)
  assert.equal(isOpenAiReasoningModel('gpt-4o-mini'), false)
  assert.ok(estimateCostUsd('gemini-3.5-flash-lite', { inputTokens: 100000, cachedInputTokens: 50000, outputTokens: 10000 }) > 0)

  const received = []
  const server = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    received.push({ url: req.url, body: JSON.parse(raw) })
    if (req.url.endsWith('/chat/completions')) {
      res.end(
        JSON.stringify({
          choices: [{ message: { content: 'APPROVE: ok' } }],
          usage: { prompt_tokens: 200, completion_tokens: 20, total_tokens: 220, prompt_tokens_details: { cached_tokens: 150 } }
        })
      )
      return
    }
    if (req.url.endsWith('/messages')) {
      res.end(
        JSON.stringify({
          content: [{ type: 'text', text: 'CONFIRMED: ok' }],
          usage: { input_tokens: 50, cache_read_input_tokens: 120, cache_creation_input_tokens: 0, output_tokens: 30 }
        })
      )
      return
    }
    res.statusCode = 404
    res.end('not found')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  // OpenAI reasoning model omits temperature & uses max_completion_tokens
  const o4Res = await callModel({
    provider: 'openai',
    model: 'o4-mini',
    apiKey: 'test',
    baseUrl,
    systemInstruction: 'sys',
    messages: [{ role: 'user', text: 'hi' }],
    maxOutputTokens: 300,
    temperature: 0.2
  })
  assert.equal(received[0].body.max_completion_tokens, 300)
  assert.equal(received[0].body.max_tokens, undefined)
  assert.equal(received[0].body.temperature, undefined)
  assert.equal(o4Res.cachedInputTokens, 150)

  // Anthropic prompt caching sends ephemeral cache_control on system + cachedPrefix block
  const antRes = await callModel({
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    apiKey: 'test',
    baseUrl,
    systemInstruction: 'sys-rule',
    messages: [{ role: 'user', text: 'STATIC\nDYNAMIC', cachedPrefix: 'STATIC', dynamicSuffix: 'DYNAMIC' }],
    cachePrefix: true
  })
  assert.deepEqual(received[1].body.system, [{ type: 'text', text: 'sys-rule', cache_control: { type: 'ephemeral' } }])
  assert.deepEqual(received[1].body.messages[0].content, [
    { type: 'text', text: 'STATIC', cache_control: { type: 'ephemeral' } },
    { type: 'text', text: 'DYNAMIC' }
  ])
  assert.equal(antRes.cachedInputTokens, 120)
  assert.equal(antRes.inputTokens, 170)

  // Cross-provider routing + maxCostUsd enforcement
  const routed = []
  const meter = createMeter({
    provider: 'ollama',
    model: 'local:7b',
    escalationModel: 'anthropic:claude-sonnet-4-5',
    reviewModel: 'openai:gpt-4o-mini',
    maxTokenBudget: 50000,
    maxCostUsd: 0.0005,
    call: async (req) => {
      routed.push({ provider: req.provider, model: req.model })
      return { text: 'ok', toolCalls: [], inputTokens: 100, outputTokens: 20, totalTokens: 120 }
    }
  })
  await meter.ask('coder', 's', 'p')
  await meter.ask('review', 's', 'p')
  await assert.rejects(() => meter.ask('validate', 's', 'p', { escalate: true }), BudgetStop)
  assert.deepEqual(routed, [
    { provider: 'ollama', model: 'local:7b' },
    { provider: 'openai', model: 'gpt-4o-mini' }
  ])
})

test('CLI v6 supports --spec-file, --apply, --branch, --state, and audit --probe-file + SARIF/Markdown output', async (t) => {
  const repo = makeClampFixture(t)
  initGitRepo(repo)
  const specFile = path.join(temp(t), 'spec.txt')
  fs.writeFileSync(specFile, 'Clamp x into [lo, hi]. Throw RangeError when lo > hi.\n')
  const probeFile = path.join(temp(t), 'reg.mjs')
  const stateFile = path.join(temp(t), 'state.json')

  const answers = [
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 4, text: clampGood }] } }]),
    reply('', [{ name: 'run_property_probe', args: clampSixCases }])
  ]
  const server = http.createServer(async (req, res) => {
    for await (const chunk of req) void chunk
    const a = answers.shift()
    if (!a) {
      res.statusCode = 400
      res.end(JSON.stringify({ error: 'unexpected extra call' }))
      return
    }
    const tool_calls = a.toolCalls.map((tc) => ({ function: { name: tc.name, arguments: tc.args } }))
    res.end(JSON.stringify({ message: { content: a.text, tool_calls }, prompt_eval_count: 100, eval_count: 30 }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections?.()
    server.close()
  })

  const runOut = await runFile(process.execPath, [
    'src/cli.js',
    'run',
    '--repo',
    repo,
    '--variant',
    'v6',
    '--spec-file',
    specFile,
    '--apply',
    '--branch',
    'fix/clamp-v6',
    '--save-probe',
    probeFile,
    '--state',
    stateFile,
    '--provider',
    'ollama',
    '--model',
    'demo',
    '--base-url',
    'http://127.0.0.1:' + server.address().port,
    '--json'
  ])
  const parsed = JSON.parse(runOut.stdout)
  assert.equal(parsed.variant, 'v6')
  assert.equal(parsed.accepted, true)
  assert.equal(parsed.applied, true)
  assert.equal(parsed.appliedBranch, 'fix/clamp-v6')
  assert.equal(git(repo, 'branch', '--show-current').trim(), 'fix/clamp-v6')
  assert.equal(runRepoTests(repo).passed, true)
  assert.ok(fs.existsSync(probeFile))
  assert.ok(fs.existsSync(stateFile))
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).accepted, true)

  // Audit the applied change using the saved 0-token --probe-file in SARIF and Markdown formats
  const auditClean = await auditGitDiff({ repoDir: repo, probeFiles: [probeFile] })
  assert.equal(auditClean.passed, true)
  assert.equal(auditClean.probe.totalTokens, 0)
  const sarifClean = JSON.parse(formatAuditSarif(auditClean))
  assert.equal(sarifClean.version, '2.1.0')
  assert.equal(sarifClean.runs[0].results.length, 0)
  assert.match(formatAuditMarkdown(auditClean), /HonestPatch Audit: PASS/)

  // Break the lo > hi check (public tests still pass!) and verify 0-token --probe-file blocks it in SARIF
  fs.writeFileSync(
    path.join(repo, 'src/index.js'),
    'export function clamp(x, lo, hi) {\n  if (x < lo) return lo\n  if (x > hi) return hi\n  return x\n}\n'
  )
  const sarifCli = await runFile(process.execPath, [
    'src/cli.js',
    'audit',
    '--repo',
    repo,
    '--probe-file',
    probeFile,
    '--format',
    'sarif'
  ]).catch((e) => e)
  assert.equal(sarifCli.code, 2)
  const sarifFail = JSON.parse(sarifCli.stdout)
  assert.equal(sarifFail.runs[0].results[0].ruleId, 'HP003')
})
