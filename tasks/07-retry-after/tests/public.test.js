import test from 'node:test'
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
