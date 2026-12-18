import test from 'node:test'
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
