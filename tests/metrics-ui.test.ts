import assert from 'node:assert/strict'
import test from 'node:test'
import { translate } from '../src/core/demo.ts'
import { formula, display, type Rule } from '../src/tools/metrics/model.ts'
import { differences, type Output } from '../src/tools/replay/differences.ts'

const rule: Rule = {
  name: 'Чистая сумма',
  revision: 2,
  unit: '₽',
  description: '',
  spec: {
    kind: 'sum',
    columnId: 'c1',
    subtract: ['c2', 'c3'],
    filters: [{ columnId: 'c0', op: 'eq', value: 'paid' }],
    groupBy: 'c4',
  },
}

test('A saved definition displays both deductions and preserves column order', () => {
  const text = formula(rule.spec, ['Статус', 'Сумма', 'Скидка', 'Возврат', 'Город'], translate('ru'))
  assert.equal(text, 'Сумма («Сумма» − «Скидка» − «Возврат») · «Статус» = «paid» · по «Город»')
  assert.equal(display('ru', rule).value(null), '—')
  assert.equal(display('ru', rule).delta(11), '+11 ₽')
})
test('Percentages and changes in percentage points are labelled separately', () => {
  const fmt = display('en', {
    ...rule,
    spec: { ...rule.spec, kind: 'share', subtract: [], match: 'yes' },
  })
  assert.equal(fmt.value(61.5), '61.5 %')
  assert.equal(fmt.delta(-2.5), '-2.5 pp')
})
test('Saved queries align comparable groups even if ranking and coverage change', () => {
  const old: Output = {
    columns: ['Region', 'Net'],
    rows: [
      ['A', 30],
      ['B', 20],
    ],
    truncated: false,
  }
  const current: Output = {
    ...old,
    rows: [
      ['B', 40],
      ['A', 20],
      ['C', 10],
    ],
  }
  assert.deepEqual(differences(old, current), [
    { field: 'B · Net', from: 20, to: 40, change: 20 },
    { field: 'A · Net', from: 30, to: 20, change: -10 },
  ])
  assert.equal(differences(old, { ...current, truncated: true }), undefined)
  assert.equal(
    differences(old, {
      ...current,
      rows: [
        ['A', 2],
        ['A', 3],
      ],
    }),
    undefined,
  )
  assert.equal(differences(old, { ...current, columns: ['Region', 'Gross'] }), undefined)
})
