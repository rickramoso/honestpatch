import test from 'node:test'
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
