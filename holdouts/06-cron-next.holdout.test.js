import test from 'node:test'
import assert from 'node:assert/strict'
import { nextCronRun } from './src/index.js'

test('holdout: lists, range steps, month rollover, and leap day', () => {
  const a = nextCronRun('0,30 8-10/2 * * *', new Date('2026-05-01T08:30:00Z'))
  assert.equal(a.toISOString(), '2026-05-01T10:00:00.000Z')

  const b = nextCronRun('0 0 1 1 *', new Date('2026-12-31T23:59:30Z'))
  assert.equal(b.toISOString(), '2027-01-01T00:00:00.000Z')

  const c = nextCronRun('15 6 29 2 *', new Date('2026-03-01T00:00:00Z'))
  assert.equal(c.toISOString(), '2028-02-29T06:15:00.000Z')
})
