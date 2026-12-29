import assert from 'node:assert/strict'
import test from 'node:test'
import type { Grain } from '../src/analysis/grain.ts'
import { fieldSelection, initialGroups, toggle } from '../src/assistant/context/selection.ts'
import { dictionaryCsv } from '../src/assistant/dictionary/export.ts'
import type { Field } from '../src/assistant/dictionary/model.ts'
import { translate } from '../src/core/demo.ts'

function field(index: number, name: string, share = true): Field {
  return {
    columnId: 'c' + index,
    alias: 'column_' + (index + 1),
    type: 'text',
    name,
    original: name,
    suggestion: 'unknown',
    suggestedRole: 'unknown',
    sensitive: false,
    revision: 1,
    card: { label: '', semantic: 'text', description: '', unit: '', role: '', share },
  }
}

test('Preview follows CSV order and only marks permitted descriptions for the selected columns', () => {
  const fields = [field(0, 'Region'), field(1, 'Name'), field(2, 'Code', false), field(3, 'Class')]
  fields[1]!.sensitive = true
  const all = fields.map((f) => f.columnId)
  const chosen = toggle(['c3', 'c1', 'c2', 'c0'], 'c0')
  const { ordered, allowed } = fieldSelection(all, chosen, fields)
  assert.deepEqual(ordered, ['c1', 'c2', 'c3'])
  assert.deepEqual([...allowed], ['c3'])
  assert.deepEqual(chosen, ['c3', 'c1', 'c2'])
  assert.equal(fieldSelection(all, [], fields).allowed.size, 0)
  assert.deepEqual(fieldSelection(all, ['c0']).ordered, ['c0'])
})

test('A request for a plan starts without metrics. Explanations use the current screen.', () => {
  assert.deepEqual(initialGroups('plan', 'quality'), [])
  assert.deepEqual(initialGroups('query', 'analysis'), [])
  assert.deepEqual(initialGroups('explain', 'analysis'), ['answer'])
  assert.deepEqual(initialGroups('explain', 'finding'), ['missing', 'duplicates', 'quality'])
  assert.deepEqual(initialGroups('explain', 'preparation'), ['comparison'])
  assert.deepEqual(initialGroups('explain', 'study'), ['counts'])
})

test('CSV keeps composite key order, protects spreadsheet cells and prefers saved descriptions', () => {
  const fields = [field(0, 'Area'), field(1, 'Office'), field(2, 'Notes')]
  fields[1]!.card.description = '=saved "value"'
  const data = { name: 'test.csv', version: 'V3', columns: fields.map((f) => f.name) }
  const grain: Grain = {
    rows: 4,
    columns: 3,
    missing: 1,
    filledPct: 91.67,
    keys: [['c1', 'c0'], ['c1']],
    pairs: [],
    fields: [],
    hypothesis: { ru: '', en: '' },
    evidence: [],
    ai: {
      hypothesis: '',
      language: 'en',
      evidence: [],
      limitation: '',
      descriptions: { c0: 'City', c1: 'Overwritten' },
    },
  }
  const csv = dictionaryCsv({
    data,
    fields,
    grain,
    profiles: new Map(),
    t: translate('en'),
    lang: 'en',
  })
  assert.deepEqual(csv.split('\r\n').slice(1), [
    '"test.csv";"V3";"Area";"Text";"City";"AI suggestion";"";"";"Office + Area"',
    '"test.csv";"V3";"Office";"Text";"\'=saved ""value""";"Saved";"";"";"Office + Area | Office"',
    '"test.csv";"V3";"Notes";"Text";"";"";"";"";""',
  ])
})
