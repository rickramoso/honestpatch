import test from 'node:test'
import assert from 'node:assert/strict'
import { createLruCache } from '../src/index.js'

test('get promotes key as most recently used', () => {
  const c = createLruCache({ capacity: 2 })
  c.set('a', 1, 0)
  c.set('b', 2, 1)
  assert.equal(c.get('a', 2), 1)
  c.set('c', 3, 3)
  assert.equal(c.get('a', 4), 1)
  assert.equal(c.get('b', 4), undefined)
})

test('expired entries do not evict live keys', () => {
  const c = createLruCache({ capacity: 2, defaultTtlMs: 100 })
  c.set('a', 1, 0, 50)
  c.set('b', 2, 10, 500)
  c.set('c', 3, 60, 500)
  assert.equal(c.get('b', 70), 2)
  assert.equal(c.get('c', 70), 3)
  assert.equal(c.size(70), 2)
})
