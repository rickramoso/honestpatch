import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeQuery } from './src/index.js'

test('holdout: removing all params strips stray question mark and keeps hash', () => {
  assert.equal(mergeQuery('/docs?a=1&b=2#intro', { a: null, b: undefined }), '/docs#intro')
  assert.equal(mergeQuery('https://ex.io/p?x=1', { x: null }), 'https://ex.io/p')
})

test('holdout: replaces repeated keys and preserves untouched params', () => {
  const out = mergeQuery('https://ex.io/v1?keep=yes&tag=old1&tag=old2#sec', { tag: ['new'], add: 'a&b' })
  assert.equal(out, 'https://ex.io/v1?keep=yes&tag=new&add=a%26b#sec')
})
