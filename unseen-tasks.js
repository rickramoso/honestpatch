export const unseenTasks = [
  {
    id: '13-ini-parser',
    title: 'INI Configuration Parser',
    summary:
      'Parse INI configuration text into an object mapping top-level keys and [section] objects to string values. Ignore blank lines and comments starting with # or ; (including inline comments outside quotes). Split key=value on the first = only, trimming unquoted keys and values. Support double-quoted values preserving internal whitespace and comment characters, with \\", \\\\, and \\n escape sequences. Handle CRLF and LF line endings. Reject __proto__, constructor, or prototype as section or key names by throwing Error.',
    src: `// Naive INI parser
export function parseIni(input) {
  const out = {}
  for (const line of String(input || '').split('\\n')) {
    const [k, v] = line.split('=')
    if (k && v !== undefined) out[k.trim()] = v.trim()
  }
  return out
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { parseIni } from '../src/index.js'

test('parses top-level keys, sections and full-line comments', () => {
  const text = '# config\\nmode = prod\\n\\n[server]\\nhost = localhost\\nport = 8080\\n'
  assert.deepEqual(parseIni(text), {
    mode: 'prod',
    server: { host: 'localhost', port: '8080' }
  })
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { parseIni } from './src/index.js'

test('holdout: inline comments, quoted values, escapes, multiple equals, CRLF', () => {
  const text = [
    'token = abc=def==  ; inline note',
    'empty = ""',
    '[app]',
    'url = "https://ex.io/a?x=1#frag;keep" # trailing comment',
    'msg = "  hi \\\\"world\\\\"\\\\nnext \\\\\\\\ "',
    'retries = 3 # limit'
  ].join('\\r\\n')
  assert.deepEqual(parseIni(text), {
    token: 'abc=def==',
    empty: '',
    app: {
      url: 'https://ex.io/a?x=1#frag;keep',
      msg: '  hi "world"\\nnext \\\\ ',
      retries: '3'
    }
  })
})

test('holdout: blocks prototype pollution keys and sections', () => {
  assert.throws(() => parseIni('[__proto__]\\npolluted = yes'))
  assert.throws(() => parseIni('constructor = bad'))
  assert.throws(() => parseIni('[ok]\\nprototype = bad'))
  assert.equal(({}).polluted, undefined)
})
`
  },
  {
    id: '14-glob-match',
    title: 'POSIX Glob Matcher',
    summary:
      'Match a POSIX /-separated filepath against a glob pattern returning a boolean. * matches zero or more non-/ characters, ? matches one non-/ character, and ** matches zero or more path segments (e.g. a/**/b matches a/b and a/x/y/b, and **/index.js matches index.js and src/a/index.js). Character classes [abc], [a-z], and negated [!a-z] match one non-/ character. Treat regex metacharacters (. + ( ) $ ^ { } | \\) as literals, and require a full-string match.',
    src: `// Naive glob matcher
export function matchGlob(pattern, filepath) {
  const re = new RegExp(pattern.replace(/\\*/g, '.*'))
  return re.test(filepath)
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { matchGlob } from '../src/index.js'

test('matches single-segment and recursive wildcards', () => {
  assert.equal(matchGlob('src/*.js', 'src/app.js'), true)
  assert.equal(matchGlob('src/*.js', 'src/sub/app.js'), false)
  assert.equal(matchGlob('src/**/*.js', 'src/a/b/c.js'), true)
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { matchGlob } from './src/index.js'

test('holdout: zero-segment **, regex literals, character classes and anchoring', () => {
  assert.equal(matchGlob('a/**/b.js', 'a/b.js'), true)
  assert.equal(matchGlob('a/**/b.js', 'a/x/y/b.js'), true)
  assert.equal(matchGlob('**/index.js', 'index.js'), true)
  assert.equal(matchGlob('**/index.js', 'src/a/index.js'), true)
  assert.equal(matchGlob('v1.0+(beta).js', 'v1.0+(beta).js'), true)
  assert.equal(matchGlob('v1.0+(beta).js', 'v1x0+(beta).js'), false)
  assert.equal(matchGlob('a$b^c.txt', 'a$b^c.txt'), true)
  assert.equal(matchGlob('a?b', 'axb'), true)
  assert.equal(matchGlob('a?b', 'a/b'), false)
  assert.equal(matchGlob('[a-c].js', 'b.js'), true)
  assert.equal(matchGlob('[!0-9].js', 'a.js'), true)
  assert.equal(matchGlob('[!0-9].js', '5.js'), false)
  assert.equal(matchGlob('[!0-9].js', '/.js'), false)
  assert.equal(matchGlob('app.js', 'src/app.js'), false)
  assert.equal(matchGlob('app.js', 'app.js.bak'), false)
})
`
  },
  {
    id: '15-topo-sort',
    title: 'Deterministic Topological Sort',
    summary:
      'Return a new array of all node IDs in valid topological order where each edge [from, to] means from must appear before to. Whenever multiple nodes have no remaining prerequisites, always choose the lexicographically smallest ID (standard code-unit < comparison). Ignore duplicate edges. Throw Error if any cycle exists (including self-loops) or if an edge references a node missing from nodes. Do not mutate inputs.',
    src: `// Naive sorter ignoring dependencies
export function topoSort(nodes, edges) {
  return [...nodes].sort()
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { topoSort } from '../src/index.js'

test('orders chain and breaks diamond ties lexicographically', () => {
  assert.deepEqual(topoSort(['a', 'b', 'c'], [['c', 'b'], ['b', 'a']]), ['c', 'b', 'a'])
  assert.deepEqual(
    topoSort(['a', 'b', 'c', 'd'], [['d', 'c'], ['d', 'b'], ['b', 'a'], ['c', 'a']]),
    ['d', 'b', 'c', 'a']
  )
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { topoSort } from './src/index.js'

test('holdout: dynamic tie-breaking, duplicate edges, cycles, unknown nodes and immutability', () => {
  const nodes = Object.freeze(['b', 'a', 'c', 'd'])
  const edges = Object.freeze([['b', 'a'], ['c', 'd']].map((e) => Object.freeze(e)))
  assert.deepEqual(topoSort(nodes, edges), ['b', 'a', 'c', 'd'])
  assert.deepEqual(topoSort(['a', 'b', 'c'], [['a', 'b'], ['a', 'b'], ['b', 'c']]), ['a', 'b', 'c'])
  assert.deepEqual(topoSort([], []), [])
  assert.throws(() => topoSort(['a'], [['a', 'a']]))
  assert.throws(() => topoSort(['x', 'a', 'b'], [['a', 'b'], ['b', 'a']]))
  assert.throws(() => topoSort(['a', 'b'], [['a', 'z']]))
})
`
  },
  {
    id: '16-token-bucket',
    title: 'Per-Key Token Bucket Limiter',
    summary:
      'Create a per-key token bucket rate limiter with consume(key, cost, nowMs). Each key starts full at capacity on its first call. On every call, refill elapsed seconds * refillPerSec capped at capacity (if nowMs < lastMs, treat elapsed time as 0 without losing tokens). Throw RangeError if cost is not a finite positive number or exceeds capacity. If available tokens >= cost (within 1e-9 float tolerance), deduct cost and return { allowed: true, remaining, retryAfterMs: 0 }. Otherwise leave available tokens undeducted (preserving any accumulated refill) and return { allowed: false, remaining, retryAfterMs: Math.ceil(((cost - available) / refillPerSec) * 1000) }. Keys are independent.',
    src: `// Naive fixed counter without refill or key isolation
export function createTokenBucket({ capacity, refillPerSec }) {
  let tokens = capacity
  return {
    consume(key, cost, nowMs) {
      if (tokens >= cost) {
        tokens -= cost
        return { allowed: true, remaining: tokens, retryAfterMs: 0 }
      }
      return { allowed: false, remaining: tokens, retryAfterMs: 1000 }
    }
  }
}
`,
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { createTokenBucket } from '../src/index.js'

test('allows initial burst, denies when short, and refills over time', () => {
  const tb = createTokenBucket({ capacity: 5, refillPerSec: 2 })
  assert.deepEqual(tb.consume('u1', 3, 0), { allowed: true, remaining: 2, retryAfterMs: 0 })
  assert.deepEqual(tb.consume('u1', 3, 0), { allowed: false, remaining: 2, retryAfterMs: 500 })
  assert.deepEqual(tb.consume('u1', 3, 1000), { allowed: true, remaining: 1, retryAfterMs: 0 })
})
`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { createTokenBucket } from './src/index.js'

test('holdout: denied call preserves refill, clock skew, key isolation, float tolerance and invalid cost', () => {
  const tb = createTokenBucket({ capacity: 4, refillPerSec: 2 })
  assert.deepEqual(tb.consume('a', 4, 0), { allowed: true, remaining: 0, retryAfterMs: 0 })
  const denied = tb.consume('a', 3, 500)
  assert.deepEqual(denied, { allowed: false, remaining: 1, retryAfterMs: 1000 })
  const okAfter = tb.consume('a', 2, 1000)
  assert.equal(okAfter.allowed, true)
  assert.equal(okAfter.retryAfterMs, 0)
  assert.ok(Math.abs(okAfter.remaining) < 1e-9)

  // Key b is independent and starts full; backwards clock does not lose tokens
  assert.deepEqual(tb.consume('b', 2, 1000), { allowed: true, remaining: 2, retryAfterMs: 0 })
  assert.deepEqual(tb.consume('b', 2, 500), { allowed: true, remaining: 0, retryAfterMs: 0 })

  // Invalid costs throw RangeError without mutating state
  assert.throws(() => tb.consume('c', 0, 0), RangeError)
  assert.throws(() => tb.consume('c', -1, 0), RangeError)
  assert.throws(() => tb.consume('c', 5, 0), RangeError)
  assert.throws(() => tb.consume('c', NaN, 0), RangeError)
  assert.deepEqual(tb.consume('c', 4, 0), { allowed: true, remaining: 0, retryAfterMs: 0 })

  // Fractional float accumulation tolerance (0.3 * 3 + 0.3 = 1.2)
  const frac = createTokenBucket({ capacity: 1, refillPerSec: 0.3 })
  assert.equal(frac.consume('k', 1, 0).allowed, true)
  assert.equal(frac.consume('k', 1, 3000).allowed, false)
  const exact = createTokenBucket({ capacity: 3, refillPerSec: 3 })
  assert.equal(exact.consume('k', 3, 0).allowed, true)
  assert.equal(exact.consume('k', 1, 1000 / 3).allowed, true)
})
`
  }
]
