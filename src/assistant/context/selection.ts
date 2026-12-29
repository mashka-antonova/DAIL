import type { Field } from '../dictionary/model.ts'

export const groupLabels = {
  answer: ['Сводка текущего ответа без названий групп', 'Current answer without group labels'],
  size: ['Размер таблицы', 'Table size'],
  missing: ['Сводка пропусков', 'Missing values'],
  duplicates: ['Сводка совпадений', 'Duplicates'],
  quality: ['Уникальность, форматы, аномалии и правила', 'Uniqueness, formats, outliers and rules'],
  statistics: ['Описательная статистика', 'Descriptive statistics'],
  counts: ['Частоты групп из исследования', 'Group counts from this study'],
  comparison: ['Подготовка и сравнение версий', 'Preparation and version comparison'],
} as const
export type Group = keyof typeof groupLabels

export function initialGroups(purpose: 'plan' | 'query' | 'explain', section: string): Group[] {
  if (purpose === 'plan' || purpose === 'query') return []
  if (section === 'analysis') return ['answer']
  if (section === 'quality' || section === 'finding') return ['missing', 'duplicates', 'quality']
  if (section === 'preparation' || section === 'comparison') return ['comparison']
  if (section === 'study') return ['counts']
  return []
}

export function toggle<T>(items: T[], value: T) {
  return items.includes(value) ? items.filter((v) => v !== value) : [...items, value]
}

// The preview and the approved request must keep the original column order,
// even after a user clears the selection and re-selects fields in reverse.
export function fieldSelection(all: string[], columns: string[], fields: Field[] = []) {
  const selected = new Set(columns)
  const ordered = all.filter((id) => selected.has(id))
  const allowed = new Set<string>()
  for (const field of fields) {
    if (field.card.share && !field.sensitive && selected.has(field.columnId)) {
      allowed.add(field.columnId)
    }
  }
  return { ordered, selected, allowed }
}
