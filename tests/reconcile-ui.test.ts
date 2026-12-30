import assert from 'node:assert/strict'
import test from 'node:test'
import { complete, money } from '../src/tools/reconcile/model.ts'

test('Monetary differences keep the sign, eight fractional digits and large integer totals', () => {
  assert.equal(money('-9007199254740993.12345678', 'ru'), '-9 007 199 254 740 993,12345678')
  assert.equal(money('9007199254740993.12345678', 'en'), '9,007,199,254,740,993.12345678')
  assert.equal(money('-0.00000001', 'ru'), '-0,00000001')
  assert.equal(money('0', 'en'), '0')
})

test('Each key component and the amount require distinct columns', () => {
  const valid = { datasetId: 'ledger', versionId: 1, keys: ['c0', 'c1'], amount: 'c2' }
  assert.equal(complete(valid), true)
  assert.equal(complete({ ...valid, amount: 'c0' }), false)
  assert.equal(complete({ ...valid, keys: ['c0', 'c0'] }), false)
  assert.equal(complete({ ...valid, keys: ['c0', ''] }), false)
})
