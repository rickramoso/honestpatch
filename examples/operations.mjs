import assert from 'node:assert/strict'
import { applyOps } from './src/index.js'

// Invariants for object updates. Missing deletes have no observable effect.
const base = Object.freeze({ folder: Object.freeze({ label: 'keep' }) })
for (const depth of [1, 2, 3, 4]) {
  const path = Array.from({ length: depth }, (_, i) => 'node' + i).join('.')
  const remove = { op: 'delete', path }
  assert.deepEqual(applyOps(base, [remove]), base)
  const add = { op: 'append', path, value: 7 }
  const update = { op: 'set', path, value: [1, 2] }
  const first = applyOps(base, [update, add])
  const successive = applyOps(applyOps(base, [update]), [add])
  assert.deepEqual(first, successive)
  assert.deepEqual(
    path.split('.').reduce((obj, k) => obj[k], first),
    [1, 2, 7]
  )
  assert.deepEqual(first.folder, base.folder)
  assert.deepEqual(applyOps(first, [remove, remove]), applyOps(first, [remove]))
}
assert.deepEqual(base, { folder: { label: 'keep' } })
