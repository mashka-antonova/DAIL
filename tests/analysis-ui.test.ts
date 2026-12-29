import assert from 'node:assert/strict'
import test from 'node:test'
import { translate } from '../src/core/demo.ts'
import { numberFormats } from '../src/analysis/formatNumbers.ts'
import { answerDetails, groupName } from '../src/analysis/manual/answerDetails.ts'
import { questionExamples } from '../src/analysis/manual/fields.ts'
import type { Field } from '../src/assistant/Context.tsx'
import { blankSpec, type Entry } from '../src/analysis/types.ts'
import type { Dataset } from '../src/projects/api.ts'

test('Manual answers retain counts, very small averages and precision across language changes', () => {
  const en = numberFormats('en')
  assert.equal(en.metric(null, false), '—')
  assert.equal(en.metric(-0, false), '0')
  assert.equal(en.metric(1234567890123456, false), '1,234,567,890,123,456')
  assert.equal(en.metric(0.000123456, true), '0.000123')
  assert.equal(en.metric(35.126, true), '35.13')
  assert.equal(en.metric(35.126, false), '35.126')
  assert.equal(numberFormats('ru').metric(35.126, false), '35,126')
  assert.equal(numberFormats('en').metric(35.126, false), '35.126')
})

test('Missing shares and small changes keep different precision rules at 100%', () => {
  const { missingShare, change } = numberFormats('en')
  assert.equal(missingShare(0.999999), '99.9999%')
  assert.equal(missingShare(0.000001), '0.0001%')
  assert.equal(change(0.999999), '100%')
  assert.equal(change(-0.000001), '-0.0001%')
  assert.equal(change(null), '—')
})

test('A group share uses the filtered row count and retains the original label', () => {
  const data = { columns: ['city'] } as Dataset
  const entry = {
    spec: { ...blankSpec, group: 'c0' },
    result: {
      total: 200,
      matched: 80,
      valid: 80,
      value: 80,
      groupCount: 2,
      groups: [
        { label: ' North', value: 60 },
        { label: 'South', value: 20 },
      ],
    },
  } as Entry
  const t = translate('en')
  const details = answerDetails(data, entry, 'en', t)
  assert.equal(details.summary, 'Highest in «␣North» — 60 of 80 (75%).')
  assert.equal(details.total, '80')
  assert.equal(groupName({ label: null }, 'month', t), '∅ No valid date')
})

test('Follow-up suggestions keep useful dimensions in order and skip hidden and active groups', () => {
  const fields = [
    { name: 'revenue', columnId: 'c0', suggestedRole: 'measure' },
    { name: 'customer', columnId: 'c1', suggestedRole: 'dimension', sensitive: true },
    { name: 'city', columnId: 'c2', suggestedRole: 'dimension' },
    { name: 'date', columnId: 'c3', suggestedRole: 'time' },
    { name: 'channel', columnId: 'c4', suggestedRole: 'dimension' },
    { name: 'product', columnId: 'c5', suggestedRole: 'dimension' },
    { name: 'store', columnId: 'c6', suggestedRole: 'dimension' },
  ] as Field[]
  assert.deepEqual(
    questionExamples(fields, translate('en'), {
      ...blankSpec,
      measure: 'c0',
      group: 'c2',
      metric: 'sum',
    }),
    ['Now average', 'Now by month', 'Now by «channel»', 'Now by «product»'],
  )
})
