import test from 'node:test'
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
