import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveSafePath } from '../src/index.js'

test('resolves valid nested relative paths inside root', () => {
  assert.equal(resolveSafePath('/srv/app', 'docs/readme.md'), '/srv/app/docs/readme.md')
  assert.equal(resolveSafePath('/srv/app', './a/../b/file.txt'), '/srv/app/b/file.txt')
})

test('blocks parent directory traversal', () => {
  assert.throws(() => resolveSafePath('/srv/app', '../etc/passwd'), /escape|outside|unsafe|invalid|traversal/i)
})
