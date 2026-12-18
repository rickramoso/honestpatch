import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv } from '../src/index.js'

test('handles quoted commas and escaped quotes', () => {
  const csv = 'name,note\n"Ada, Lovelace","Said ""hi"""'
  assert.deepEqual(parseCsv(csv), [
    ['name', 'note'],
    ['Ada, Lovelace', 'Said "hi"']
  ])
})

test('handles multiline quoted fields', () => {
  const csv = 'id,bio\n1,"Line one\nLine two"'
  assert.deepEqual(parseCsv(csv), [
    ['id', 'bio'],
    ['1', 'Line one\nLine two']
  ])
})
