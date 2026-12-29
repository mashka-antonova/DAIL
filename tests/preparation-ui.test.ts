import assert from 'node:assert/strict'
import test from 'node:test'
import type { Run } from '../src/quality/types.ts'
import { bytes, dimensions, when } from '../src/projects/format.ts'
import { actionId, displayName } from '../src/versions/prepare/fields.ts'
import { suggestionsFor } from '../src/versions/prepare/suggestions.ts'
import { checkPlan } from '../src/versions/prepare/validation.ts'

test('Renames validate final names across the whole plan without changing the table', () => {
  const before = ['price', 'cost', 'id']
  const rename = { kind: 'rename_column', columnId: 'c0', newName: 'cost' } as const
  assert.deepEqual([...checkPlan(before, [rename]).invalidNames], ['cost'])
  const swap = checkPlan(before, [rename, { ...rename, columnId: 'c1', newName: 'price' }])
  assert.equal(swap.invalidNames.size, 0)
  const spaces = '\t\u00a0\u001c'
  assert.deepEqual([...checkPlan(before, [{ ...rename, newName: spaces }]).invalidNames], [spaces])
  assert.equal(displayName(' a b\t'), '␣a b⇥')
  assert.deepEqual(before, ['price', 'cost', 'id'])
})

test('Fill and normalize share a slot. The trim warning only applies to the same column', () => {
  const fill = { kind: 'fill_missing', scope: 'audit', columnId: 'c0', value: '\u202f' } as const
  const trim = { kind: 'trim_text', columnId: 'c1' } as const
  const plan = checkPlan(['A', 'B'], [fill, trim])
  assert.ok(plan.selected.has(actionId({ kind: 'normalize_missing', columnId: 'c0', scope: 'blank' })))
  assert.ok(plan.missingValue)
  assert.equal(plan.trimsMissing, false)
  const revised = checkPlan(
    ['A', 'B'],
    [
      { ...fill, value: '0' },
      { ...trim, columnId: 'c0' },
    ],
  )
  assert.equal(revised.missingValue, false)
  assert.ok(revised.trimsMissing)
})

test('Suggestions keep audit counts, action order and column-specific missing rules', () => {
  const run = {
    data: { rows: 10, columns: ['Channel', 'Store'] },
    findings: [{ code: 'spaces', columns: [0], count: 2 }],
    profiles: [
      { index: 0, missing: 3, space: 1, empty: 2, headerIssues: [] },
      { index: 1, missing: 1, space: 0, empty: 1, headerIssues: [] },
    ],
    settings: { global: { include: ['empty', 'space'] }, overrides: { 1: { include: ['empty'] } } },
  } as unknown as Run
  const result = suggestionsFor(run, 'en')
  assert.deepEqual(
    result.map((x) => x.action),
    [
      { kind: 'trim_text', columnId: 'c0' },
      { kind: 'normalize_missing', columnId: 'c0', scope: 'audit' },
      { kind: 'fill_missing', columnId: 'c1', scope: 'audit', value: '' },
    ],
  )
  assert.equal(result[0]?.detail, 'Cells · 3   /   Will become empty · 1')
  assert.equal(suggestionsFor(run, 'ru')[1]?.detail, 'Пропусков по аудиту · 3 / 10')
})

test('Project summaries keep the original units, grouping and locale after switching languages', () => {
  const table = { columns: ['a', 'b'], rows: 125600 }
  assert.equal(dimensions(table, 'en'), 'Rows 125,600 · Columns 2')
  assert.equal(dimensions(table, 'ru'), 'Строк 125 600 · Столбцов 2')
  assert.equal(bytes(1536, 'ru'), '1,5 КиБ')
  assert.equal(bytes(1536, 'en'), '1.5 KiB')
  const date = '2026-02-01T04:05:00Z'
  for (const lang of ['ru', 'en'] as const) {
    const stamp = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'ru-RU', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
    assert.equal(when(date, lang), stamp.format(new Date(date)))
  }
})
