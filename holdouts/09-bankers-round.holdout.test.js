import test from 'node:test'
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
