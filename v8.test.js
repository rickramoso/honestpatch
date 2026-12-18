import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { checkProbe } from './src/probes.js'
import { runCodingAgentTask } from './src/agent.js'

const file = 'src/index.js'
const src = 'export function twice(x) { return x + x }\n'
const broken = 'export function twice(x) { return x }\n'
const publicTest = `import test from 'node:test'
import assert from 'node:assert/strict'
import { twice } from '../src/index.js'
test('double', () => assert.equal(twice(2), 4))
`
function fixture(t, body = src) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-v8-'))
  t.after(() => fs.rmSync(root, {recursive: true, force: true}))
  fs.mkdirSync(path.join(root,'tests'))
  fs.mkdirSync(path.join(root,'src'))
  fs.writeFileSync(path.join(root,'package.json'), '{"type":"module","scripts":{"test":"node --test tests/public.test.js"}}')
  fs.writeFileSync(path.join(root, file), body)
  fs.writeFileSync(path.join(root, 'tests/public.test.js'), publicTest)
  return root
}

const cases = [0, -3, 5, 3.5, 8].map(x => 'assert.equal(twice('+x+'), '+(2*x)+')')
const probe = (cases) => ({toolCalls:[{name:'run_property_probe',args:{cases}}]})
const legacy = (bodies) => probe(bodies.map((body,i) => ({name:'test'+i,body})))
const query = (root, ask, opts={}) => checkProbe({
  mode:'v8', root, files:{[file]:src}, tests:{'tests/public.test.js':publicTest}, spec:'Double a number.',
  meter:{ask}, ...opts
})

test('v8 refuses to discard a real failure on missing or conflicting verdicts', async t => {
  const root = fixture(t)
  for (const text of ['', 'CASE 1: CONFIRMED: bug\nCASE 1: UNSUPPORTED: wrong', 'CASE 1: UNSUPPORTED:']) {
    const result = await query(root, async role => role === 'probe'
      ? legacy([...cases,'assert.equal(twice(7), 13)']) : {text})
    assert.equal(result.passed,false)
    assert.equal(result.valid,false)
  }
})

test('v8 repeats neither identical assertions nor bare pass checks as coverage', async t => {
  const root = fixture(t)
  const r = await query(root, async () => legacy([cases[0],cases[0],cases[0],cases[0]]))
  assert.equal(r.valid,false)
  const cached = "import assert from 'node:assert/strict'\nimport { twice } from './src/index.js'\ncheck('only',()=>assert.equal(twice(3),6))"
  const clean = await query(root, async () => probe(cases), {existing:cached})
  assert.equal(clean.passed,true)
  assert.equal(clean.cases.length,5)
})

test('v8 reads short complete edits, verifies distinct checks and keeps test files unchanged', async t => {
  const root = fixture(t, broken)
  const calls = []
  let idx = 0
  const replies = [
    { text: src, totalTokens: 90 },
    { text: cases.join('\n---\n'), totalTokens: 65 },
    { text: 'APPROVE: correct.', totalTokens: 35 }
  ]
  const r = await runCodingAgentTask({variant:'v8', taskDir:root, taskSummary:'Double any number.', mutations:0, call:async a=>{
    calls.push(a)
    return replies[idx++]
  }})
  assert.equal(r.accepted,true)
  assert.equal(r.variant,'v8')
  assert.equal(r.usage.total,190)
  assert.equal(r.review.calls,1)
  assert.equal(calls.length,3)
  assert.equal(calls[0].tools, null)
  assert.equal(calls[1].tools, null)
  assert.ok(!calls[1].messages[0].text.includes('return x + x'))
  assert.equal(fs.readFileSync(path.join(root,file),'utf8'),broken)
  assert.equal(fs.readFileSync(path.join(root,'tests/public.test.js'),'utf8'),publicTest)
})

test('v8 supplies objective UTC and path facts without executing submitted expressions', async () => {
  const {fixtureFacts,uniqueCases,publicExamples} = await import('./src/compact.js')
  const facts = fixtureFacts("const now=1700000000000; run('Wed, 15 Nov 2023 08:26:39 GMT', now); resolve('/srv/app','app-secret/config.json')")
  assert.match(facts,/1700036799000-1700000000000=36799000ms/)
  assert.match(facts,/="\/srv\/app\/app-secret\/config.json"/)
  assert.equal(uniqueCases({cases:[cases[0],cases[0]+'; // duplicate', cases[1]]}).cases.length,2)
  const examples = publicExamples({'test.js':publicTest+"\nconst template = `body\nimport test from 'node:test'\nend`"})
  assert.ok(examples.includes("body\nimport test from 'node:test'\nend"))
  assert.ok(examples.includes('assert.equal(twice(2), 4)'))
})

test('v8 confirms a real negative-input bug, repairs it and verifies the exact same cases for free', async t => {
  const root = fixture(t,broken)
  const abs = 'export function twice(x) { return 2*Math.abs(x) }'
  const edits = text=>({toolCalls:[{name:'apply_patch',args:{edits:[{path:file,start:1,end:1,text}]}}]})
  const answers = [edits(abs),probe(cases),{text:'CASE 1: CONFIRMED: doubling -3 gives -6'},edits(src),{text:'APPROVE: signed.'}]
  const r = await runCodingAgentTask({variant:'v8', taskDir:root,taskSummary:'Double any number.',mutations:0,
    call:async()=>({...answers.shift(),totalTokens:100})})
  assert.equal(r.accepted,true)
  assert.equal(r.usage.byRole.validate.calls,1)
  assert.equal(r.usage.byRole.probe.calls,1)
  assert.equal(r.usage.total,500)
  assert.ok(r.timeline.some(e=>e.kind==='replay' && e.passed))
})

test('v8 never lets a short regenerated suite forget a confirmed counterexample', async t => {
  const root = fixture(t)
  const first = await query(root,async role=>role==='probe' ? probe([cases[1], 'assert.equal(twice(2),5)', 'assert.equal(twice(3),9)'])
    : {text:'CASE 1: UNSUPPORTED: wrong\nCASE 2: UNSUPPORTED: wrong'})
    .catch(()=>null)
  assert.equal(first?.passed,false)
  const prior = "import assert from 'node:assert/strict'\nimport { twice } from './src/index.js'\ncheck('old',()=>assert.equal(twice(-1),-2))"
  const r = await query(root, async () => probe(cases), {existing:prior,previouslyConfirmed:true,previouslyConfirmedNames:new Set(['old'])})
  assert.equal(r.passed,true)
  assert.ok(r.code.includes('twice(-1)'))
  assert.equal(r.cases.length,6)
})

test('v8 checks the final budget even if a reviewer approved', async t=>{
  const root = fixture(t, broken)
  const answers=[{toolCalls:[{name:'apply_patch',args:{text:src}}],totalTokens:90},{...probe(cases),totalTokens:100},{text:'APPROVE: yes',totalTokens:9999}]
  const r=await runCodingAgentTask({variant:'v8', taskDir:root,taskSummary:'Double',mutations:0,maxTokenBudget:5000,call:async()=>answers.shift()})
  assert.equal(r.accepted,false)
  assert.equal(r.review.decision,'INCOMPLETE')
  assert.equal(r.guard.verificationIncomplete,true)
})

test('v8 parses bulleted/single verdicts strictly, detects IEEE-754/path facts, and unwraps code fences', async () => {
  const { fixtureFacts, parseVerdicts } = await import('./src/compact.js')
  const { applyEdits } = await import('./src/patch.js')
  const one = [{ name: 'c1' }]
  assert.equal(parseVerdicts('- **CASE 1:** UNSUPPORTED - bad fixture', one)[0].confirmed, false)
  assert.equal(parseVerdicts('Evaluation:\nCONFIRMED: missing check', one)[0].confirmed, true)
  assert.equal(parseVerdicts('CONFIRMED: a\nUNSUPPORTED: b', one), null)
  assert.equal(parseVerdicts('CASE 1: CONFIRMED: ok\nCASE 1: UNSUPPORTED: no', one), null)
  const facts = fixtureFacts("resolve('/srv/app','app-secret/x'); resolve('/srv/app','../app-secret/x'); const z = Number.MAX_SAFE_INTEGER + 0.005")
  assert.match(facts, /\(inside base\)/)
  assert.match(facts, /\(outside base\)/)
  assert.match(facts, /IEEE-754:/)
  const unwrapped = applyEdits(
    { [file]: broken },
    [{ path: file, start: 1, end: 1, text: '```js\n' + src + '```' }],
    { [file]: [1, 1] },
    { tolerant: true, staticCheck: true }
  )
  assert.equal(unwrapped[file], src)
})

test('v8 stops exact revision oscillation without wasting extra turns', async t => {
  const root = fixture(t, broken)
  const wrongA = 'export function twice(x) { return x + 1 }\n'
  const wrongB = 'export function twice(x) { return x + 3 }\n'
  let calls = 0
  const seq = [wrongA, wrongB, wrongA, src]
  const r = await runCodingAgentTask({
    variant: 'v8',
    taskDir: root,
    taskSummary: 'Double any number.',
    mutations: 0,
    call: async () => ({
      toolCalls: [{ name: 'apply_patch', args: { text: seq[calls++] || wrongA } }],
      totalTokens: 80
    })
  })
  assert.equal(r.accepted, false)
  assert.equal(r.stop, 'repeated_failure')
  assert.equal(calls, 3)
  assert.ok(r.timeline.some((e) => e.kind === 'repeated_revision'))
})

test('v8 normalizes ungrounded comparator magnitude assertions while respecting explicit specs', async () => {
  const { normalizeComparatorAssertions } = await import('./src/probes.js')
  const raw = "assert.equal(compareSemver('1.0.0-beta.2', '1.0.0-beta.11'), -1)\nassert.strictEqual(compareSemver('2.0.0', '1.0.0'), 1)\nassert.equal(compareSemver('1.0.0', '1.0.0'), 0)"
  const norm = normalizeComparatorAssertions(raw, 'Sort versions by precedence.', {})
  assert.match(norm, /assert\.ok\(\(compareSemver\('1\.0\.0-beta\.2', '1\.0\.0-beta\.11'\)\) < 0\)/)
  assert.match(norm, /assert\.ok\(\(compareSemver\('2\.0\.0', '1\.0\.0'\)\) > 0\)/)
  assert.match(norm, /assert\.equal\(compareSemver\('1\.0\.0', '1\.0\.0'\), 0\)/)
  const strict = normalizeComparatorAssertions(raw, 'Comparator must return -1, 0, or 1.', {})
  assert.equal(strict, raw)
})

test('v8 strips ungrounded Error subclasses, filters malformed probe assertions, recovers prose-prefixed code, and flags cap violations', async () => {
  const { stripUngroundedThrowRegexes, buildStructuredProbe } = await import('./src/probes.js')
  const { extractPlainCode, fixtureFacts } = await import('./src/compact.js')
  const s = "assert.throws(() => fn(-1), RangeError); assert.throws(() => fn(null), TypeError)"
  assert.equal(stripUngroundedThrowRegexes(s, 'Throw on invalid input.', {}, { stripErrorSubclasses: true }), 'assert.throws(() => fn(-1)); assert.throws(() => fn(null))')
  assert.equal(stripUngroundedThrowRegexes(s, 'Throw RangeError on negative input.', {}, { stripErrorSubclasses: true }), 'assert.throws(() => fn(-1), RangeError); assert.throws(() => fn(null))')
  const built = buildStructuredProbe(
    {
      cases: [
        { name: 'ok1', body: 'assert.equal(fn(1), 2)' },
        { name: 'ok2', body: 'assert.equal(fn(2), 4)' },
        { name: 'ok3', body: 'assert.equal(fn(3), 6)' },
        { name: 'bad_iife', body: 'assert.deepEqual(fn(0), (() => { throw new Error() })())' },
        { name: 'bad_msg', body: 'assert.equal(fn(4), 8, 0)' }
      ]
    },
    { defaultImports: "import assert from 'node:assert/strict'\nimport { fn } from './src/index.js'", minCases: 3, filterSyntax: true }
  )
  assert.equal(built.count, 3)
  assert.equal(built.droppedSyntax, 2)
  assert.equal(extractPlainCode('Here is the fix:\nexport function f(x) { return x + 1 }'), 'export function f(x) { return x + 1 }')
  assert.match(fixtureFacts("assert.equal(compute({ retryAfter: '10', maxMs: 5000 }), 10000)"), /Cap check: expected 10000 > maxMs=5000/)
})
