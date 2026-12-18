import test from 'node:test'
import assert from 'node:assert/strict'
import { applyOps } from '../src/index.js'

test('applies set/delete/append immutably creating missing paths', () => {
  const original = { user: { name: 'Ana', tags: ['a'] } }
  const next = applyOps(original, [
    { op: 'set', path: 'user.profile.role', value: 'admin' },
    { op: 'append', path: 'user.tags', value: 'b' },
    { op: 'delete', path: 'user.name' }
  ])
  assert.equal(original.user.name, 'Ana')
  assert.deepEqual(original.user.tags, ['a'])
  assert.equal(next.user.profile.role, 'admin')
  assert.deepEqual(next.user.tags, ['a', 'b'])
  assert.equal('name' in next.user, false)
})

test('blocks prototype pollution paths', () => {
  assert.throws(() => applyOps({}, [{ op: 'set', path: '__proto__.polluted', value: true }]), /forbidden|unsafe|prototype/i)
  assert.equal(({}).polluted, undefined)
})
