import test from 'node:test'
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
