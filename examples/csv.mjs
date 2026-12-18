import assert from 'node:assert/strict'
import { parseCsv } from './src/index.js'

// Encode a matrix of known rows. The decoder should return exactly those rows.
const quote = (s) => '"' + s.replaceAll('"', '""') + '"'
for (const newline of ['\n', '\r\n']) {
  for (const final of [true, false]) {
    for (const rows of [
      [['']],
      [['a', '']],
      [
        ['a,b', 'c'],
        ['"', 'x']
      ],
      [['a\nb', 'z']],
      [
        ['x\r\ny', 'c'],
        ['', '']
      ],
      [['ñ'], ['']]
    ]) {
      const text = rows.map((row) => row.map(quote).join(',')).join(newline) + (final ? newline : '')
      assert.deepEqual(parseCsv(text), rows)
    }
  }
}
