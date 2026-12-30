import type { Language, T } from '../../core/demo.ts'
import { numberFormats } from '../../analysis/formatNumbers.ts'

export type Source = {
  datasetId: string
  versionId: number
  rows: number
  sample: number
  examined: number
  used: string[]
  matches: number
}

type Point = {
  label: string
  value: number
  size: number
  hits: number | null
  median: number | null
}

export type Finding = {
  datasetId: string
  kind: 'average' | 'monthly' | 'tails' | 'missing' | 'share' | 'concentration'
  fraction?: number
  withoutMax?: number | null
  dimension: string
  measure: string
  event: string
  points: [Point, Point]
  robust: boolean
}

export type Results = { sources: Source[]; findings: Finding[] }

export function describeFinding(f: Finding, t: T) {
  const x = '«' + f.dimension + '»'
  const y = '«' + f.measure + '»'
  const up = f.points[1].value > f.points[0].value
  switch (f.kind) {
    case 'concentration':
      return t(
        `Заметная доля суммы ${y} сосредоточена в отдельных строках`,
        `A few rows account for a large share of ${y}`,
      )
    case 'monthly':
      return up
        ? t(`Среднее ${y} выросло за месяц`, `Average ${y} rose month over month`)
        : t(`Среднее ${y} снизилось за месяц`, `Average ${y} fell month over month`)
    case 'tails':
      return t(`Среднее ${y} при низких и высоких значениях ${x}`, `Average ${y} for low and high ${x}`)
    case 'missing':
      return t(`Доля пропусков в ${y} по группам ${x}`, `Missing ${y} by ${x}`)
    case 'share':
      return t(
        `Доля значения «${f.event}» в ${y} по группам ${x}`,
        `Share of “${f.event}” in ${y} by ${x}`,
      )
    case 'average':
      return t(`Среднее ${y} по группам ${x}`, `Average ${y} by ${x}`)
  }
}

export function evidenceLabel(f: Finding, i: 0 | 1, lang: Language) {
  const label = f.points[i].label
  if (f.kind === 'concentration') {
    return lang === 'ru'
      ? i === 0
        ? 'Крупнейшие значения'
        : 'Остальные'
      : i === 0
        ? 'Largest values'
        : 'Remaining values'
  }
  return f.kind === 'tails' ? (i === 0 ? '≤ ' : '≥ ') + numberFormats(lang).cell(Number(label)) : label
}

export function followUp(f: Finding, lang: Language, t: T) {
  if (f.kind === 'concentration') {
    return (
      describeFinding(f, t) +
      '. ' +
      t(
        'Проверь, уместно ли складывать эти значения. Какая доля приходится на десять процентов крупнейших строк? Проверь повторы и проверь, сохраняется ли вывод без максимума.',
        'Does it make sense to sum these values? What share comes from the top ten percent of rows? Check duplicates and sensitivity to the largest value.',
      )
    )
  }
  const groups = [evidenceLabel(f, 0, lang), evidenceLabel(f, 1, lang)]
    .map((label) => '«' + label + '»')
    .join(', ')
  const source = f.kind === 'monthly' ? ' · ' + f.dimension : ''
  const subject = describeFinding(f, t) + source + ' (' + groups + ').'
  return (
    subject +
    ' ' +
    t(
      'Перепроверь эту разницу на всей таблице. Сравни размеры групп, учти пропуски и возможное влияние состава. Какие объяснения поддерживают данные?',
      'Recheck this gap across the entire table. Compare group sizes, missing data and possible mix effects. Which explanations do the data support?',
    )
  )
}

// A shared baseline keeps signs and relative magnitudes visible with refunds or losses.
export function scales(f: Finding) {
  const values = f.points.map((point) => point.value)
  const min = Math.min(0, ...values)
  const max = f.points[0].hits == null ? Math.max(0, ...values) : 1
  const toPct = (value: number) => (100 * value) / (max - min || 1) + '%'
  return {
    zero: toPct(-min),
    bar: (value: number) => ({
      marginLeft: toPct(Math.min(0, value) - min),
      width: toPct(Math.abs(value)),
    }),
  }
}
