import type { T } from '../core/demo.ts'
import type { Grain } from './grain.ts'

export const metrics = ['count', 'distinct', 'sum', 'avg', 'median', 'min', 'max', 'rows'] as const
export const periods = ['none', 'day', 'month', 'quarter', 'year'] as const
export const operators = [
  'eq',
  'ne',
  'contains',
  'gt',
  'gte',
  'lt',
  'lte',
  'before',
  'after',
  'empty',
  'filled',
] as const
export type Spec = {
  metric: (typeof metrics)[number]
  measure: string | null
  group: string | null
  period: (typeof periods)[number]
  sort: 'asc' | 'desc' | 'key'
  limit: number
  filters: { column: string; op: (typeof operators)[number]; value: string }[]
}
export const blankSpec: Spec = {
  metric: 'count',
  measure: null,
  group: null,
  period: 'none',
  sort: 'desc',
  limit: 10,
  filters: [],
}
export type Ranking = {
  category: string
  group: string
  limit: number
  listener: string | null
  basis: 'reach' | 'no_listener' | 'explicit' | 'frequency' | 'model'
  measure?: string | null
  explanation?: string
  limitation?: string
  precisionWarning?: boolean
  excluded: number
  groupCount: number
  groups: { label: string; items: { label: string; count: number }[] }[]
}
type Check = {
  total: number
  matched: number
} & (
  | { kind: 'duplicates' | 'coverage' | 'uniqueness'; columns: string[]; distinct: number | null }
  | {
      kind: 'missing_by'
      columns: [string, string]
      distinct: null
      groupCount: number
      truncated: boolean
      groups: {
        label: string | null
        total: number
        missing: number
        pct: number
        truncated: boolean
      }[]
    }
)
export type Result = {
  runId?: string
  insight?: {
    answer: string
    limitation: string
    evidence: string[]
    fallback?: string
  }
  checksOnly?: boolean
  checks?: Check[]
  ranking?: Ranking
  deepening?: { reason: string; fromCheck: number; fromStep: number }
  grain?: Grain
  report?: {
    explanation: string
    limitation: string
    more: { spec: Spec; result: Result }[]
  }
  total: number
  matched: number
  valid: number
  missing: number
  invalid: number
  invalidDates: number
  missingDates: number
  value: number | null
  groupCount: number
  groups: {
    label: string | null
    value: number | null
    count: number
    valid: number
    distinct: number
    truncated?: boolean
  }[]
  distinct: number
  sql: string
  params: unknown[]
  precisionWarning?: boolean
}
export type Entry = {
  id: string
  taskId: string
  question: string
  spec: Spec
  result: Result
  time: string
  previousId: string | null
  source: string
}
export type Draft = Omit<Entry, 'result'> & { result: Result | null; reason: string | null }
export function metricLabel(metric: Spec['metric'], t: T) {
  return {
    count: t('Число записей', 'Record count'),
    distinct: t('Уникальные значения', 'Distinct values'),
    sum: t('Сумма', 'Sum'),
    avg: t('Среднее', 'Average'),
    median: t('Медиана', 'Median'),
    min: t('Минимум', 'Minimum'),
    max: t('Максимум', 'Maximum'),
    rows: t('Показать строки', 'Show rows'),
  }[metric]
}
export function opLabel(op: Spec['filters'][number]['op'], t: T) {
  return {
    eq: t('равно', 'equals'),
    ne: t('не равно', 'not equal to'),
    gt: '>',
    lt: '<',
    gte: '≥',
    lte: '≤',
    empty: t('пусто', 'empty'),
    filled: t('заполнено', 'filled'),
    contains: t('содержит', 'contains'),
    before: t('раньше', 'before'),
    after: t('позже', 'after'),
  }[op]
}
export function periodLabel(period: Spec['period'], t: T) {
  return {
    none: t('Как в таблице', 'As recorded'),
    day: t('По дням', 'Daily'),
    month: t('По месяцам', 'Monthly'),
    quarter: t('По кварталам', 'Quarterly'),
    year: t('По годам', 'Yearly'),
  }[period]
}
