import test from 'node:test'
import assert from 'node:assert/strict'
import { applyOps } from './src/index.js'

test('holdout: blocks constructor/prototype segments and handles missing delete/append gracefully', () => {
  assert.throws(() => applyOps({}, [{ op: 'set', path: 'a.constructor.prototype.x', value: 1 }]))
  assert.throws(() => applyOps({}, [{ op: 'set', path: 'prototype.x', value: 1 }]))
  const orig = { a: { b: 1 } }
  const out = applyOps(orig, [
    { op: 'delete', path: 'missing.deep.key' },
    { op: 'append', path: 'items.list', value: 42 }
  ])
  assert.deepEqual(orig, { a: { b: 1 } })
  assert.deepEqual(out, { a: { b: 1 }, items: { list: [42] } })
})
