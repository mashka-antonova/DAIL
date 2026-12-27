import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  assessComparison,
  auditRows,
  groupChannels,
  prepareChannels,
  readCsv,
} from '../src/core/analysis.ts'
import { demoGuide } from '../src/core/demo.ts'
import { missingImpact } from '../src/core/words.ts'
import { translate } from '../src/core/demo.ts'

const raw = readFileSync(new URL('../src/data/coupons_demo.csv', import.meta.url), 'utf8')
const data = readCsv(raw)
const audit = auditRows(data)
const prep = prepareChannels(data.rows, 'trim')
const base = groupChannels(prep)
const vector = (result: typeof base) => result.buckets.map((g) => g.count)

test('V1 retains the original strings, zeros, spaces and record numbers', () => {
  assert.equal(data.fields.length, 5)
  assert.equal(data.rows.length, 8)
  assert.equal(data.rows[1]?.coupon_upc, '0042')
  assert.equal(data.rows[3]?.channel, '')
  assert.equal(data.rows[4]?.channel, ' Касса ')
  assert.ok(Object.isFrozen(data.rows[4]))
  assert.ok(Object.isFrozen(data.rows))
})
test('CSV supports BOM, quotes, delimiters and embedded newlines', () => {
  const header = data.fields.join(',')
  const parsed = readCsv('\uFEFF' + header + '\r\n"1,2",0,"01""4",NA,"Касса\r\n1"\r\n0,0,0012,NULL,  ')
  assert.deepEqual(parsed.rows[0], {
    id: 1,
    household_key: '1,2',
    day: '0',
    coupon_upc: '01"4',
    campaign: 'NA',
    channel: 'Касса\r\n1',
  })
  assert.equal(parsed.rows[1]?.id, 2)
  assert.equal(parsed.rows[1]?.channel, '  ')
  assert.deepEqual(
    auditRows(parsed).missing.flatMap((f) => f.ids),
    [],
  )
  assert.throws(() => readCsv(header + '\na,b,c'))
  assert.throws(() => readCsv(header + '\na,b,c,d,"e'))
})
test('Audit compares all original fields, without the service id', () => {
  assert.deepEqual(
    audit.missing.filter((f) => f.ids.length),
    [{ field: 'channel', ids: [4] }],
  )
  assert.deepEqual(audit.groups, [[2, 3]])
  assert.deepEqual(audit.participants, [2, 3])
  assert.deepEqual(audit.repeats, [3])
  assert.deepEqual(audit.spaces, [5])
  const groups = auditRows(
    readCsv(
      [data.fields.join(','), '1,2,3,4,A', '1,2,3,4,A', '1,2,3,4,A', '1,2,3,4, A', '1,2,3,4, A'].join(
        '\n',
      ),
    ),
  )
  assert.deepEqual(groups.groups, [
    [1, 2, 3],
    [4, 5],
  ])
  assert.deepEqual(groups.repeats, [2, 3, 5])
})
test('Trim operates in the calculation only. Drill-down retains V1 record ids', () => {
  assert.deepEqual(prep.changes, [{ id: 5, before: ' Касса ', after: 'Касса' }])
  assert.deepEqual([prep.distinctBefore, prep.distinctAfter, prep.emptyAfter], [3, 2, 1])
  assert.deepEqual(vector(base), [4, 3, 1])
  assert.deepEqual(
    base.buckets.map((b) => b.ids),
    [[1, 5, 6, 8], [2, 3, 7], [4]],
  )
  assert.equal(assessComparison(base).impact, 'tie')
  assert.match(missingImpact(assessComparison(base), base, translate('ru')), /ничья 4 к 4/)
  const different = groupChannels(prep, audit.repeats)
  assert.deepEqual(vector(different), [4, 2, 1])
  assert.equal(different.total, 7)
  assert.deepEqual(vector(base), [4, 3, 1])
  assert.deepEqual(data, readCsv(raw))
})
test('Replacing the unknown channel changes the answer and audit', () => {
  const changed = readCsv(raw.replace('219,13,0009,8,', '219,13,0009,8,Онлайн'))
  assert.deepEqual(
    auditRows(changed).missing.flatMap((f) => f.ids),
    [],
  )
  const counts = groupChannels(prepareChannels(changed.rows, 'trim'))
  assert.deepEqual(vector(counts), [4, 4, 0])
  const result = assessComparison(counts)
  assert.deepEqual(result, { leader: 'tie', impact: 'none' })
  assert.match(demoGuide.explain(counts, result, 'ru'), /поровну/)
  assert.match(demoGuide.explain(counts, result, 'en'), /tied/)
  assert.doesNotMatch(missingImpact(result, counts, translate('ru')), /ничья/)
})
