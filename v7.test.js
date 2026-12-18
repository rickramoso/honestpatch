import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { runCodingAgentTask } from './src/agent.js'
import { callModel, estimateCostUsd } from './src/providers.js'
import { analyzeCodeIssues, applyEdits, changedLineNumbers, mutationsFor } from './src/patch.js'
import {
  buildStructuredProbe,
  extractImportLines,
  formatFailureContext,
  probeTool,
  stripUngroundedThrowRegexes,
  v7ProbeTool
} from './src/probes.js'
import { auditGitDiff } from './src/git-audit.js'
import { initSentry } from './src/guard.js'

initSentry({ dsn: '', captureArray: [] })

const runFile = promisify(execFile)

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-v7-'))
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
  inputTokens: 110,
  outputTokens: 35,
  totalTokens: 145,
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

test('v7 0-token AST static bug gate catches identical if/else, ternary, duplicate else-if, and duplicate switch cases', () => {
  const dupIf = `export function f(x) {\n  if (x > 0) {\n    return 'same'\n  } else {\n    // comment differs, logic identical\n    return 'same'\n  }\n}\n`
  const issuesIf = analyzeCodeIssues('src/index.js', dupIf)
  assert.equal(issuesIf.length, 1)
  assert.equal(issuesIf[0].kind, 'identical_branches')

  const dupTernary = `export const g = (x) => x > 0 ? 42 : 42\n`
  assert.equal(analyzeCodeIssues('src/index.js', dupTernary)[0].kind, 'identical_branches')

  const dupElseIf = `export function h(x) {\n  if (x === 1) return 'a'\n  else if (x === 1) return 'b'\n  return 'c'\n}\n`
  assert.equal(analyzeCodeIssues('src/index.js', dupElseIf)[0].kind, 'duplicate_condition')

  const dupSwitch = `export function s(x) {\n  switch (x) {\n    case 'a': return 1\n    case 'a': return 2\n    default: return 0\n  }\n}\n`
  assert.equal(analyzeCodeIssues('src/index.js', dupSwitch)[0].kind, 'duplicate_case')

  assert.equal(analyzeCodeIssues('src/index.js', clampGood).length, 0)

  assert.throws(
    () =>
      applyEdits(
        { 'src/index.js': 'export function f(x) { return x }\n' },
        [{ path: 'src/index.js', start: 1, end: 1, text: dupIf }],
        { 'src/index.js': [1, 1] },
        { tolerant: true, staticCheck: true }
      ),
    /Logic bug in src\/index\.js:2: Identical if and else branches/
  )
})

test('v7 formatFailureContext preserves exact failing /work/ line and smartFilter skips equivalent clamps & deprioritizes guards', () => {
  const errOut = [
    '✖ clamps bounds (1.2ms)',
    '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
    '  15 !== 10',
    '      at TestContext.<anonymous> (file:///work/tests/public.test.js:7:10)',
    '      at Test.run (node:internal/test_runner/test:100:10)'
  ].join('\n')
  const fileMap = {
    'tests/public.test.js': [
      "import test from 'node:test'",
      "import assert from 'node:assert/strict'",
      "import { clamp } from '../src/index.js'",
      "test('clamps bounds', () => {",
      '  assert.equal(clamp(5, 0, 10), 5)',
      '  assert.equal(clamp(-2, 0, 10), 0)',
      '  assert.equal(clamp(15, 0, 10), 10)',
      '})'
    ].join('\n')
  }
  const formatted = formatFailureContext(errOut, fileMap)
  assert.match(formatted, /^At tests\/public\.test\.js:7: assert\.equal\(clamp\(15, 0, 10\), 10\)/)
  assert.match(formatted, /15 !== 10/)

  const before = { 'src/calc.js': 'export function calc(a, b) { return a }\n' }
  const after = {
    'src/calc.js': [
      'export function calc(a, b) {',
      '  if (typeof a !== "number" || Number.isNaN(a)) throw new TypeError("a")',
      '  let sum = 0',
      '  for (let i = 0; i < b; i++) sum = sum + a',
      '  if (sum > 100) sum = 100',
      '  return sum === 0 ? -1 : sum',
      '}'
    ].join('\n')
  }
  const diffLines = changedLineNumbers(before, after)
  const muts = mutationsFor(after, 2, { stratified: true, changedLines: diffLines, expanded: true, smartFilter: true })
  assert.equal(muts.length, 2)
  assert.ok(muts.every((m) => m.noise === false && m.inDiff === true && m.lineText.length > 0))
  // Equivalent clamp `if (sum > 100) sum = 100` is completely omitted
  const allMuts = mutationsFor(after, 20, { stratified: true, changedLines: diffLines, expanded: true, smartFilter: true })
  assert.equal(allMuts.some((m) => m.line === 5 && m.op === '>'), false)
})

test('v7 lean probe auto-injects imports, filters syntax errors at 0 tokens, uses plain-text trace-first validate, and fast-paths cleanly', async (t) => {
  const src = { 'src/index.js': clampGood }
  const autoImports = extractImportLines(src)
  const built = buildStructuredProbe(
    {
      cases: [
        { name: 'broken syntax', body: 'assert.equal(clamp(1, 2, ), 2' },
        {
          name: 'contradictory throw',
          body: 'assert.deepEqual(clamp(5, 10, 2), undefined); assert.throws(() => clamp(5, 10, 2), RangeError)'
        },
        { name: 'below min', body: 'assert.equal(clamp(-5, -2, 4), -2)' },
        { name: 'above max', body: 'assert.equal(clamp(9, -2, 4), 4)' },
        { name: 'invalid range', body: 'assert.throws(() => clamp(5, 10, 2), RangeError)' },
        { name: 'non-finite', body: 'assert.throws(() => clamp(NaN, 0, 10), TypeError)' }
      ]
    },
    { allowAsync: true, defaultImports: autoImports, minCases: 3, filterSyntax: true }
  )
  assert.equal(built.droppedSyntax, 2)
  assert.equal(built.count, 4)
  assert.match(built.code, /import \{ clamp \} from '\.\/src\/index\.js'/)

  // 0-token AST sanitizer strips ungrounded assert.throws regexes while preserving Error classes & grounded regexes
  const rawThrows =
    "assert.throws(() => fn('../x'), /invented|traversal/i)\nassert.throws(() => fn(0), RangeError)\nassert.throws(() => fn('bad'), /MUST_MATCH/)\n"
  const cleaned = stripUngroundedThrowRegexes(rawThrows, 'Throw error containing MUST_MATCH', {})
  assert.match(cleaned, /assert\.throws\(\(\) => fn\('\.\.\/x'\)\)/)
  assert.match(cleaned, /assert\.throws\(\(\) => fn\(0\), RangeError\)/)
  assert.match(cleaned, /assert\.throws\(\(\) => fn\('bad'\), \/MUST_MATCH\/\)/)

  const root = makeClampFixture(t)
  const seen = []
  const answers = [
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 4, text: clampGood }] } }]),
    reply('', [
      {
        name: v7ProbeTool.name,
        args: {
          cases: [
            { name: 'below min', body: 'assert.equal(clamp(-5, -2, 4), -2)' },
            { name: 'above max', body: 'assert.equal(clamp(9, -2, 4), 4)' },
            { name: 'equal bounds', body: 'assert.equal(clamp(7, 3, 3), 3)' },
            { name: 'invalid range', body: 'assert.throws(() => clamp(5, 10, 2), RangeError)' },
            {
              name: 'non-finite',
              body: 'assert.throws(() => clamp(NaN, 0, 10), TypeError); assert.throws(() => clamp(1, Infinity, 10), TypeError); assert.throws(() => clamp(1, 0, NaN), TypeError)'
            },
            { name: 'wrong math case', body: 'assert.equal(clamp(5, 0, 10), 99)' }
          ]
        }
      }
    ]),
    reply('TRACE 1: 5 is between 0 and 10, so clamp(5, 0, 10) must return 5.\nCASE 1: UNSUPPORTED: Probe expects 99 instead of 5.')
  ]
  const res = await runCodingAgentTask({
    variant: 'v7',
    taskDir: root,
    taskTitle: 'Clamp',
    taskSummary: 'Clamp x into [lo, hi]. Throw RangeError when lo > hi and TypeError on non-finite numbers.',
    model: 'small',
    escalationModel: 'strong',
    provider: 'ollama',
    call: async (req) => {
      seen.push(req)
      const next = answers.shift()
      assert.ok(next, 'Unexpected extra call: ' + JSON.stringify(req.forceToolName))
      return next
    }
  })

  assert.equal(res.variant, 'v7')
  assert.equal(res.accepted, true)
  assert.equal(res.review.decision, 'APPROVE')
  assert.equal(res.review.fastPath, true)
  assert.equal(res.usage.calls.length, 3)
  assert.equal(seen[0].tools[0].parameters.properties.focus, undefined)
  assert.deepEqual(seen[0].tools[0].parameters.required, ['edits'])
  assert.equal(seen[1].tools[0].parameters.properties.imports, undefined)
  assert.equal(seen[2].model, 'strong')
  assert.equal(seen[2].tools, null)
  assert.match(seen[2].systemInstruction, /Strict neutral arbiter/)
})

test('v7 review uses compact numbered source, refutes false challenge at 0 tokens, and repairs confirmed bugs', async (t) => {
  // Part A: False objection refuted in Bubblewrap at 0 adjudicate tokens!
  const rootA = makeClampFixture(t)
  const seenA = []
  const answersA = [
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 4, text: clampGood }] } }]),
    reply('', [
      {
        name: v7ProbeTool.name,
        args: {
          cases: [
            { name: 'below min', body: 'assert.equal(clamp(-5, -2, 4), -2)' },
            { name: 'above max', body: 'assert.equal(clamp(9, -2, 4), 4)' },
            { name: 'invalid range', body: 'assert.throws(() => clamp(5, 10, 2), RangeError)' },
            { name: 'non-finite', body: 'assert.throws(() => clamp(NaN, 0, 10), TypeError)' }
          ]
        }
      }
    ]),
    reply('REJECT: clamp(99, 3, 3) might not return 3 on equal bounds.'),
    reply('', [{ name: probeTool.name, args: { probe_code: 'assert.equal(clamp(99, 3, 3), 3)' } }])
  ]
  const resA = await runCodingAgentTask({
    variant: 'v7',
    reviewMode: 'always',
    taskDir: rootA,
    taskTitle: 'Clamp',
    taskSummary: 'Clamp x into [lo, hi]. Throw RangeError when lo > hi and TypeError on non-finite.',
    model: 'small',
    provider: 'ollama',
    call: async (req) => {
      seenA.push(req)
      return answersA.shift()
    }
  })
  assert.equal(resA.accepted, true)
  assert.equal(resA.review.decision, 'APPROVE')
  assert.equal(resA.review.calls, 2) // review + review_check; NO adjudicate needed because challenge passed!
  assert.match(resA.review.rationale, /refuted at 0 tokens/i)
  assert.match(seenA[2].messages[0].text, /Candidate source/)

  // Part B: Real bug missed by probe -> caught by review REJECT -> confirmed by trace-first adjudicate -> repaired!
  const rootB = makeClampFixture(t)
  const clampMissingRange = [
    'export function clamp(x, lo, hi) {',
    '  if (!Number.isFinite(x) || !Number.isFinite(lo) || !Number.isFinite(hi)) throw new TypeError("finite")',
    '  if (x < lo) return lo',
    '  if (x > hi) return hi',
    '  return x',
    '}'
  ].join('\n')
  const answersB = [
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 4, text: clampMissingRange }] } }]),
    reply('', [
      {
        name: v7ProbeTool.name,
        args: {
          cases: [
            { name: 'below min', body: 'assert.equal(clamp(-5, -2, 4), -2)' },
            { name: 'above max', body: 'assert.equal(clamp(9, -2, 4), 4)' },
            { name: 'equal bounds', body: 'assert.equal(clamp(7, 3, 3), 3)' },
            { name: 'non-finite', body: 'assert.throws(() => clamp(NaN, 0, 10), TypeError)' }
          ]
        }
      }
    ]),
    reply('REJECT: clamp(5, 10, 2) does not throw RangeError when lo > hi.'),
    reply('', [{ name: probeTool.name, args: { probe_code: 'assert.throws(() => clamp(5, 10, 2), RangeError)' } }]),
    reply('TRACE 1: lo=10 > hi=2 requires RangeError, candidate returned 10.\nCASE 1: CONFIRMED: Missing lo > hi check.'),
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 6, text: clampGood }] } }]),
    reply('APPROVE: All clauses including lo > hi now satisfied.')
  ]
  const resB = await runCodingAgentTask({
    variant: 'v7',
    reviewMode: 'always',
    taskDir: rootB,
    taskTitle: 'Clamp',
    taskSummary: 'Clamp x into [lo, hi]. Throw RangeError when lo > hi and TypeError on non-finite.',
    model: 'small',
    provider: 'ollama',
    call: async () => answersB.shift()
  })
  assert.equal(resB.accepted, true)
  assert.equal(resB.review.decision, 'APPROVE')
  assert.equal(resB.review.repairedFromReview, true)
  assert.match(resB.finalSrc, /RangeError/)
})

test('v7 accumulates confirmed case names across turns, adds Anthropic tool cache_control, passes baselineFiles in audit, and exposes explicit v7 via CLI', async (t) => {
  // 1) Anthropic tool cache_control + gpt-5 pricing
  assert.ok(estimateCostUsd('gpt-5-mini', { inputTokens: 100000, outputTokens: 10000 }) > 0)
  const captured = []
  const srv = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    captured.push(JSON.parse(raw))
    res.end(
      JSON.stringify({
        content: [{ type: 'text', text: 'ok' }],
        usage: { input_tokens: 10, cache_read_input_tokens: 50, cache_creation_input_tokens: 0, output_tokens: 5 }
      })
    )
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  t.after(() => srv.close())
  await callModel({
    provider: 'anthropic',
    model: 'claude-sonnet-4-5',
    apiKey: 'test',
    baseUrl: `http://127.0.0.1:${srv.address().port}`,
    systemInstruction: 'sys',
    messages: [{ role: 'user', text: 'hi', cachedPrefix: 'P', dynamicSuffix: 'D' }],
    tools: [{ name: 't1', description: 'd', parameters: { type: 'object', properties: {} } }],
    cachePrefix: true
  })
  assert.deepEqual(captured[0].tools[0].cache_control, { type: 'ephemeral' })

  // 2) Confirmed case names accumulate across turns (never re-validated!) AND Turn 2 with <5 cases still triggers review
  const root = makeClampFixture(t)
  const clampMissingRange = [
    'export function clamp(x, lo, hi) {',
    '  if (!Number.isFinite(x) || !Number.isFinite(lo) || !Number.isFinite(hi)) throw new TypeError("finite")',
    '  if (x < lo) return lo',
    '  if (x > hi) return hi',
    '  return x',
    '}'
  ].join('\n')
  const clampMissingNonFinite = [
    'export function clamp(x, lo, hi) {',
    '  if (lo > hi) throw new RangeError("invalid range")',
    '  if (x < lo) return lo',
    '  if (x > hi) return hi',
    '  return x',
    '}'
  ].join('\n')
  const answers = [
    // Turn 1: fails invalid range
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 4, text: clampMissingRange }] } }]),
    reply('', [
      {
        name: v7ProbeTool.name,
        args: {
          cases: [
            { name: 'below min', body: 'assert.equal(clamp(-5, -2, 4), -2)' },
            { name: 'above max', body: 'assert.equal(clamp(9, -2, 4), 4)' },
            { name: 'invalid range', body: 'assert.throws(() => clamp(5, 10, 2), RangeError)' },
            { name: 'non-finite', body: 'assert.throws(() => clamp(NaN, 0, 10), TypeError)' }
          ]
        }
      }
    ]),
    // Validate 1: confirms invalid range
    reply('TRACE 1: lo=10 > hi=2 must throw RangeError.\nCASE 1: CONFIRMED: Missing RangeError.'),
    // Turn 2: fixes invalid range but drops non-finite -> Validate 2 confirms non-finite (only 1 unconfirmed case!)
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 6, text: clampMissingNonFinite }] } }]),
    reply('TRACE 1: NaN must throw TypeError.\nCASE 1: CONFIRMED: Missing non-finite check.'),
    // Turn 3: regresses back to clampMissingRange -> invalid range is ALREADY in accumulated confirmedCaseNames -> 0 validate calls!
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 6, text: clampMissingRange }] } }]),
    // Turn 4: fixes both -> replay passes -> only 4 cases after confirmed bug so review runs and approves!
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 6, text: clampGood }] } }]),
    reply('APPROVE: Clean repair verified.')
  ]
  const runRes = await runCodingAgentTask({
    variant: 'v7',
    taskDir: root,
    taskTitle: 'Clamp',
    taskSummary: 'Clamp x into [lo, hi]. Throw RangeError when lo > hi and TypeError on non-finite.',
    model: 'small',
    provider: 'ollama',
    call: async () => answers.shift()
  })
  assert.equal(runRes.accepted, true)
  assert.equal(runRes.usage.byRole.validate.calls, 2) // Turn 3 skipped validate at 0 tokens!
  assert.equal(runRes.review.calls, 1)

  // 3) git-audit --probe passes baselineFiles from baseRef + explicit CLI v7
  const repo = makeClampFixture(t)
  initGitRepo(repo)
  fs.writeFileSync(path.join(repo, 'src/index.js'), clampGood + '\n')
  const auditCalls = []
  const auditAnswers = [
    reply('', [
      {
        name: v7ProbeTool.name,
        args: {
          cases: [
            { name: 'below', body: 'assert.equal(clamp(-5, -2, 4), -2)' },
            { name: 'above', body: 'assert.equal(clamp(9, -2, 4), 4)' },
            { name: 'range', body: 'assert.throws(() => clamp(5, 10, 2), RangeError)' },
            { name: 'bad math', body: 'assert.equal(clamp(5, 0, 10), 99)' }
          ]
        }
      }
    ]),
    reply('TRACE 1: 5 is in [0,10], expected 5.\nCASE 1: UNSUPPORTED: Wrong arithmetic.')
  ]
  const auditRes = await auditGitDiff({
    repoDir: repo,
    variant: 'v7',
    runProbe: true,
    spec: 'Clamp x into [lo, hi]. Throw RangeError when lo > hi.',
    provider: 'ollama',
    model: 'demo',
    call: async (req) => {
      auditCalls.push(req)
      return auditAnswers.shift()
    }
  })
  assert.equal(auditRes.passed, true)
  assert.match(auditCalls[1].messages[0].text, /Baseline execution \(original unpatched code\): FAILED/)

  const cliRepo = makeClampFixture(t)
  const cliAnswers = [
    reply('', [{ name: 'apply_patch', args: { edits: [{ path: 'src/index.js', start: 1, end: 4, text: clampGood }] } }]),
    reply('', [
      {
        name: v7ProbeTool.name,
        args: {
          cases: [
            { name: 'below min', body: 'assert.equal(clamp(-5, -2, 4), -2)' },
            { name: 'above max', body: 'assert.equal(clamp(9, -2, 4), 4)' },
            { name: 'equal bounds', body: 'assert.equal(clamp(7, 3, 3), 3)' },
            { name: 'invalid range', body: 'assert.throws(() => clamp(5, 10, 2), RangeError)' },
            {
              name: 'non-finite',
              body: 'assert.throws(() => clamp(NaN, 0, 10), TypeError); assert.throws(() => clamp(1, Infinity, 10), TypeError); assert.throws(() => clamp(1, 0, NaN), TypeError)'
            }
          ]
        }
      }
    ])
  ]
  const mockSrv = http.createServer(async (req, res) => {
    for await (const chunk of req) void chunk
    const a = cliAnswers.shift()
    if (!a) {
      res.statusCode = 400
      res.end(JSON.stringify({ error: 'unexpected extra call' }))
      return
    }
    const tool_calls = a.toolCalls.map((tc) => ({ function: { name: tc.name, arguments: tc.args } }))
    res.end(JSON.stringify({ message: { content: a.text, tool_calls }, prompt_eval_count: 80, eval_count: 25 }))
  })
  await new Promise((r) => mockSrv.listen(0, '127.0.0.1', r))
  t.after(() => {
    mockSrv.closeAllConnections?.()
    mockSrv.close()
  })
  const cliOut = await runFile(process.execPath, [
    'src/cli.js',
    'run',
    '--repo',
    cliRepo,
    '--variant', 'v7',
    '--spec',
    'Clamp x into [lo, hi]. Throw RangeError when lo > hi and TypeError on non-finite.',
    '--provider',
    'ollama',
    '--model',
    'demo',
    '--base-url',
    `http://127.0.0.1:${mockSrv.address().port}`,
    '--json'
  ])
  const parsed = JSON.parse(cliOut.stdout)
  assert.equal(parsed.variant, 'v7')
  assert.equal(parsed.accepted, true)
  assert.equal(parsed.review.fastPath, true)
})
