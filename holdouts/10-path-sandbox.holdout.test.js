import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveSafePath } from './src/index.js'

test('holdout: blocks sibling prefix collision, absolute override, null bytes, and URL-encoded traversal', () => {
  assert.throws(() => resolveSafePath('/srv/app', '../app-secret/keys.json'))
  assert.throws(() => resolveSafePath('/srv/app', '/etc/shadow'))
  assert.throws(() => resolveSafePath('/srv/app', 'safe.txt\0.png'))
  assert.throws(() => resolveSafePath('/srv/app', '%2e%2e/secret.env'))
  assert.equal(resolveSafePath('/srv/app/', 'sub/ok.js'), '/srv/app/sub/ok.js')
})
