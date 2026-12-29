import type { T } from '../../core/demo.ts'
import type { Dataset } from '../../projects/api.ts'
import { label } from '../../quality/words.ts'

export type SharedFact = {
  id: string
  metric: string
  value: number
  total?: number
  percent?: number
  column?: string
  group?: string
  code?: string
}

const labels: Record<string, [string, string]> = {
  rows: ['Записи', 'Records'],
  answer_count: ['Число записей', 'Record count'],
  answer_distinct: ['Уникальные значения', 'Distinct values'],
  answer_sum: ['Сумма', 'Sum'],
  answer_avg: ['Среднее', 'Average'],
  answer_median: ['Медиана', 'Median'],
  columns: ['Столбцы', 'Columns'],
  complete_rows: ['Полные записи', 'Complete records'],
  duplicate_participants: ['Участники совпадений', 'Matching records'],
  duplicate_repeats: ['Повторы сверх первой записи', 'Repeats after the first'],
  duplicate_groups: ['Группы совпадений', 'Matching groups'],
  repeats: ['Полные повторы', 'Exact repeats'],
  missing: ['Пропуски', 'Missing values'],
  distinct: ['Разных значений среди заполненных', 'Distinct non-missing values'],
  issue_rows: ['Записи с замечанием', 'Records with a finding'],
  shared_issues_by_severity: ['Переданные замечания по критичности', 'Shared issues by severity'],
  shared_issues_by_status: ['Переданные замечания по статусу', 'Shared issues by status'],
  category_rows: ['Записи в группе', 'Group size'],
  changed_rows: ['Затронутые записи', 'Records affected'],
  changed_cells: ['Изменённые ячейки', 'Changed cells'],
  mean: ['Среднее', 'Mean'],
  median: ['Медиана', 'Median'],
  std: ['Стандартное отклонение', 'Standard deviation'],
  q1: ['Первый квартиль', 'First quartile'],
  q3: ['Третий квартиль', 'Third quartile'],
  iqr: ['Межквартильный размах', 'Interquartile range'],
}

function metricName(key: string, t: T): string {
  for (const [p, ru, en] of [
    ['preview_', 'Предпросмотр', 'Preview'],
    ['before_', 'До', 'Before'],
    ['after_', 'После', 'After'],
  ] as const) {
    if (key.startsWith(p)) return t(ru, en) + ' · ' + metricName(key.slice(p.length), t)
  }
  const pair = labels[key]
  return pair ? t(...pair) : key
}

export function factLabel(fact: SharedFact, data: Dataset, t: T, groupNames?: (string | null)[]) {
  const field = fact.column && data.columns[Number(fact.column.slice(7)) - 1]
  const group =
    fact.group === 'other'
      ? t('Остальные', 'Other')
      : fact.group === 'missing'
        ? t('Пропуски', 'Missing')
        : (groupNames?.[Number(fact.group?.slice(6)) - 1] ??
          fact.group?.replace('group_', t('Группа ', 'Group ')))
  const method: Record<string, string> = {
    raw_unique: t('Точные значения без повторов', 'Exact labels without repeats'),
    raw_all: t('Точные значения', 'Exact labels'),
    trim_unique: t('Без крайних пробелов и повторов', 'Trimmed labels without repeats'),
    trim_all: t('Без крайних пробелов', 'Trimmed labels'),
  }
  return [
    field,
    metricName(fact.metric, t),
    group,
    fact.code && (method[fact.code] ?? label(fact.code, t)),
  ]
    .filter(Boolean)
    .join(' · ')
}

// Fact lists can have 100 metrics, each with a value, a total and a percentage.
const options = { maximumSignificantDigits: 12 }
const format = {
  ru: new Intl.NumberFormat('ru-RU', options),
  en: new Intl.NumberFormat('en-US', options),
}
export function factText(fact: SharedFact, data: Dataset, t: T, groupNames?: (string | null)[]) {
  const fmt = t('ru', 'en') === 'ru' ? format.ru.format : format.en.format
  return (
    factLabel(fact, data, t, groupNames) +
    ' · ' +
    fmt(fact.value) +
    (fact.total != null ? t(' из ', ' of ') + fmt(fact.total) : '') +
    (fact.percent != null ? ' · ' + fmt(fact.percent) + ' %' : '')
  )
}
