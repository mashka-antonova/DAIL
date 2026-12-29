import { numberFormats } from '../formatNumbers.ts'
import type { Language, T } from '../../core/demo.ts'
import type { Dataset } from '../../projects/api.ts'
import { metricLabel, type Entry, type Result, type Spec } from '../types.ts'
import { fieldName } from './fields.ts'

export type Group = Result['groups'][number]
export type Format = (v: number | null) => string

export function field(data: Dataset, id: string | null) {
  return fieldName(data, id) ?? id
}

export function groupName(g: Pick<Group, 'label' | 'truncated'>, period: Spec['period'], t: T) {
  if (g.label === null)
    return period === 'none' ? t('∅ Без значения', '∅ Missing') : t('∅ Без даты', '∅ No valid date')
  return g.label.replace(/^\s+|\s+$/gu, (s) => '␣'.repeat(s.length)) + (g.truncated ? '…' : '')
}

function insight({ spec, result: r }: Entry, t: T, n: Format, ratio: Format) {
  if (!r.matched)
    return !r.total
      ? t('В таблице пока нет записей.', 'There are no records in this table.')
      : t(
          'Подходящих записей нет. Попробуй изменить условия.',
          'No matching records. Try changing the filters.',
        )
  if (r.value === null && spec.metric !== 'rows')
    return t('В выбранных записях нет чисел для расчёта.', 'No usable numbers in the selected records.')
  if (!spec.group) {
    if (spec.metric === 'count' || spec.metric === 'rows')
      return spec.filters.length
        ? t('Доля от всех записей', 'Share of all records') + ' · ' + ratio(r.matched / r.total)
        : t(
            'Каждая строка учтена отдельно, включая повторы.',
            'Every row is counted, including repeats.',
          )
    if (spec.metric === 'distinct')
      return r.valid === 0
        ? t('Все значения пустые.', 'All values are empty.')
        : r.valid === r.distinct
          ? t('Среди заполненных значений нет повторов.', 'All nonempty values are unique.')
          : t('Повторных вхождений сверх первого', 'Occurrences after the first') +
            ' · ' +
            n(r.valid - r.distinct)
    if (r.distinct === 1) return t('Все учтённые числа одинаковы.', 'All included numbers are equal.')
    return t('Разных чисел в расчёте', 'Distinct numbers used') + ' · ' + n(r.distinct)
  }
  // The database puts unresolved group labels last, regardless of the metric.
  const present = r.groups.filter((g) => g.value !== null && g.label !== null)
  const first = present[0]
  if (!first || first.value === null) return ''
  const shown = (g: Group) => {
    const name = groupName(g, spec.period, t)
    return name.length > 58 ? name.slice(0, 55) + '…' : name
  }
  if (spec.period !== 'none' && spec.sort === 'key') {
    const b = present.at(-1)
    if (!b || first === b || b.value === null) return ''
    const change = b.value - first.value
    const relative =
      first.value > 0 && Number.isFinite(change / first.value)
        ? ' (' + ratio(change / first.value) + ')'
        : ''
    const delta =
      change === 0
        ? t('Значение не изменилось.', 'The value stayed the same.')
        : t('Изменение', 'Change') + ' ' + (change > 0 ? '+' : '') + n(change) + relative + '.'
    const scope =
      r.groups.length < r.groupCount
        ? t('Среди показанных периодов · ', 'Within displayed periods · ')
        : ''
    return (
      scope +
      shown(first) +
      ' → ' +
      shown(b) +
      ' · ' +
      n(first.value) +
      ' → ' +
      n(b.value) +
      '. ' +
      delta
    )
  }
  if (spec.sort === 'key') return ''
  const top = spec.sort === 'desc'
  const leaders = present.filter((g) => g.value === first.value)
  const names = leaders
    .slice(0, 2)
    .map((g) => '«' + shown(g) + '»')
    .join(t(' и ', ' and '))
  const extra = leaders.length > 2 ? t(' и ещё ', ' and ') + n(leaders.length - 2) + t('', ' more') : ''
  const rank = top ? t('Максимум', 'Highest') : t('Минимум', 'Lowest')
  if (leaders.length > 1)
    return (
      rank +
      t(' у нескольких групп. ', ' is tied. ') +
      names +
      extra +
      t(' — по ', ' · ') +
      n(first.value) +
      '.'
    )
  const lead = rank + t(' у группы ', ' in ') + names + ' — ' + n(first.value)
  if (spec.metric === 'count')
    return lead + t(' из ', ' of ') + n(r.matched) + ' (' + ratio(first.value / r.matched) + ').'
  const next = present[1]
  if (!next || next.value === null) return lead + '.'
  const gap = n(Math.abs(first.value - next.value))
  const difference = top
    ? t(' Это на ' + gap + ' больше, чем в группе ', ' That is ' + gap + ' more than in ')
    : t(' Это на ' + gap + ' меньше, чем в группе ', ' That is ' + gap + ' less than in ')
  return lead + '.' + difference + '«' + shown(next) + '».'
}

export function answerDetails(data: Dataset, entry: Entry, lang: Language, t: T) {
  const { spec, result: r } = entry
  const formats = numberFormats(lang)
  const average = spec.metric === 'avg' || spec.metric === 'median'
  const n: Format = (value) => formats.metric(value, average)
  const summary = insight(entry, t, n, formats.change)
  const rows = spec.metric === 'rows'
  const total = n(rows ? r.matched : r.value)
  const title = rows
    ? t('Найдено записей', 'Records found')
    : [metricLabel(spec.metric, t), field(data, spec.measure)].filter(Boolean).join(' · ')
  const scope = [
    spec.filters.length > 0
      ? t('Отобрано записей', 'Matching records') +
        ' · ' +
        n(r.matched) +
        t(' из ', ' of ') +
        n(r.total)
      : spec.measure && t('Всего записей', 'Total records') + ' · ' + n(r.total),
    spec.measure && r.valid !== r.matched && t('В расчёте', 'Used') + ' · ' + n(r.valid),
  ]
    .filter(Boolean)
    .join(' · ')
  return { n, summary, total, title, scope }
}
