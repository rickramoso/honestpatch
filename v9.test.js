import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {
  compactFailureV9,
  compactPublicExamples,
  detectProbeHints,
  extractPlainCode,
  fixtureFactsV9,
  parsePlainProbeCases,
  parseVerdictsV9
} from './src/compact.js'
import { buildStructuredProbe, checkProbe, extractExports } from './src/probes.js'
import { callModel } from './src/providers.js'
import { runCodingAgentTask } from './src/agent.js'

const file = 'src/index.js'
const src = 'export function twice(x) { return x < 0 ? -(-x * 2) : x * 2 }\n'
const broken = 'export function twice(x) { return x }\n'
const publicTest = `import test from 'node:test'
import assert from 'node:assert/strict'
import { twice } from '../src/index.js'
test('double', () => assert.equal(twice(2), 4))
`

function fixture(t, body = src, pTest = publicTest) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-v9-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'tests'))
  fs.mkdirSync(path.join(root, 'src'))
  fs.writeFileSync(
    path.join(root, 'package.json'),
    '{"type":"module","scripts":{"test":"node --test tests/public.test.js"}}'
  )
  fs.writeFileSync(path.join(root, file), body)
  fs.writeFileSync(path.join(root, 'tests/public.test.js'), pTest)
  return root
}

test('v9 fixtureFactsV9 decodes Date.UTC, keeps priority facts ahead of multiline/escaped previews, and stays JSON-safe', () => {
  const snippet = [
    "const now = 1706745600000;",
    "nextRun('0 0 31 1 *', new Date(Date.UTC(2024, 1, 1)), new Date(Date.UTC(2024, 0, -1)));",
    "nextRun(new Date(Date.UTC(99999999, 0, 1)));",
    "resolve('/srv/app', '../srv/app-secret/x');",
    "parseCsv('a,b\\n\\n,c');",
    "parseIni('key = \"line1\\\\nline2\\\\\"quote\\\\\\\\\" # comment');",
    "parseTpl(`first\\nsecond\\nthird`);"
  ].join('\n')
  const facts = fixtureFactsV9(snippet)
  assert.match(facts, /Date\.UTC\(2024,1,1\)=2024-02-01T00:00:00\.000Z \(UTC month=1=Feb, dow=4=Thu\)/)
  assert.match(facts, /Date\.UTC\(2024,0,-1\)=2023-12-30T00:00:00\.000Z/)
  assert.match(facts, /POSIX resolve\("\/srv\/app","\.\.\/srv\/app-secret\/x"\)=.*\(outside base\)/)
  assert.match(facts, /Lines\(3\): idx0\(L1\)="a,b", idx1\(L2\)="", idx2\(L3\)=",c"/)
  assert.match(facts, /Decoded arg\(len=/)
  assert.ok(!facts.includes('Invalid Date'))
  // Priority facts appear before literal previews and are never truncated away.
  assert.ok(facts.indexOf('Date.UTC(') < facts.indexOf('Lines(3):'))
  // No raw injected newlines inside literal previews.
  for (const ln of facts.split('\n')) {
    if (ln.startsWith('Decoded arg')) assert.ok(!ln.includes('\r'))
  }
})

test('v9 parseVerdictsV9 handles derivation-first format with internal pipes and fails closed on ambiguity', () => {
  const two = [{ name: 'c1' }, { name: 'c2' }]
  const ok = parseVerdictsV9(
    [
      '- **CASE 1:** expected=regex a|b matches | actual=true | verdict=UNSUPPORTED | reason=test expected false for a|b',
      '2) CASE 2: expected=0 (10-5-5) | actual=0 | verdict=UNSUPPORTED | reason=forgot second deduction'
    ].join('\n'),
    two
  )
  assert.equal(ok.length, 2)
  assert.equal(ok[0].confirmed, false)
  assert.match(ok[0].reason, /a\|b/)
  assert.equal(ok[1].confirmed, false)

  // Rejects duplicate, missing, or malformed CASE lines.
  assert.equal(parseVerdictsV9('CASE 1: expected=1 | actual=2 | verdict=CONFIRMED | reason=x', two), null)
  assert.equal(
    parseVerdictsV9(
      'CASE 1: expected=1 | actual=2 | verdict=CONFIRMED | reason=x\nCASE 1: expected=1 | actual=2 | verdict=UNSUPPORTED | reason=y',
      [{ name: 'c1' }]
    ),
    null
  )
  assert.equal(parseVerdictsV9('CASE 1: UNSUPPORTED:', [{ name: 'c1' }]), null)
})

test('v9 buildStructuredProbe qualityFilter drops invalid cases without false positives on stateful/bind/rejects', () => {
  const defaultImports = "import assert from 'node:assert/strict'\nimport { fn, asyncFn, lim } from './src/index.js'"
  const built = buildStructuredProbe(
    {
      cases: [
        { name: 'const_ternary', body: 'assert.equal(fn(1), Date.UTC(2024,0,1) + 0 === 0 ? 1 : 0)' },
        { name: 'bad_throws_val', body: 'assert.throws(fn(-1))' },
        { name: 'bad_throws_lit', body: 'assert.throws("oops")' },
        { name: 'contradictory_pure', body: 'const x = fn(1); assert.equal(x, 2); assert.notEqual(x, 2)' },
        // Valid cases that MUST survive:
        { name: 'valid_fn_ref', body: 'assert.throws(fn)' },
        { name: 'valid_bind', body: 'assert.throws(fn.bind(null, -1))' },
        { name: 'valid_rejects', body: 'await assert.rejects(asyncFn(-1))' },
        { name: 'valid_stateful', body: 'assert.equal(lim.allow("k", 0).allowed, true); assert.notEqual(lim.allow("k", 0).allowed, true)' }
      ]
    },
    { allowAsync: true, defaultImports, minCases: 3, filterSyntax: true, qualityFilter: true }
  )
  assert.equal(built.count, 4)
  assert.equal(built.droppedSyntax, 4)
  assert.match(built.code, /valid_fn_ref/)
  assert.match(built.code, /valid_bind/)
  assert.match(built.code, /valid_rejects/)
  assert.match(built.code, /valid_stateful/)
})

test('v9 extractPlainCode strips echoed path headers, supports TypeScript, and parsePlainProbeCases recombines multiline --- strings', () => {
  const tsCode = 'export function add(a: number, b: number): number {\n  return a + b\n}'
  assert.equal(extractPlainCode('Here is the fix:\n' + tsCode, 'src/math.ts'), tsCode)
  assert.equal(extractPlainCode('src/index.js\nexport function f(x) { return x + 1 }', 'src/index.js'), 'export function f(x) { return x + 1 }')
  assert.equal(extractPlainCode('File: src/index.js\nexport function f(x) { return x + 1 }', 'src/index.js'), 'export function f(x) { return x + 1 }')

  const rawProbes = [
    'const doc = `header\n---\nbody`\nassert.equal(parse(doc).body, "body")',
    '---',
    'assert.equal(parse("x"), "x")'
  ].join('\n')
  const parsed = parsePlainProbeCases(rawProbes, { recombine: true })
  assert.equal(parsed.cases.length, 2)
  assert.ok(parsed.cases[0].body.includes('header\n---\nbody'))
})

test('v9 compactFailureV9 deduplicates visual diff when actual/expected exist and preserves probe diffs otherwise', () => {
  const nodeOut = [
    'TAP version 13',
    '✔ passing test (0.4ms)',
    '✖ fails csv (1.2ms)',
    '  AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:',
    '  + actual - expected',
    '    [',
    "  +   'bad'",
    "  -   'good'",
    '    ]',
    "    actual: [ 'bad' ],",
    "    expected: [ 'good' ],",
    "    code: 'ERR_ASSERTION',",
    '    at TestContext.<anonymous> (file:///work/tests/public.test.js:4:10)',
    '  }'
  ].join('\n')
  const cleanNode = compactFailureV9(nodeOut, { 'tests/public.test.js': 'a\nb\nc\nassert.deepEqual(x, y)' })
  assert.match(cleanNode, /At tests\/public\.test\.js:4:/)
  assert.match(cleanNode, /actual: \[ 'bad' \]/)
  assert.ok(!cleanNode.includes('+ actual - expected'))
  assert.ok(!cleanNode.includes("code: 'ERR_ASSERTION'"))

  const probeOut = "AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n+ actual - expected\n+ 'a'\n- 'b'"
  const cleanProbe = compactFailureV9(probeOut)
  assert.match(cleanProbe, /\+ 'a'/)
  assert.match(cleanProbe, /- 'b'/)
})

test('v9 preserves passing cases across regeneration WITHOUT marking them previouslyConfirmed', async (t) => {
  const root = fixture(t, 'export function twice(x) { return x * 2 }\n')
  let probeAttempt = 0
  let validateCalls = 0
  const ask = async (role) => {
    if (role === 'probe') {
      probeAttempt++
      if (probeAttempt === 1) {
        return {
          text: [
            'assert.equal(twice(3), 6)',
            'assert.equal(twice(4), 8)',
            'assert.equal(twice(5), 99)',
            'assert.equal(twice(6), 99)'
          ].join('\n---\n'),
          totalTokens: 50
        }
      }
      // Second attempt only needs 1+ new cases because 2 passing cases were preserved.
      return {
        text: ['assert.equal(twice(-2), -4)', 'assert.equal(twice(0), 0)'].join('\n---\n'),
        totalTokens: 40
      }
    }
    validateCalls++
    return {
      text: [
        'CASE 1: expected=10 | actual=10 | verdict=UNSUPPORTED | reason=wrong expected 99',
        'CASE 2: expected=12 | actual=12 | verdict=UNSUPPORTED | reason=wrong expected 99'
      ].join('\n'),
      totalTokens: 50
    }
  }
  const r = await checkProbe({
    mode: 'v9',
    root,
    files: { [file]: 'export function twice(x) { return x * 2 }\n' },
    tests: { 'tests/public.test.js': publicTest },
    spec: 'Double a number.',
    meter: { ask }
  })
  assert.equal(r.passed, true)
  assert.equal(r.cases.length, 4)
  assert.equal(probeAttempt, 2)
  assert.equal(validateCalls, 1)
  assert.ok(!r.confirmedNames || r.confirmedNames.size === 0)
})

test('v9 enforces strict fast-path threshold (<80% killed or split risk routes to review) and omits 1| prefixes in review', async (t) => {
  const root = fixture(t, broken)
  const calls = []
  // Code has 2 surviving boundary mutations (< 80% killed) so fast-path MUST route to review.
  const candidateWithUncoveredBoundary =
    'export function twice(x) {\n  if (x < -1000 && x > -2000) return x * 2\n  return x * 2\n}\n'
  const validProbes = [
    'assert.equal(twice(1), 2)',
    'assert.equal(twice(3), 6)',
    'assert.equal(twice(5), 10)',
    'assert.equal(twice(10), 20)'
  ].join('\n---\n')
  const answers = [
    { text: candidateWithUncoveredBoundary, totalTokens: 80 },
    { text: validProbes, totalTokens: 60 },
    // Fast-path MUST NOT fire because kill rate < 80%! So review MUST run.
    { text: 'APPROVE: implementation doubles all inputs correctly.', totalTokens: 30 }
  ]
  const r = await runCodingAgentTask({
    taskDir: root,
    taskSummary: 'Double any number.',
    mutations: 6,
    call: async (req) => {
      calls.push(req)
      return answers.shift()
    }
  })
  assert.equal(r.variant, 'v9')
  assert.equal(r.accepted, true)
  assert.equal(r.review.calls, 1)
  assert.equal(r.review.fastPath, undefined)
  assert.equal(calls[0].thinkingMode, 'minimal')
  assert.equal(calls[1].thinkingMode, 'minimal')
  assert.equal(calls[2].thinkingMode, 'minimal')
  // Review candidate view in v9 omits 1| line prefixes.
  assert.ok(!calls[2].messages[0].text.includes('1|export function'))
})

test('v9 retries coder once on MAX_TOKENS truncation without tripping consecutiveInvalidEdits and retries truncated validate', async (t) => {
  const root = fixture(t, broken)
  const roles = []
  const answers = [
    // Turn 1 truncated mid-function
    { text: 'export function twice(x) { return x *', truncated: true, finishReason: 'MAX_TOKENS', totalTokens: 120 },
    // Retry succeeds with valid source (all diff mutations killed by public + probe, including -0 at x=0)
    { text: 'export function twice(x) { const sign = x < 0 ? -1 : 1; return sign * (Math.abs(x) + Math.abs(x)) }\n', totalTokens: 80 },
    // Probe has 1 failing bogus case + 3 passing (pruning leaves 3 passing cases with 100% mutation kill -> fast-path)
    {
      text: [
        'assert.equal(twice(0), 0)',
        'assert.equal(twice(3), 6)',
        'assert.equal(twice(-4), -8)',
        'assert.equal(twice(5), 11)'
      ].join('\n---\n'),
      totalTokens: 70
    },
    // Validate 1 truncated empty output -> automatic retry!
    { text: '', truncated: true, finishReason: 'MAX_TOKENS', totalTokens: 90 },
    // Validate retry returns clean derivation-first verdict -> prunes bad case -> 3 cases + 100% kill -> fast-path!
    { text: 'CASE 1: expected=10 | actual=10 | verdict=UNSUPPORTED | reason=2*5=10 not 11', totalTokens: 70 }
  ]
  const r = await runCodingAgentTask({
    taskDir: root,
    taskSummary: 'Double any number.',
    mutations: 6,
    call: async (req) => {
      roles.push({ thinkingMode: req.thinkingMode, max: req.maxOutputTokens })
      return answers.shift()
    }
  })
  assert.equal(r.accepted, true)
  assert.equal(r.review.fastPath, true)
  assert.equal(r.review.calls, 0)
  assert.ok(r.timeline.some((e) => e.kind === 'truncated_retry'))
  // First validate uses bounded thinking; truncation retry falls back to minimal so thought loops never repeat!
  assert.equal(roles[1].thinkingMode, 'minimal')
  assert.equal(roles[3].thinkingMode, 'bounded')
  assert.equal(roles[4].thinkingMode, 'minimal')
})

test('v9 providers normalize thinkingMode safely for Gemini 3.x, Gemma 4, and Gemini 2.5 plus truncated flag', async () => {
  const seen = []
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    seen.push({ url: req.url, body: JSON.parse(body || '{}') })
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'partial' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 }
      })
    )
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  try {
    const r1 = await callModel({
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite-preview',
      apiKey: 'k',
      baseUrl,
      messages: [{ role: 'user', text: 'hi' }],
      thinkingMode: 'minimal',
      throttleMs: 0
    })
    assert.equal(r1.truncated, true)
    assert.equal(r1.finishReason, 'MAX_TOKENS')
    assert.deepEqual(seen[0].body.generationConfig.thinkingConfig, { thinkingLevel: 'MINIMAL' })

    await callModel({
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite-preview',
      apiKey: 'k',
      baseUrl,
      messages: [{ role: 'user', text: 'hi' }],
      thinkingMode: 'low',
      throttleMs: 0
    })
    assert.deepEqual(seen[1].body.generationConfig.thinkingConfig, { thinkingLevel: 'LOW' })

    await callModel({
      provider: 'gemini',
      model: 'gemma-4-26b-a4b-it',
      apiKey: 'k',
      baseUrl,
      messages: [{ role: 'user', text: 'hi' }],
      thinkingMode: 'low',
      throttleMs: 0
    })
    // Gemma 4 always keeps MINIMAL thinking to prevent unbounded thought truncations.
    assert.deepEqual(seen[2].body.generationConfig.thinkingConfig, { thinkingLevel: 'MINIMAL' })

    await callModel({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      apiKey: 'k',
      baseUrl,
      messages: [{ role: 'user', text: 'hi' }],
      thinkingMode: 'minimal',
      throttleMs: 0
    })
    assert.equal(seen[3].body.generationConfig.thinkingConfig, undefined)

    await callModel({
      provider: 'gemini',
      model: 'gemini-3.7-flash',
      apiKey: 'k',
      baseUrl,
      messages: [{ role: 'user', text: 'hi' }],
      thinkingMode: 'minimal',
      throttleMs: 0
    })
    assert.deepEqual(seen[4].body.generationConfig.thinkingConfig, { thinkingLevel: 'LOW' })

    await callModel({
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      apiKey: 'k',
      baseUrl,
      messages: [{ role: 'user', text: 'hi' }],
      thinkingMode: 'bounded',
      throttleMs: 0
    })
    assert.deepEqual(seen[5].body.generationConfig.thinkingConfig, { thinkingBudget: 384 })
  } finally {
    server.close()
  }
})

test('v9 compact exports, black-box probe hints, and compactPublicExamples preserve semantics while shrinking inputs', () => {
  const sigs = extractExports(
    { 'src/index.js': 'export async function fetchItem(id) { return { get(k) { return k } } }\n' },
    { compact: true }
  )
  assert.equal(sigs, 'API ./src/index.js: async fetchItem(id) -> { get(k) }')
  const hints = detectProbeHints('Rate limiter with per-key window', {}, sigs)
  assert.equal(hints.stateful, true)
  assert.equal(hints.comparator, false)
  const ex = compactPublicExamples(
    {
      'tests/public.test.js':
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { twice } from '../src/index.js'\n\n\ntest('a', () => assert.equal(twice(1), 2))\n"
    },
    { dropLocalImports: true }
  )
  assert.equal(ex, "test('a', () => assert.equal(twice(1), 2))")
})

test('v9 unwraps accidental test()/it() wrappers at 0 tokens and excludes __hp_ probe errors from fromSource', async (t) => {
  const { executeProbe } = await import('./src/probes.js')
  const defaultImports = "import assert from 'node:assert/strict'\nimport { twice } from './src/index.js'"
  const built = buildStructuredProbe(
    {
      cases: [
        { name: 'w1', body: "test('case one', () => {\n  assert.equal(twice(2), 4)\n})" },
        { name: 'w2', body: "it('case two', () => assert.equal(twice(3), 6))" },
        { name: 'w3', body: 'assert.equal(twice(4), 8)' }
      ]
    },
    { defaultImports, minCases: 3, filterSyntax: true, qualityFilter: true }
  )
  assert.equal(built.count, 3)
  assert.ok(!built.code.includes("test('case one'"))
  assert.ok(!built.code.includes("it('case two'"))

  const root = fixture(t, 'export function twice(x) { return x * 2 }\n')
  const brokenProbe = `${defaultImports}\ncheck("bad_ref", () => { unknownHelper(twice(2)); assert.equal(twice(2), 4) })\n`
  const res = executeProbe(root, brokenProbe, [file])
  assert.equal(res.cases.length, 1)
  assert.equal(res.cases[0].validCase, false)
  assert.equal(res.valid, false)
})

test('v9 normalizes strictEqual on array/object literals, parses TRACE+CASE verdicts, extracts final review VERDICT, and flags quoted newlines', async () => {
  const { normalizeStructuralAssertions } = await import('./src/probes.js')
  const { parseReviewVerdictV9 } = await import('./src/review.js')
  const raw = [
    "assert.strictEqual(sort(['b','a']), ['a','b'])",
    "assert.equal(parse('k=v'), { k: 'v' })",
    'assert.strictEqual(count(), 3)'
  ].join('\n')
  const norm = normalizeStructuralAssertions(raw)
  assert.match(norm, /assert\.deepStrictEqual\(sort\(\['b','a'\]\), \['a','b'\]\)/)
  assert.match(norm, /assert\.deepStrictEqual\(parse\('k=v'\), \{ k: 'v' \}\)/)
  assert.match(norm, /assert\.strictEqual\(count\(\), 3\)/)

  const traceReply = [
    'TRACE 1: start 10, call1 -5 -> 5, call2 elapsed=0 -1 -> 4; test expected 5.',
    'CASE 1: contract=4 | actual=4 | verdict=UNSUPPORTED | reason=test forgot second deduction'
  ].join('\n')
  const parsed = parseVerdictsV9(traceReply, [{ name: 'c1' }])
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].confirmed, false)

  const revText = "REJECT: wait, tracing line 12 shows it actually stops at closing quote.\nVERDICT: APPROVE: handles quoted comments cleanly."
  assert.deepEqual(parseReviewVerdictV9(revText), {
    decision: 'APPROVE',
    line: 'APPROVE: handles quoted comments cleanly.'
  })

  const quotedFacts = fixtureFactsV9('parseCsv(\'"\\n","\\r"\')')
  assert.match(quotedFacts, /contains quoted newline/)
  assert.ok(!quotedFacts.includes('Lines(2)'))
})

test('v9 tolerates bare CASE N: headers before TRACE and flags unbounded 2-element .split() destructuring for review', async () => {
  const { hasUnboundedSplitDestructure } = await import('./src/patch.js')
  const withHeader = [
    'CASE 1:',
    'TRACE 1: input has one line with literal \\n, not two lines.',
    'CASE 1: expected={ key: "value\\\\nnext = val" } | actual={ key: "value\\\\nnext = val" } | verdict=UNSUPPORTED | reason=double escaped newline'
  ].join('\n')
  const parsed = parseVerdictsV9(withHeader, [{ name: 'c1' }])
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].confirmed, false)

  assert.equal(
    hasUnboundedSplitDestructure({ 'src/index.js': "export function f(s) { const [a, b] = s.split('-'); return [a, b] }" }),
    true
  )
  assert.equal(
    hasUnboundedSplitDestructure({ 'src/index.js': "export function f(s) { const [a, ...rest] = s.split('-'); return [a, rest.join('-')] }" }),
    false
  )
  assert.equal(
    hasUnboundedSplitDestructure({ 'src/index.js': "export function f(s) { const [a, b] = s.split('\\n'); return [a, b] }" }),
    false
  )

  // Comma/semicolon/omitted verdict= variants parse cleanly while conflicting single verdicts fail closed.
  const commaVerdict = parseVerdictsV9(
    'CASE 1: expected=1, actual=0, verdict=CONFIRMED, reason=drops hyphenated prerelease',
    [{ name: 'c1' }]
  )
  assert.equal(commaVerdict[0].confirmed, true)
  const singleFinal = parseVerdictsV9(
    'TRACE 1: 1.0.0-alpha-beta > 1.0.0-alpha.\nVERDICT: CONFIRMED: candidate returned 0.',
    [{ name: 'c1' }]
  )
  assert.equal(singleFinal[0].confirmed, true)
  assert.equal(
    parseVerdictsV9('CONFIRMED: bug\nUNSUPPORTED: not bug', [{ name: 'c1' }]),
    null
  )
})

test('v9 halts after 3 consecutive failed turns when public tests never pass', async (t) => {
  const root = fixture(t, broken)
  let calls = 0
  const attempts = [
    'export function twice(x) { return x + 1 }\n',
    'export function twice(x) { return x + 3 }\n',
    'export function twice(x) { return x + 5 }\n',
    'export function twice(x) { return x * 2 }\n'
  ]
  const r = await runCodingAgentTask({
    taskDir: root,
    taskSummary: 'Double any number.',
    mutations: 0,
    call: async () => ({ text: attempts[calls++], totalTokens: 60 })
  })
  assert.equal(r.accepted, false)
  assert.equal(r.stop, 'repeated_failure')
  assert.equal(calls, 3)
})

test('v9 strips accidental exports. prefix and requires exact grounded regexes in assert.throws', async () => {
  const { stripUngroundedThrowRegexes } = await import('./src/probes.js')
  const defaultImports = "import assert from 'node:assert/strict'\nimport { fn } from './src/index.js'"
  const built = buildStructuredProbe(
    {
      cases: [
        { name: 'a', body: 'assert.equal(exports.fn(1), 2)' },
        { name: 'b', body: 'assert.equal(fn(2), 4)' },
        { name: 'c', body: 'assert.equal(fn(3), 6)' }
      ]
    },
    { defaultImports, minCases: 3, filterSyntax: true, qualityFilter: true }
  )
  assert.equal(built.count, 3)
  assert.ok(!built.code.includes('exports.fn'))

  const code = "assert.throws(() => fn('../x'), /unsafe/i); assert.throws(() => fn('../y'), /unsafe|traversal/i)"
  const pubTest = { 'tests/public.test.js': "assert.throws(() => fn('..'), /unsafe|traversal/i)" }
  const cleaned = stripUngroundedThrowRegexes(code, 'Reject unsafe paths.', pubTest, {
    stripErrorSubclasses: true,
    exactRegexOnly: true
  })
  assert.equal(cleaned, "assert.throws(() => fn('../x')); assert.throws(() => fn('../y'), /unsafe|traversal/i)")
})

test('v9 fixtureFactsV9 decodes percent-encoded POSIX paths and parseVerdictsV9 supports multiline blocks', () => {
  const facts = fixtureFactsV9("resolveSafePath('/srv/app', 'docs/%2e%2e/etc/passwd')")
  assert.match(facts, /decoded="docs\/\.\.\/etc\/passwd" -> "\/srv\/app\/etc\/passwd" \(inside base, contains encoded '\.\.'\)/)

  const multi = [
    'CASE 1:',
    'TRACE 1: candidate handles quoted values cleanly.',
    'contract=ok',
    'actual=ok',
    'verdict=BAD_TEST',
    'reason=wrong test fixture'
  ].join('\n')
  const parsed = parseVerdictsV9(multi, [{ name: 'c1' }])
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].confirmed, false)
  assert.match(parsed[0].reason, /wrong test fixture/)

  const bugVerdict = parseVerdictsV9(
    'CASE 1: contract=4 | actual=5 | verdict=CANDIDATE_BUG | reason=missed clock skew clamp',
    [{ name: 'c1' }]
  )
  assert.equal(bugVerdict.length, 1)
  assert.equal(bugVerdict[0].confirmed, true)
})

test('v9 routes surviving non-noise && mutations and split hints into review and adjudicates sandbox timeouts cleanly', async (t) => {
  const { collectStaticReviewHints, mutationsFor } = await import('./src/patch.js')
  const splitSrc = "export function parsePair(s) { const [a, b] = s.split('-'); return a + ':' + b }\n"
  const hints = collectStaticReviewHints({ 'src/index.js': splitSrc })
  assert.equal(hints.length, 1)
  assert.match(hints[0], /src\/index\.js:L1.*\.split\("-"\)/)
  // Secondary sort tie-breaker `|| a[1] - b[1]` is classified as noise, while primary `a[0] - b[0]` stays core.
  const sortMuts = mutationsFor(
    { 'src/index.js': 'export const s = (arr) => [...arr].sort((a, b) => a[0] - b[0] || a[1] - b[1])\n' },
    10,
    { smartFilter: true }
  )
  assert.equal(sortMuts.find((m) => m.op === '||')?.noise, true)
  assert.equal(sortMuts.filter((m) => m.op === '-').some((m) => m.noise === true), true)
  assert.equal(sortMuts.filter((m) => m.op === '-').some((m) => m.noise === false), true)

  // Candidate with an infinite loop only on negative input; reviewer raises a challenge that times out in sandbox.
  const root = fixture(t, broken)
  const loopSrc = 'export function twice(x) { if (x < -99) { while (true) {} } return x * 2 }\n'
  const validProbes = [
    'assert.equal(twice(1), 2)',
    'assert.equal(twice(3), 6)',
    'assert.equal(twice(5), 10)',
    'assert.equal(twice(10), 20)'
  ].join('\n---\n')
  const seenPrompts = []
  const answers = [
    { text: loopSrc, totalTokens: 70 },
    { text: validProbes, totalTokens: 60 },
    // Surviving non-noise mutation on `x < -99` forces review with static mutation note.
    { text: 'VERDICT: REJECT: twice(-100) enters an infinite loop.', totalTokens: 40 },
    // review_check generates a challenge calling twice(-100), which times out in sandbox!
    { text: 'assert.equal(twice(-100), -200)', totalTokens: 30 },
    // Adjudicator judges the timeout against the contract (marks UNSUPPORTED as out-of-scope -> APPROVE, NOT INCOMPLETE).
    {
      text: 'TRACE 1: contract only mentions positive numbers, -100 is unspecified.\nCASE 1: expected=unspecified | actual=timeout | verdict=UNSUPPORTED | reason=unspecified input',
      totalTokens: 50
    }
  ]
  const r = await runCodingAgentTask({
    taskDir: root,
    taskSummary: 'Double positive numbers.',
    mutations: 6,
    call: async (req) => {
      seenPrompts.push(req.messages?.[0]?.text || '')
      return answers.shift()
    }
  })
  assert.equal(r.accepted, true)
  assert.equal(r.review.decision, 'APPROVE')
  // Review received the surviving mutation hint!
  assert.match(seenPrompts[2], /Static notes:/)
  assert.match(seenPrompts[2], /Untested mutation survived/)
  // review_check in v9 stays black-box and omits candidate source body!
  assert.ok(!seenPrompts[3].includes('while (true)'))
  // Adjudicator received the sandbox timeout message instead of returning INCOMPLETE!
  assert.match(seenPrompts[4], /Timed out in sandbox/)
})

test('CLI --version and -v print the package version and exit 0', async () => {
  const { execFileSync } = await import('node:child_process')
  for (const flag of ['--version', '-v']) {
    const out = execFileSync(process.execPath, ['src/cli.js', flag], { encoding: 'utf8' }).trim()
    assert.equal(out, 'honestpatch v9.0.0')
  }
})
