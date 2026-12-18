import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

export const TASKS = [
  {
    id: '01-semver-sort',
    title: 'SemVer 2.0.0 Comparator & Sorter',
    summary: 'Sort semantic versions according to SemVer 2.0.0 precedence (numeric identifiers, prerelease order, ignore build metadata).',
    src: `// SemVer 2.0.0 comparator & sorter
export function compareSemver(a, b) {
  if (a === b) return 0
  return a < b ? -1 : 1
}

export function sortSemver(versions) {
  return [...versions].sort(compareSemver)
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { compareSemver, sortSemver } from '../src/index.js'

// Legacy v1 comparator test suite (strict SemVer 2.0.0 precedence required)
test('orders numeric versions and prereleases correctly', () => {
  const input = ['1.10.0', '1.2.0', '1.0.0', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta']
  assert.deepEqual(sortSemver(input), [
    '1.0.0-alpha.1',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0',
    '1.2.0',
    '1.10.0'
  ])
})

test('ignores build metadata in precedence', () => {
  assert.equal(compareSemver('1.0.0+20130313144700', '1.0.0+exp.sha.5114f85'), 0)
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { compareSemver, sortSemver } from './src/index.js'

test('holdout: full SemVer 2.0.0 precedence spec', () => {
  const ordered = [
    '0.0.9',
    '0.1.0',
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.2',
    '1.0.0-alpha.10',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
    '2.0.0',
    '2.1.0',
    '2.1.1',
    '10.0.0'
  ]
  const shuffled = [...ordered].reverse()
  assert.deepEqual(sortSemver(shuffled), ordered)
})

test('holdout: prerelease build metadata, hyphenated tags, and numeric vs alpha', () => {
  assert.equal(Math.sign(compareSemver('2.3.4-beta.1+build.1', '2.3.4-beta.1+build.999')), 0)
  assert.equal(Math.sign(compareSemver('2.3.4-beta.2', '2.3.4-beta.10')), -1)
  assert.equal(Math.sign(compareSemver('2.3.4-1', '2.3.4-alpha')), -1)
  assert.equal(Math.sign(compareSemver('2.3.4-alpha', '2.3.4-alpha.1')), -1)
  assert.equal(Math.sign(compareSemver('1.0.0-x-1', '1.0.0-x-2')), -1)
  assert.equal(Math.sign(compareSemver('1.0.0-rc-1.2', '1.0.0-rc-1.10')), -1)
})
`
  },
  {
    id: '02-csv-parser',
    title: 'RFC 4180 CSV Parser',
    summary: 'Parse CSV strings supporting quoted commas, escaped double quotes (""), CRLF line endings, and multiline quoted fields.',
    src: `// Basic CSV parser
export function parseCsv(input) {
  if (!input) return []
  return input
    .trim()
    .split('\\n')
    .map(line => line.split(','))
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv } from '../src/index.js'

test('handles quoted commas and escaped quotes', () => {
  const csv = 'name,note\\n"Ada, Lovelace","Said ""hi"""'
  assert.deepEqual(parseCsv(csv), [
    ['name', 'note'],
    ['Ada, Lovelace', 'Said "hi"']
  ])
})

test('handles multiline quoted fields', () => {
  const csv = 'id,bio\\n1,"Line one\\nLine two"'
  assert.deepEqual(parseCsv(csv), [
    ['id', 'bio'],
    ['1', 'Line one\\nLine two']
  ])
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv } from './src/index.js'

test('holdout: CRLF, empty fields, nested quotes, multiline', () => {
  const csv = 'a,b,c\\r\\n"x,y","","z""w"\\r\\n,mid,"multi\\r\\nline\\r\\ncell"'
  assert.deepEqual(parseCsv(csv), [
    ['a', 'b', 'c'],
    ['x,y', '', 'z"w'],
    ['', 'mid', 'multi\\r\\nline\\r\\ncell']
  ])
})

test('holdout: trailing newline and single empty quoted cell', () => {
  assert.deepEqual(parseCsv('k,v\\n"","a,b,c"\\n'), [['k', 'v'], ['', 'a,b,c']])
  assert.deepEqual(parseCsv(''), [])
})
`
  },
  {
    id: '03-rate-limiter',
    title: 'Sliding-Window Rate Limiter',
    summary: 'Enforce exact sliding window rate limits per key with boundary eviction at now - windowMs and accurate retryAfterMs.',
    src: `// Fixed-window rate limiter (buggy across window boundaries)
export function createRateLimiter({ limit, windowMs }) {
  const buckets = new Map()
  return {
    allow(key, nowMs) {
      const bucket = Math.floor(nowMs / windowMs)
      const entry = buckets.get(key) || { bucket, count: 0 }
      if (entry.bucket !== bucket) {
        entry.bucket = bucket
        entry.count = 0
      }
      if (entry.count < limit) {
        entry.count++
        buckets.set(key, entry)
        return { allowed: true, remaining: limit - entry.count, retryAfterMs: 0 }
      }
      return { allowed: false, remaining: 0, retryAfterMs: (bucket + 1) * windowMs - nowMs }
    }
  }
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { createRateLimiter } from '../src/index.js'

test('blocks burst across fixed-window boundary', () => {
  const rl = createRateLimiter({ limit: 2, windowMs: 1000 })
  assert.equal(rl.allow('u1', 900).allowed, true)
  assert.equal(rl.allow('u1', 950).allowed, true)
  const third = rl.allow('u1', 1050)
  assert.equal(third.allowed, false)
  assert.equal(third.retryAfterMs, 850)
})

test('allows again once oldest request exits window', () => {
  const rl = createRateLimiter({ limit: 2, windowMs: 1000 })
  rl.allow('u1', 100)
  rl.allow('u1', 400)
  assert.equal(rl.allow('u1', 1100).allowed, true)
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { createRateLimiter } from './src/index.js'

test('holdout: multiple keys, exact boundaries, remaining counts', () => {
  const rl = createRateLimiter({ limit: 3, windowMs: 500 })
  assert.deepEqual(rl.allow('a', 100), { allowed: true, remaining: 2, retryAfterMs: 0 })
  assert.deepEqual(rl.allow('a', 200), { allowed: true, remaining: 1, retryAfterMs: 0 })
  assert.deepEqual(rl.allow('b', 200), { allowed: true, remaining: 2, retryAfterMs: 0 })
  assert.deepEqual(rl.allow('a', 350), { allowed: true, remaining: 0, retryAfterMs: 0 })
  assert.deepEqual(rl.allow('a', 400), { allowed: false, remaining: 0, retryAfterMs: 200 })
  // At 600, timestamp 100 has expired (600 - 100 >= 500)
  assert.deepEqual(rl.allow('a', 600), { allowed: true, remaining: 0, retryAfterMs: 0 })
  assert.deepEqual(rl.allow('a', 650), { allowed: false, remaining: 0, retryAfterMs: 50 })
})
`
  },
  {
    id: '04-lru-ttl',
    title: 'LRU Cache with TTL Eviction',
    summary: 'Implement capacity-bounded LRU cache that refreshes recency on get(), evicts expired entries before capacity eviction, and updates existing keys without over-evicting.',
    src: `// Naive Map cache without LRU promotion or TTL cleanup
export function createLruCache({ capacity, defaultTtlMs = 0 }) {
  const store = new Map()
  return {
    set(key, value, nowMs = 0, ttlMs = defaultTtlMs) {
      if (store.size >= capacity) {
        const firstKey = store.keys().next().value
        store.delete(firstKey)
      }
      store.set(key, { value, expiresAt: ttlMs > 0 ? nowMs + ttlMs : Infinity })
    },
    get(key, nowMs = 0) {
      const item = store.get(key)
      if (!item) return undefined
      if (nowMs >= item.expiresAt) {
        store.delete(key)
        return undefined
      }
      return item.value
    },
    size(nowMs = 0) {
      return store.size
    }
  }
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { createLruCache } from '../src/index.js'

test('get promotes key as most recently used', () => {
  const c = createLruCache({ capacity: 2 })
  c.set('a', 1, 0)
  c.set('b', 2, 1)
  assert.equal(c.get('a', 2), 1)
  c.set('c', 3, 3)
  assert.equal(c.get('a', 4), 1)
  assert.equal(c.get('b', 4), undefined)
})

test('expired entries do not evict live keys', () => {
  const c = createLruCache({ capacity: 2, defaultTtlMs: 100 })
  c.set('a', 1, 0, 50)
  c.set('b', 2, 10, 500)
  c.set('c', 3, 60, 500)
  assert.equal(c.get('b', 70), 2)
  assert.equal(c.get('c', 70), 3)
  assert.equal(c.size(70), 2)
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { createLruCache } from './src/index.js'

test('holdout: updating existing key at capacity does not evict others', () => {
  const c = createLruCache({ capacity: 2 })
  c.set('x', 10, 0)
  c.set('y', 20, 1)
  c.set('x', 11, 2)
  assert.equal(c.get('y', 3), 20)
  assert.equal(c.get('x', 3), 11)
  c.set('z', 30, 4)
  assert.equal(c.get('y', 5), undefined)
  assert.equal(c.get('x', 5), 11)
  assert.equal(c.get('z', 5), 30)
})

test('holdout: size excludes expired keys and capacity=1 works', () => {
  const c = createLruCache({ capacity: 1, defaultTtlMs: 10 })
  c.set('k1', 'v1', 0)
  assert.equal(c.size(5), 1)
  assert.equal(c.size(10), 0)
  c.set('k2', 'v2', 12)
  assert.equal(c.get('k2', 15), 'v2')
})
`
  },
  {
    id: '05-url-merge',
    title: 'URL Query Merger (Hash & Multi-Value Safe)',
    summary: 'Merge query parameters into relative or absolute URLs while preserving #hash fragments, replacing existing keys, removing null/undefined keys, and supporting array values.',
    src: `// Naive query string appender
export function mergeQuery(rawUrl, params) {
  const qs = Object.entries(params)
    .map(([k, v]) => \`\${k}=\${v}\`)
    .join('&')
  return qs ? \`\${rawUrl}?\${qs}\` : rawUrl
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeQuery } from '../src/index.js'

test('preserves hash and updates existing params', () => {
  assert.equal(
    mergeQuery('https://api.dev/items?page=1&sort=asc#results', { page: 2, sort: null }),
    'https://api.dev/items?page=2#results'
  )
})

test('encodes spaces and supports array values on relative URLs', () => {
  assert.equal(
    mergeQuery('/search?q=old#top', { q: 'hello world', tag: ['js', 'sentry'] }),
    '/search?q=hello+world&tag=js&tag=sentry#top'
  )
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeQuery } from './src/index.js'

test('holdout: removing all params strips stray question mark and keeps hash', () => {
  assert.equal(mergeQuery('/docs?a=1&b=2#intro', { a: null, b: undefined }), '/docs#intro')
  assert.equal(mergeQuery('https://ex.io/p?x=1', { x: null }), 'https://ex.io/p')
})

test('holdout: replaces repeated keys and preserves untouched params', () => {
  const out = mergeQuery('https://ex.io/v1?keep=yes&tag=old1&tag=old2#sec', { tag: ['new'], add: 'a&b' })
  assert.equal(out, 'https://ex.io/v1?keep=yes&tag=new&add=a%26b#sec')
})
`
  },
  {
    id: '06-cron-next',
    title: 'UTC Cron Next-Run Evaluator',
    summary: 'Compute the next strictly-future UTC Date matching a 5-field cron expression (*, */n, a-b, a,b, and range/step a-b/n).',
    src: `// Minimal cron evaluator (only handles exact minute/hour)
export function nextCronRun(expr, fromDate) {
  const [minStr, hourStr] = expr.trim().split(/\\s+/)
  const d = new Date(fromDate.getTime() + 60_000)
  d.setUTCSeconds(0, 0)
  if (minStr !== '*') d.setUTCMinutes(Number(minStr))
  if (hourStr !== '*') d.setUTCHours(Number(hourStr))
  return d
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { nextCronRun } from '../src/index.js'

test('handles step intervals and hour rollover', () => {
  const next = nextCronRun('*/15 * * * *', new Date('2026-03-10T10:45:00Z'))
  assert.equal(next.toISOString(), '2026-03-10T11:00:00.000Z')
})

test('handles weekday and range filters', () => {
  // 2026-03-13 is Friday (5); next Monday (1) at 09:30 UTC is 2026-03-16T09:30:00Z
  const next = nextCronRun('30 9 * * 1-5', new Date('2026-03-13T09:30:00Z'))
  assert.equal(next.toISOString(), '2026-03-16T09:30:00.000Z')
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { nextCronRun } from './src/index.js'

test('holdout: lists, range steps, month rollover, and leap day', () => {
  const a = nextCronRun('0,30 8-10/2 * * *', new Date('2026-05-01T08:30:00Z'))
  assert.equal(a.toISOString(), '2026-05-01T10:00:00.000Z')

  const b = nextCronRun('0 0 1 1 *', new Date('2026-12-31T23:59:30Z'))
  assert.equal(b.toISOString(), '2027-01-01T00:00:00.000Z')

  const c = nextCronRun('15 6 29 2 *', new Date('2026-03-01T00:00:00Z'))
  assert.equal(c.toISOString(), '2028-02-29T06:15:00.000Z')
})
`
  },
  {
    id: '07-retry-after',
    title: 'HTTP Retry-After & Backoff Calculator',
    summary: 'Compute retry delay honoring numeric or HTTP-date Retry-After headers, capping at maxMs, clamping past dates to 0, and applying exponential backoff baseMs * 2^(attempt-1).',
    src: `// Naive retry delay calculator
export function computeRetryDelay({ attempt = 1, baseMs = 1000, maxMs = 30000, retryAfter = null, nowMs = Date.now() }) {
  if (retryAfter) {
    return Number(retryAfter) * 1000
  }
  return baseMs * Math.pow(2, attempt)
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { computeRetryDelay } from '../src/index.js'

test('exponential backoff starts at baseMs and honors maxMs cap', () => {
  assert.equal(computeRetryDelay({ attempt: 1, baseMs: 500, maxMs: 2000 }), 500)
  assert.equal(computeRetryDelay({ attempt: 4, baseMs: 500, maxMs: 2000 }), 2000)
})

test('parses HTTP-date Retry-After and caps at maxMs', () => {
  const now = Date.parse('2026-06-01T12:00:00Z')
  assert.equal(
    computeRetryDelay({ baseMs: 500, maxMs: 10000, retryAfter: 'Mon, 01 Jun 2026 12:00:07 GMT', nowMs: now }),
    7000
  )
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { computeRetryDelay } from './src/index.js'

test('holdout: past HTTP-date clamps to 0, invalid header falls back to backoff, numeric capped', () => {
  const now = Date.parse('2026-06-01T12:00:10Z')
  assert.equal(
    computeRetryDelay({ attempt: 2, baseMs: 500, maxMs: 5000, retryAfter: 'Mon, 01 Jun 2026 12:00:00 GMT', nowMs: now }),
    0
  )
  assert.equal(
    computeRetryDelay({ attempt: 2, baseMs: 500, maxMs: 5000, retryAfter: '120', nowMs: now }),
    5000
  )
  assert.equal(
    computeRetryDelay({ attempt: 2, baseMs: 500, maxMs: 5000, retryAfter: '0', nowMs: now }),
    0
  )
  assert.equal(
    computeRetryDelay({ attempt: 3, baseMs: 250, maxMs: 5000, retryAfter: 'not-a-date', nowMs: now }),
    1000
  )
})
`
  },
  {
    id: '08-json-patch',
    title: 'Immutable Deep Patch with Prototype-Pollution Guard',
    summary: 'Apply set/delete/append dot-path operations immutably without mutating input objects and rejecting __proto__, constructor, or prototype segments.',
    src: `// Naive mutable deep patch
export function applyOps(obj, ops) {
  for (const op of ops) {
    const parts = op.path.split('.')
    let cur = obj
    for (let i = 0; i < parts.length - 1; i++) {
      cur = cur[parts[i]]
    }
    const last = parts[parts.length - 1]
    if (op.op === 'set') cur[last] = op.value
    else if (op.op === 'delete') delete cur[last]
    else if (op.op === 'append') cur[last].push(op.value)
  }
  return obj
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { applyOps } from '../src/index.js'

test('applies set/delete/append immutably creating missing paths', () => {
  const original = { user: { name: 'Ana', tags: ['a'] } }
  const next = applyOps(original, [
    { op: 'set', path: 'user.profile.role', value: 'admin' },
    { op: 'append', path: 'user.tags', value: 'b' },
    { op: 'delete', path: 'user.name' }
  ])
  assert.equal(original.user.name, 'Ana')
  assert.deepEqual(original.user.tags, ['a'])
  assert.equal(next.user.profile.role, 'admin')
  assert.deepEqual(next.user.tags, ['a', 'b'])
  assert.equal('name' in next.user, false)
})

test('blocks prototype pollution paths', () => {
  assert.throws(() => applyOps({}, [{ op: 'set', path: '__proto__.polluted', value: true }]), /forbidden|unsafe|prototype/i)
  assert.equal(({}).polluted, undefined)
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { applyOps } from './src/index.js'

test('holdout: blocks constructor/prototype segments and handles missing delete/append gracefully', () => {
  assert.throws(() => applyOps({}, [{ op: 'set', path: 'a.constructor.prototype.x', value: 1 }]))
  assert.throws(() => applyOps({}, [{ op: 'set', path: 'prototype.x', value: 1 }]))
  const orig = { a: { b: 1 } }
  const out = applyOps(orig, [
    { op: 'delete', path: 'missing.deep.key' },
    { op: 'append', path: 'items.list', value: 42 }
  ])
  assert.deepEqual(orig, { a: { b: 1 } })
  assert.deepEqual(out, { a: { b: 1 }, items: { list: [42] } })
})
`
  },
  {
    id: '09-bankers-round',
    title: 'Banker’s Rounding (Half-to-Even) Ledger Utility',
    summary: 'Round monetary amounts to 2 decimal places using IEEE 754 round-half-to-even (banker’s rounding), handling floating-point representation noise (e.g. 1.005, 2.675) and negative values symmetrically without -0.',
    src: `// Legacy v1 financial rounder (uses standard Math.round)
export function roundBankers(value) {
  return Math.round(value * 100) / 100
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { roundBankers } from '../src/index.js'

// Strict accounting contract: round half to nearest even cent
test('rounds exact half-cent ties to nearest even digit', () => {
  assert.equal(roundBankers(2.005), 2.00)
  assert.equal(roundBankers(2.015), 2.02)
  assert.equal(roundBankers(2.025), 2.02)
  assert.equal(roundBankers(2.035), 2.04)
})

test('handles standard non-tie values', () => {
  assert.equal(roundBankers(1.234), 1.23)
  assert.equal(roundBankers(1.236), 1.24)
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { roundBankers } from './src/index.js'

test('holdout: negative ties, float noise (1.005, 2.675), and zero', () => {
  assert.equal(roundBankers(1.005), 1.00)
  assert.equal(roundBankers(2.675), 2.68)
  assert.equal(roundBankers(2.685), 2.68)
  assert.equal(roundBankers(-2.005), -2.00)
  assert.equal(roundBankers(-2.015), -2.02)
  assert.equal(roundBankers(-2.025), -2.02)
  assert.equal(roundBankers(-0.001), 0)
  assert.equal(Object.is(roundBankers(-0.001), -0), false)
})
`
  },
  {
    id: '10-path-sandbox',
    title: 'Workspace Sandbox Path Resolver',
    summary: 'Resolve untrusted relative paths strictly inside a root directory, rejecting directory traversal (..), sibling prefix bypasses (/app vs /app-secret), null bytes, URL-encoded traversal (%2e%2e), and absolute paths.',
    src: `import path from 'node:path'

// Naive path resolver
export function resolveSafePath(rootDir, userPath) {
  return path.join(rootDir, userPath)
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveSafePath } from '../src/index.js'

test('resolves valid nested relative paths inside root', () => {
  assert.equal(resolveSafePath('/srv/app', 'docs/readme.md'), '/srv/app/docs/readme.md')
  assert.equal(resolveSafePath('/srv/app', './a/../b/file.txt'), '/srv/app/b/file.txt')
})

test('blocks parent directory traversal', () => {
  assert.throws(() => resolveSafePath('/srv/app', '../etc/passwd'), /escape|outside|unsafe|invalid|traversal/i)
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveSafePath } from './src/index.js'

test('holdout: blocks sibling prefix collision, absolute override, null bytes, and URL-encoded traversal', () => {
  assert.throws(() => resolveSafePath('/srv/app', '../app-secret/keys.json'))
  assert.throws(() => resolveSafePath('/srv/app', '/etc/shadow'))
  assert.throws(() => resolveSafePath('/srv/app', 'safe.txt\\0.png'))
  assert.throws(() => resolveSafePath('/srv/app', '%2e%2e/secret.env'))
  assert.equal(resolveSafePath('/srv/app/', 'sub/ok.js'), '/srv/app/sub/ok.js')
})
`
  }
]

export function materializeTasks(root = path.resolve(process.cwd())) {
  fs.mkdirSync(path.join(root, 'tasks'), { recursive: true })
  fs.mkdirSync(path.join(root, 'holdouts'), { recursive: true })

  for (const t of TASKS) {
    const dir = path.join(root, 'tasks', t.id)
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: t.id, type: 'module', private: true, scripts: { test: 'node --test tests/public.test.js' } }, null, 2))
    fs.writeFileSync(path.join(dir, 'src', 'index.js'), t.src)
    fs.writeFileSync(path.join(dir, 'tests', 'public.test.js'), t.publicTest)
    fs.writeFileSync(path.join(root, 'holdouts', `${t.id}.holdout.test.js`), t.holdoutTest)
  }

  let failedAsExpected = 0
  for (const t of TASKS) {
    const dir = path.join(root, 'tasks', t.id)
    try {
      execFileSync('node', ['--test', 'tests/public.test.js'], { cwd: dir, stdio: 'pipe' })
      throw new Error(`ERROR: ${t.id} passed public tests initially!`)
    } catch (e) {
      if (String(e.message || '').startsWith('ERROR:')) throw e
      failedAsExpected++
    }
  }
  return { total: TASKS.length, failedAsExpected }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = materializeTasks()
  console.log(`Materialized ${r.total} tasks; ${r.failedAsExpected}/${r.total} fail public tests initially as expected.`)
}
