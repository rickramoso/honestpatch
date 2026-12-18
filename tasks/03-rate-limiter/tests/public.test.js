import test from 'node:test'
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
