import type { Dataset } from '../../projects/api.ts'
import { metricLabel, opLabel, periodLabel, type Spec, type Result } from '../types.ts'
import type { Field } from '../../assistant/Context.tsx'
import type { T } from '../../core/demo.ts'

export function fieldName(data: Dataset, id: string | null) {
  return id ? data.columns[Number(id.slice(1))] : ''
}

export function describe(data: Dataset, spec: Spec, t: T) {
  const name = (key: string | null) => fieldName(data, key)
  return [
    metricLabel(spec.metric, t),
    name(spec.measure),
    spec.group &&
      (spec.period === 'none' ? t('по полю ', 'by ') : periodLabel(spec.period, t) + ' · ') +
        name(spec.group),
    ...spec.filters.map((f) =>
      f.column === spec.measure && f.op === 'filled'
        ? t('без пропусков', 'non-empty values only')
        : [name(f.column), opLabel(f.op, t), f.value].filter(Boolean).join(' '),
    ),
  ]
    .filter(Boolean)
    .join(' · ')
}

function starters(fields: Field[], t: T) {
  const safe = fields.filter((f) => !f.sensitive && f.name.length < 60 && !/[«»]/.test(f.name))
  const kind = (f: Field) => (f.card.semantic === 'unknown' ? f.suggestion : f.card.semantic)
  const get = (kinds: string[]) => safe.find((f) => kinds.includes(kind(f)))
  const metric = get(['monetary_amount']) ?? get(['numeric', 'quantity', 'percentage'])
  const group = get(['category', 'geography', 'boolean']) ?? get(['text'])
  const day = get(['date', 'datetime'])
  const distinct = get(['identifier']) ?? group
  const out: string[] = []
  if (metric && group)
    out.push(
      t(
        'Сумма «' + metric.name + '» по «' + group.name + '»',
        'Sum of «' + metric.name + '» by «' + group.name + '»',
      ),
    )
  if (metric && day)
    out.push(t('Сумма «' + metric.name + '» по месяцам', 'Sum of «' + metric.name + '» by month'))
  if (group)
    out.push(t('Число записей по «' + group.name + '»', 'Record count by «' + group.name + '»'))
  if (metric) out.push(t('Среднее «' + metric.name + '»', 'Average of «' + metric.name + '»'))
  if (distinct)
    out.push(
      t('Уникальные значения «' + distinct.name + '»', 'Unique values of «' + distinct.name + '»'),
    )
  if (!out.length) out.push(t('Сколько строк?', 'How many rows?'))
  return out.slice(0, 4)
}

export function isCalculation(result: Result | null | undefined) {
  return !!result && !result.grain && !result.checksOnly && !result.ranking
}

export function questionExamples(fields: Field[], t: T, previous?: Spec): string[] {
  if (previous && previous.metric !== 'rows') {
    const hints: string[] = []
    if (previous.measure && previous.metric !== 'distinct' && previous.metric !== 'avg')
      hints.push(t('А теперь среднее', 'Now average'))
    if (previous.period !== 'month' && fields.some((f) => f.suggestedRole === 'time'))
      hints.push(t('А теперь по месяцам', 'Now by month'))
    const alternatives = fields.filter(
      (f) => !f.sensitive && f.columnId !== previous.group && f.suggestedRole === 'dimension',
    )
    for (const field of alternatives.slice(0, 2))
      hints.push(t('А теперь по «' + field.name + '»', 'Now by «' + field.name + '»'))
    if (hints.length) return hints
  }
  return [
    t('Что означает одна строка?', 'What does one row represent?'),
    ...starters(fields, t).slice(0, 3),
  ]
}
