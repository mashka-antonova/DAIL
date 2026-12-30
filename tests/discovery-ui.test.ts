import assert from 'node:assert/strict'
import test from 'node:test'
import { translate } from '../src/core/demo.ts'
import {
  describeFinding,
  evidenceLabel,
  followUp,
  scales,
  type Finding,
} from '../src/tools/discovery/model.ts'

const contrast: Finding = {
  kind: 'average',
  datasetId: 'original',
  dimension: 'Регион',
  measure: 'Прибыль',
  event: '',
  points: [
    { label: 'East', value: 30, size: 12, hits: null, median: 26 },
    { label: 'West', value: -10, size: 14, hits: null, median: -5 },
  ],
  robust: true,
}

test('Positive and negative values grow from a shared zero. Shares always use 0–100%.', () => {
  const scale = scales(contrast)
  assert.equal(scale.zero, '25%')
  assert.deepEqual(scale.bar(-10), { marginLeft: '0%', width: '25%' })
  assert.deepEqual(scale.bar(30), { marginLeft: '25%', width: '75%' })
  const share = scales({
    ...contrast,
    kind: 'missing',
    points: [
      { label: 'West', value: 0.3, size: 10, hits: 3, median: null },
      { label: 'East', value: 0.1, size: 10, hits: 1, median: null },
    ],
  })
  assert.equal(share.bar(0.3).width, '30%')
})

test('The question preserves the actual groups, compared measure and direction across languages', () => {
  const ru = translate('ru')
  const ask = followUp(contrast, 'ru', ru)
  for (const label of ['Регион', 'Прибыль', 'East', 'West']) assert.ok(ask.includes(label))
  const months = { ...contrast, kind: 'monthly' as const, dimension: 'Paid' }
  assert.match(describeFinding(months, ru), /снизилось/)
  assert.match(followUp(months, 'en', translate('en')), /fell.*Paid/)
  const tails: Finding = {
    ...contrast,
    kind: 'tails',
    points: [
      { ...contrast.points[0], label: '0.125' },
      { ...contrast.points[1], label: '4.5' },
    ],
  }
  assert.equal(evidenceLabel(tails, 0, 'ru'), '≤ 0,125')
  assert.equal(evidenceLabel(tails, 1, 'en'), '≥ 4.5')
})
