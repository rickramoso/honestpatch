import test from 'node:test'
import assert from 'node:assert/strict'
import { nextCronRun } from '../src/index.js'

test('handles step intervals and hour rollover', () => {
  const next = nextCronRun('*/15 * * * *', new Date('2026-03-10T10:45:00Z'))
  assert.equal(next.toISOString(), '2026-03-10T11:00:00.000Z')
})

test('handles weekday and range filters', () => {
  // 2026-03-13 is Friday (5); next Monday (1) at 09:30 UTC is 2026-03-16T09:30:00Z
  const next = nextCronRun('30 9 * * 1-5', new Date('2026-03-13T09:30:00Z'))
  assert.equal(next.toISOString(), '2026-03-16T09:30:00.000Z')
})
