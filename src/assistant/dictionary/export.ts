import type { Language, T } from '../../core/demo.ts'
import type { Grain, GrainField } from '../../analysis/grain.ts'
import type { Dataset } from '../../projects/api.ts'
import { label } from '../../quality/words.ts'
import type { Field } from './model.ts'

function csvCell(value: string | number) {
  const text = String(value)
  // Keep user-authored headers and descriptions literal in spreadsheets.
  return '"' + (/^\s*[=+@\-]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
}

type ExportData = {
  data: Pick<Dataset, 'name' | 'version' | 'columns'>
  fields: Field[]
  profiles: Map<string, GrainField>
  grain?: Grain
  t: T
  lang: Language
}

// Index the labels once instead of searching every key for every field.
function keyLabels(columns: string[], keys: string[][]) {
  const labels = new Map<string, string[]>()
  for (const key of keys) {
    const text = key.map((id) => columns[Number(id.slice(1))]).join(' + ')
    for (const id of key) {
      const existing = labels.get(id)
      if (existing) existing.push(text)
      else labels.set(id, [text])
    }
  }
  return labels
}

export function dictionaryCsv({ data, fields, profiles, grain, t, lang }: ExportData) {
  const labels = keyLabels(data.columns, grain?.keys ?? [])
  const header = [
    t('Таблица', 'Table'),
    t('Версия', 'Version'),
    t('Столбец', 'Column'),
    t('Тип', 'Type'),
    t('Описание', 'Description'),
    t('Статус', 'Status'),
    t('Пустых', 'Empty'),
    t('Разных значений', 'Distinct values'),
    t('Уникальные ключи с этим полем', 'Unique keys containing this column'),
  ]
  const rows = fields.map((field) => {
    const id = field.columnId
    const profile = profiles.get(id)
    const proposed = grain?.ai?.descriptions[id]
    const saved = field.card.description
    const text = saved || proposed || (profile && !profile.fromCard ? profile.description[lang] : '')
    const status = !text
      ? ''
      : saved
        ? t('Сохранено', 'Saved')
        : proposed
          ? t('Предложение ИИ', 'AI suggestion')
          : t('Предложение DAIL', 'DAIL suggestion')
    return [
      data.name,
      data.version,
      field.name,
      label(field.type, t),
      text,
      status,
      profile?.missing ?? '',
      profile?.distinct ?? '',
      labels.get(id)?.join(' | ') ?? '',
    ]
  })
  return [header, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n')
}

export function downloadDictionary(input: ExportData) {
  const { data } = input
  const csv = dictionaryCsv(input)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  link.download = data.name.replace(/\.csv$/i, '') + '-' + data.version + '-dictionary.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
