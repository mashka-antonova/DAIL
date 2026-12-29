import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cellText,
  plotFields,
  sqlLegend,
  timeline,
  mergeConversation,
  type Conversation,
  type Message,
  type Query,
} from '../src/analysis/analyst.ts'

test('A status update replaces the pending answer, keeps history and signals stale versions', () => {
  const dialog = { id: 'd1', title: 'Question', time: 'now', stale: false }
  const first = { id: 'm1', stale: false, state: 'done' } as Message
  const pending = { id: 'm2', stale: false, state: 'running' } as Message
  const old = { dialog, messages: [first, pending] }
  const noChanges = { dialog, messages: [], fromMessage: 'm2' }
  assert.equal(mergeConversation(old, noChanges).messages, old.messages)
  const finished: Message = { ...pending, state: 'done', answer: 'verified' }
  const done = mergeConversation(old, { ...noChanges, messages: [finished] })
  assert.deepEqual(done.messages, [first, finished])
  const next = { ...pending, id: 'm3' }
  const added = mergeConversation(done, { ...noChanges, messages: [next] })
  assert.deepEqual(added.messages, [first, finished, next])
  const stale = mergeConversation(added, {
    ...noChanges,
    fromMessage: 'm3',
    dialog: { ...dialog, stale: true },
  })
  assert.ok(stale.messages.every((m) => m.stale))
  assert.ok(added.messages.every((m) => !m.stale))
  const other: Conversation = { ...noChanges, dialog: { ...dialog, id: 'd2' } }
  assert.equal(mergeConversation(old, other), other)
  assert.equal(mergeConversation(done, old), old)
})

function query(chart: Query['chart'], columns: string[], rows: Query['rows']): Query {
  return { chart, columns, rows, title: '', sql: '', reason: '', truncated: false, error: null }
}

test('A requested time series stays on its first metric even with missing values', () => {
  const sample = query(
    'line',
    ['month', 'gross', 'share'],
    [
      ['2024-01', 125, 0.1],
      ['2024-02', null, 0.2],
      ['2024-10', 100, 0.4],
    ],
  )
  assert.deepEqual(plotFields(sample), { dimensions: [0], measures: [1, 2], preferred: 1 })
  const axis = timeline(sample.rows.map((row) => row[0]))
  assert.ok(axis)
  assert.ok(axis[1]! > 0.11 && axis[1]! < 0.12)
  assert.equal(axis[0], 0)
  assert.equal(axis[2], 1)
  assert.equal(timeline(['2024-02', '2024-01']), undefined)
  assert.equal(timeline(['2024-01', '2024-01']), undefined)
  assert.equal(timeline([2024, null, 2025]), undefined)
  assert.equal(timeline(['2026-02-01', '2026-02-31', '2026-04-01']), undefined)
  assert.equal(timeline(['2025-02-29', '2025-03-02']), undefined)
  assert.deepEqual(timeline(['2024-02-28', '2024-02-29', '2024-03-01']), [0, 0.5, 1])
  assert.deepEqual(
    timeline(['2026-05-01', '2026-05-01 12:00', '2026-05-02T03:00:00+03:00']),
    [0, 0.5, 1],
  )
})

test('A rate in an automatic chart is a metric, not part of an unrelated word', () => {
  for (const column of ['conversion_rate', 'conversionRate', 'Доля визитов', 'Процентов']) {
    const sample = query(
      'table',
      ['month', 'corporate_sales', column],
      [
        ['Jan', 120, 0.12],
        ['Feb', 119, 0.15],
      ],
    )
    assert.equal(plotFields(sample)?.preferred, 2)
  }
})

test('Longer tables can be plotted without treating ranks, ids or numeric periods as metrics', () => {
  const sample = query(
    'table',
    ['год', 'квартал', 'место', 'order_id', 'заказы', 'Доля, %'],
    Array.from({ length: 18 }, (_, i) => [2019 + Math.floor(i / 4), (i % 4) + 1, 1, 'ref' + i, 41, 5]),
  )
  assert.deepEqual(plotFields(sample), { dimensions: [0, 1], measures: [4, 5], preferred: 5 })
  assert.equal(
    plotFields(
      query(
        'table',
        ['state', 'id', 'payment'],
        [
          ['SP', 1, null],
          ['RJ', 2, null],
        ],
      ),
    ),
    undefined,
  )
  assert.equal(cellText('en')(Number.MAX_SAFE_INTEGER), '9,007,199,254,740,991')
  assert.equal(cellText('ru')('00013'), '00013')
})

test('Result source labels only show known fields from the actual query', () => {
  const tables = ['orders', 'items', 'payments', 'reviews'].map((name) => ({
    id: name,
    name,
    columns: ['order_id', 'value', 'kind'],
    versionId: 1,
    rows: 30,
  }))
  const sql =
    "SELECT o.c1, p.c2, 'from t4 c2' FROM t1 AS o JOIN t2 i ON o.c0=i.c0 LEFT JOIN t3 p ON i.c0=p.c0 -- from t4"
  const fields = sqlLegend(sql, tables)
  assert.deepEqual(
    fields.map(({ id, fields }) => [id, fields]),
    [
      ['t1', [1, 0]],
      ['t2', [0]],
      ['t3', [2, 0]],
    ],
  )
  assert.deepEqual(sqlLegend('SELECT c1, sum(num(c2)) FROM t2 GROUP BY c1', tables)[0]?.fields, [1, 2])
  assert.deepEqual(
    sqlLegend('SELECT count(*) FROM t1 JOIN t2 ON t1.c0=t2.c0', tables).map((item) => item.id),
    ['t1', 't2'],
  )
})
