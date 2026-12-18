import test from 'node:test'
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
