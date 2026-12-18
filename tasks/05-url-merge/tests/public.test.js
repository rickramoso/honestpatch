import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeQuery } from '../src/index.js'

test('preserves hash and updates existing params', () => {
  assert.equal(
    mergeQuery('https://api.dev/items?page=1&sort=asc#results', { page: 2, sort: null }),
    'https://api.dev/items?page=2#results'
  )
})

test('encodes spaces and supports array values on relative URLs', () => {
  assert.equal(
    mergeQuery('/search?q=old#top', { q: 'hello world', tag: ['js', 'sentry'] }),
    '/search?q=hello+world&tag=js&tag=sentry#top'
  )
})
