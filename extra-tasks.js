export const extraTasks = [
  {
    id: '11-interval-union',
    title: 'Merge occupied slots',
    summary:
      'Merge unordered pairs of finite numbers [start,end] representing half-open time slots. Return a new sorted list. Merge touching or overlapping slots, ignore zero lengths, reject reversed intervals with RangeError, and do not mutate the input.',
    src: 'export function mergeSlots(slots) { return slots.sort() }\n',
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeSlots } from '../src/index.js'
test('touching and unordered slots',()=>assert.deepEqual(mergeSlots([[4,8],[2,4],[9,10]]),[[2,8],[9,10]]))
test('empty input',()=>assert.deepEqual(mergeSlots([]),[]))`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeSlots } from './src/index.js'
test('nested, negative and frozen',()=>{
 const x=Object.freeze([[10,12],[0,5],[1,2],[3,3],[-2,0],[8,8],[11,15]].map(a=>Object.freeze(a)))
 assert.deepEqual(mergeSlots(x),[[-2,5],[10,15]])
 assert.throws(()=>mergeSlots([[2,1]]),RangeError)
 assert.deepEqual(mergeSlots([[1,1]]),[])
})`
  },
  {
    id: '12-weighted-median',
    title: 'Weighted median',
    summary:
      'Return the smallest value whose cumulative weight reaches at least half the total, sorting by numeric value. Input is a list of [finite value, nonnegative finite weight] pairs. Ignore zero weights, throw RangeError for a negative weight, return null if total weight is zero and never change the input.',
    src: 'export function median(pairs) { return pairs[Math.floor(pairs.length/2)]?.[0] }\n',
    publicTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { median } from '../src/index.js'
test('weights',()=>assert.equal(median([[5,5],[1,1],[10,1]]),5))
test('exact half',()=>assert.equal(median([[2,2],[6,2]]),2))`,
    holdoutTest: `import test from 'node:test'
import assert from 'node:assert/strict'
import { median } from './src/index.js'
test('weights and validation',()=>{
 const p=Object.freeze([[10,.2],[-1,.1],[2,.1],[0,0]].map(a=>Object.freeze(a)))
 assert.equal(median(p),2)
 assert.equal(median([]),null)
 assert.equal(median([[2,0]]),null)
 assert.equal(median([[1,1],[3,2],[1,2]]),1)
 assert.throws(()=>median([[0,4],[1,-1]]),RangeError)
})`
  }
]
