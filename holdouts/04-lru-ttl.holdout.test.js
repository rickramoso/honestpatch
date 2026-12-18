import test from 'node:test'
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
