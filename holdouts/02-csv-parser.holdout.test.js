import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv } from './src/index.js'

test('holdout: CRLF, empty fields, nested quotes, multiline', () => {
  const csv = 'a,b,c\r\n"x,y","","z""w"\r\n,mid,"multi\r\nline\r\ncell"'
  assert.deepEqual(parseCsv(csv), [
    ['a', 'b', 'c'],
    ['x,y', '', 'z"w'],
    ['', 'mid', 'multi\r\nline\r\ncell']
  ])
})

test('holdout: trailing newline and single empty quoted cell', () => {
  assert.deepEqual(parseCsv('k,v\n"","a,b,c"\n'), [['k', 'v'], ['', 'a,b,c']])
  assert.deepEqual(parseCsv(''), [])
})
