import assert from 'node:assert/strict'
import test from 'node:test'
import { numericColumns } from '../src/core/alignment.ts'

test('Right alignment only for columns of numeric text, preserving the original values', () => {
  const rows = [
    ['0042', '-1 240,75', '2.2%', '2026-03-01', ' ', '01', '–'],
    ['', '+1.05', '0,5 %', '2026-03-02', '', 'A1', '∅'],
    ['0050', '1\u202f000', '100%', '', '', '02', '12'],
  ]
  const copy = structuredClone(rows)
  assert.deepEqual(numericColumns(rows), [true, true, true, false, false, false, false])
  assert.deepEqual(rows, copy)
  assert.deepEqual(numericColumns([]), [])
})
