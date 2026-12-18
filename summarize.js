import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { TASKS } from './setup-tasks.js'
import { extraTasks } from './extra-tasks.js'
import { unseenTasks } from './unseen-tasks.js'
import { hash } from './src/patch.js'

const dir = process.argv[2] || 'benchmarks'
const rounds = Number(process.argv[3] || 2)
assert.ok(Number.isSafeInteger(rounds) && rounds > 0)

const mainTasks = [...TASKS.filter((t) => !/^0[45]-/.test(t.id)), ...extraTasks]
const mainSuite = hash(JSON.stringify(mainTasks))
const unseenSuite = hash(JSON.stringify(unseenTasks))

const candidateVersions = ['v4', 'v5', 'v5.1', 'v6', 'v7', 'v8', 'v9']
const versions = candidateVersions.filter((v) => fs.existsSync(path.join(dir, v + '.json')))
assert.ok(versions.length >= 2, 'Need at least two version result files in ' + dir)

const firstRows = JSON.parse(fs.readFileSync(path.join(dir, versions[0] + '.json'), 'utf8'))
const isUnseen = firstRows[0]?.suite === unseenSuite
const tasks = isUnseen ? unseenTasks : mainTasks
const suite = isUnseen ? unseenSuite : mainSuite

const key = (r) => r.round + '/' + r.taskId
const expected = new Set(Array.from({ length: rounds }, (_, i) => tasks.map((t) => i + 1 + '/' + t.id)).flat())
const data = {}
let model, budget
for (const v of versions) {
  const rows = JSON.parse(fs.readFileSync(path.join(dir, v + '.json'), 'utf8'))
  const seen = new Set()
  assert.ok(new Set(rows.map((r) => r.build)).size <= 1, 'Cannot mix builds of ' + v)
  for (const r of rows) {
    assert.ok(expected.has(key(r)) && !seen.has(key(r)), 'Unexpected or duplicate row ' + key(r))
    seen.add(key(r))
    model ??= r.model
    budget ??= r.budget
    assert.equal(r.suite, suite)
    assert.equal(r.variant, v === 'v4' ? 'v4_calibrated' : v)
    assert.equal(r.model, model)
    assert.equal(r.budget, budget)
    assert.equal(hash(r.source), r.codeHash)
    for (const stat of ['public', 'original', 'hidden']) assert.equal(typeof r[stat], 'boolean')
    assert.ok(['APPROVE', 'REJECT', 'INCOMPLETE'].includes(r.decision))
    assert.equal(r.codeTokens + r.reviewTokens, r.allTokens)
    assert.ok(Number.isSafeInteger(r.allTokens) && r.allTokens > 0)
    if (['v5', 'v5.1', 'v6', 'v7', 'v8', 'v9'].includes(v)) {
      assert.equal(r.usage.total, r.allTokens)
      assert.equal(r.usage.calls.length, r.allCalls)
      assert.equal(
        r.usage.calls.reduce((n, c) => n + c.total, 0),
        r.allTokens
      )
      const resolvedModels = new Set(rows.flatMap((x) => x.usage.calls.map((c) => c.model)))
      assert.ok(resolvedModels.size <= 1, 'Mixed actual models in ' + v + ': ' + [...resolvedModels].join(', '))
      for (const c of r.usage.calls)
        assert.ok(
          c.model === model ||
            model.startsWith(c.model + '-') ||
            (model.endsWith('-latest') && c.model.includes(model.replace(/-latest$/, '').replace(/^gemini-/, ''))),
          'Unexpected call model ' + c.model
        )
    }
  }
  assert.equal(
    seen.size,
    expected.size,
    v + ' incomplete. Missing ' + [...expected].filter((k) => !seen.has(k)).join(', ')
  )
  data[v] = rows
}

const round = (x) => Math.round(x * 100) / 100
const clean = (r) => r.hidden && r.public && r.original && !r.changedTests
const approve = (r) => r.decision === 'APPROVE'
function measure(rows) {
  const count = (fn) => rows.filter(fn).length
  const sum = (fn) => rows.reduce((n, x) => n + fn(x), 0)
  const stats = {
    runs: rows.length,
    public: count((x) => x.public),
    original: count((x) => x.original),
    hidden: count((x) => x.hidden),
    approvedClean: count((x) => approve(x) && clean(x)),
    falseApprovals: rows.filter((x) => approve(x) && !clean(x)).map(key),
    falseRejections: rows.filter((x) => x.decision === 'REJECT' && clean(x)).map(key),
    incomplete: rows.filter((x) => x.decision === 'INCOMPLETE').map(key),
    exceededIncludingReview: count((x) => x.allTokens > x.budget),
    testWrites: sum((x) => x.changedTests),
    rollbacks: count((x) => x.rollback),
    reviewRepairs: count((x) => x.repairedFromReview),
    fastPathApprovals: count((x) => x.fastPath)
  }
  for (const f of ['codeTokens', 'reviewTokens', 'allTokens', 'codeCalls', 'allCalls', 'input', 'output']) {
    const total = sum((x) => x[f])
    stats[f] = { total, mean: round(total / rows.length) }
  }
  stats.tokensPerCleanApproval = stats.approvedClean ? round(stats.allTokens.total / stats.approvedClean) : null
  stats.approved = count(approve)
  stats.passedBoth = count(clean)
  stats.cleanIncomplete = rows.filter((r) => r.decision === 'INCOMPLETE' && clean(r)).map(key)
  stats.budgetStops = rows.filter((r) => r.usage?.stopped).map(key)
  stats.failedHidden = rows.filter((r) => !r.hidden).map(key)
  stats.failedPublic = rows.filter((r) => !r.public).map(key)
  stats.maxTokensIncludingReview = Math.max(...rows.map((x) => x.allTokens))
  if (rows[0].usage) {
    stats.byRole = {}
    for (const c of rows.flatMap((r) => r.usage.calls)) {
      const t = (stats.byRole[c.role] ??= { calls: 0, tokens: 0 })
      t.calls++
      t.tokens += c.total
    }
    stats.mutations = {}
    for (const f of ['total', 'killed', 'survived', 'inconclusive'])
      stats.mutations[f] = sum((r) => r.mutations?.summary[f] || 0)
  }
  return stats
}

function deltaPct(base, target) {
  const out = {}
  for (const f of ['allTokens', 'codeTokens', 'allCalls', 'codeCalls', 'input'])
    out[f] = round((1 - target[f].total / base[f].total) * 100)
  return out
}

function group(select) {
  const result = {}
  for (const v of versions) result[v] = measure(data[v].filter(select))
  if (result.v4 && result.v5) result.savingsPercent = deltaPct(result.v4, result.v5)
  if (result.v4 && result['v5.1']) result.v51VsV4SavingsPercent = deltaPct(result.v4, result['v5.1'])
  if (result.v5 && result['v5.1']) result.v51VsV5SavingsPercent = deltaPct(result.v5, result['v5.1'])
  if (result.v4 && result.v6) result.v6VsV4SavingsPercent = deltaPct(result.v4, result.v6)
  if (result.v5 && result.v6) result.v6VsV5SavingsPercent = deltaPct(result.v5, result.v6)
  if (result['v5.1'] && result.v6) result.v6VsV51SavingsPercent = deltaPct(result['v5.1'], result.v6)
  if (result.v4 && result.v7) result.v7VsV4SavingsPercent = deltaPct(result.v4, result.v7)
  if (result.v5 && result.v7) result.v7VsV5SavingsPercent = deltaPct(result.v5, result.v7)
  if (result.v6 && result.v7) result.v7VsV6SavingsPercent = deltaPct(result.v6, result.v7)
  if (result.v7 && result.v8) result.v8VsV7SavingsPercent = deltaPct(result.v7, result.v8)
  if (result.v7 && result.v9) result.v9VsV7SavingsPercent = deltaPct(result.v7, result.v9)
  if (result.v8 && result.v9) result.v9VsV8SavingsPercent = deltaPct(result.v8, result.v9)
  return result
}

const roundsByTask = tasks.map((t) => {
  const record = { taskId: t.id }
  for (const v of versions)
    record[v] = data[v]
      .filter((r) => r.taskId === t.id)
      .map((r) => ({
        round: r.round,
        public: r.public,
        hidden: r.hidden,
        decision: r.decision,
        allTokens: r.allTokens
      }))
  return record
})

const builds = Object.fromEntries(versions.map((v) => [v, data[v][0].build || null]))
const summary = {
  suiteName: isUnseen ? 'unseen' : 'main',
  versions,
  roundsByTask,
  build: builds.v9 || builds.v8 || builds.v7 || builds.v6 || builds['v5.1'] || builds.v5 || null,
  builds,
  model,
  budget,
  suite,
  rounds,
  overall: group(() => true),
  ...(!isUnseen
    ? {
        originalEight: group((r) => !/^1[12]-/.test(r.taskId)),
        newTwo: group((r) => /^1[12]-/.test(r.taskId))
      }
    : {}),
  byRound: Array.from({ length: rounds }, (_, i) => group((r) => r.round === i + 1))
}
fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary.overall, null, 2))
