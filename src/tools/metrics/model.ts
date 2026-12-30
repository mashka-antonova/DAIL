import type { Language, T } from '../../core/demo.ts'
import { numberFormats } from '../../analysis/formatNumbers.ts'

export type Condition = {
  columnId: string
  op: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte'
  value: string
}
export type Kind = 'count' | 'distinct' | 'sum' | 'avg' | 'share' | 'ratio'
export type Spec = {
  kind: Kind
  columnId?: string
  subtract: string[]
  denominatorId?: string
  match?: string
  groupBy?: string
  filters: Condition[]
}
export type Rule = { name: string; revision: number; description: string; unit: string; spec: Spec }
export type PromptRule = Rule & { table: string }
export type Metric = Rule & {
  labels: Record<string, string>
  share: boolean
  datasetId: string
  versionId: number
  id: string
  time: string
}
export type Point = {
  numerator: number | null
  denominator: number | null
  versionId: number
  rows: number
  used: number
  missing: number
  invalid: number
  value: number | null
  missingExamples: number[]
  invalidExamples: number[]
  leader: string | null
  tie: boolean
}
export type Scenario = Pick<Point, 'value' | 'leader' | 'tie'> & {
  kind: 'alternative' | 'knownGroups' | 'trim' | 'dropMax' | 'deduplicate' | 'fillMedian' | 'fillZero'
  delta: number | null
  leaderChanged: boolean | null
  affected: number
  examples: number[]
}
export type Group = {
  label: string | null
  value: number | null
  previous: number | null
  delta: number | null
  rows: number
  used: number
  previousRows: number
  previousUsed: number
}
export type Result = {
  drivers: { volume: number; average: number } | { within: number; mix: number } | null
  current: Point
  previous: Point | null
  delta: number | null
  relative: number | null
  groups: Group[]
  groupCount: number
  groupsLimited: boolean
  precisionWarning: boolean
  tests: Scenario[]
}

export const operations = { eq: '=', ne: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤' }
export const kinds = (t: T) => ({
  sum: t('Сумма', 'Sum'),
  avg: t('Среднее', 'Average'),
  count: t('Число строк', 'Row count'),
  distinct: t('Уникальные значения', 'Distinct values'),
  share: t('Доля значения', 'Share of a value'),
  ratio: t('Отношение сумм', 'Ratio of totals'),
})
export function percent(kind: Kind) {
  return kind === 'share' || kind === 'ratio'
}
export function formula(spec: Spec, columns: string[], t: T) {
  const field = (id: string) => '«' + (columns[Number(id.slice(1))] || id) + '»'
  const first = spec.columnId ? field(spec.columnId) : ''
  const term = [first, ...spec.subtract.map(field)].join(' − ')
  const parts = [
    spec.kind === 'share'
      ? t('Доля', 'Share') +
        ' (' +
        first +
        ' = «' +
        spec.match +
        '») ' +
        t('среди заполненных', 'among nonempty values')
      : spec.kind === 'ratio'
        ? '100 × Σ' + first + ' / Σ' + field(spec.denominatorId!)
        : kinds(t)[spec.kind] + (term ? ' (' + term + ')' : ''),
  ]
  if (spec.filters.length)
    parts.push(
      spec.filters
        .map((f) => field(f.columnId) + ' ' + operations[f.op] + ' «' + f.value + '»')
        .join(t(' и ', ' and ')),
    )
  if (spec.groupBy) parts.push(t('по ', 'by ') + field(spec.groupBy))
  return parts.join(' · ')
}

export function display(lang: Language, rule: Rule) {
  const fmt = numberFormats(lang)
  const isPercent = percent(rule.spec.kind)
  const unit = isPercent ? '%' : rule.unit
  const difference = isPercent ? (lang === 'ru' ? 'п. п.' : 'pp') : unit
  const show = (value: number | null, change = false) => {
    if (value === null) return '—'
    const suffix = change ? difference : unit
    return (change && value > 0 ? '+' : '') + fmt.metric(value, true) + (suffix ? ' ' + suffix : '')
  }
  return { value: (v: number | null) => show(v), delta: (v: number | null) => show(v, true) }
}
