import assert from 'node:assert/strict'
import test from 'node:test'
import { byColumn, indexAnomalies, reviewList } from '../src/quality/findings.ts'
import { numberFormatters } from '../src/quality/numbers.ts'
import type { Finding } from '../src/quality/types.ts'

const findings: Finding[] = [
  {
    id: 'a',
    severity: 'warning',
    columns: [2, 0],
    code: 'rare',
    count: 2,
    total: 10,
    status: 'review',
  },
  { id: 'b', severity: 'error', columns: [0], code: 'mixed', count: 1, total: 10, status: 'review' },
  {
    id: 'c',
    severity: 'observation',
    columns: [2, 2],
    code: 'rare',
    count: 9,
    total: 10,
    status: 'accepted',
  },
  {
    id: 'd',
    severity: 'warning',
    columns: [0],
    code: 'zero',
    count: 4,
    total: 10,
    status: 'confirmed',
  },
  { id: 'e', severity: 'warning', columns: [], code: 'exact', count: 2, total: 10, status: 'review' },
]

test('Column profiles count a multi-field finding once per referenced column', () => {
  const groups = byColumn(findings)
  assert.deepEqual(
    groups.get(0)?.map((f) => f.id),
    ['a', 'b', 'd'],
  )
  assert.deepEqual(
    groups.get(2)?.map((f) => f.id),
    ['a', 'c'],
  )
  assert.equal(groups.has(1), false)
  assert.equal(byColumn([]).size, 0)
})

test('Anomalies keep the first matching issue of the primary column and all relevant links', () => {
  const { items, counts } = indexAnomalies(findings)
  assert.deepEqual(
    items.map((f) => f.id),
    ['a', 'c', 'd'],
  )
  assert.equal(counts.get(2)?.get('rare')?.id, 'a')
  assert.equal(counts.get(0)?.has('rare'), false)
  assert.equal(counts.get(0)?.get('zero')?.count, 4)
})

test('Issue filters keep global totals, counts for current status and stable severity ordering', () => {
  const { list, byLevel, filtered, byStatus } = reviewList(findings, 'warning', 'review')
  assert.deepEqual(byLevel, { warning: 3, error: 1, observation: 1 })
  assert.deepEqual(filtered, { warning: 2, error: 1, observation: 0 })
  assert.equal(byStatus.review, 3)
  assert.equal(byStatus.accepted, 1)
  assert.deepEqual(
    list.map((f) => f.id),
    ['a', 'e'],
  )
  assert.deepEqual(
    reviewList(findings, '', '').list.map((f) => f.id),
    ['b', 'd', 'a', 'e', 'c'],
  )
  assert.deepEqual(
    findings.map((f) => f.id),
    ['a', 'b', 'c', 'd', 'e'],
  )
})

test('Audit numbers keep precision, tiny percentages, empty samples and both locales', () => {
  for (const [lang, locale] of [
    ['ru', 'ru-RU'],
    ['en', 'en-US'],
  ] as const) {
    const { n, pct, fraction } = numberFormatters(lang)
    assert.equal(n(null), '—')
    assert.equal(n(Number.NaN), '—')
    assert.equal(pct(0, 0), '—')
    assert.equal(
      n(-123456789.123),
      (-123456789.123).toLocaleString(locale, { maximumSignificantDigits: 9 }),
    )
    for (const [v, total, digits] of [
      [1, 1_000_000, 6],
      [1, 10_000, 2],
      [9, 17, 2],
      [0, 2, 2],
    ] as const) {
      const expected = (v / total).toLocaleString(locale, {
        style: 'percent',
        maximumFractionDigits: digits,
      })
      assert.equal(pct(v, total), expected)
      assert.equal(
        fraction(v, total),
        v.toLocaleString(locale) + ' / ' + total.toLocaleString(locale) + ' · ' + expected,
      )
    }
  }
})
