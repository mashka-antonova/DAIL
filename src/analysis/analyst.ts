import { locale, type Language } from '../core/demo.ts'
import type { Info } from '../assistant/Codex.tsx'

export type Table = {
  id: string
  name: string
  versionId: number
  rows: number
  columns: string[]
}
export type Dialog = { id: string; title: string; time: string; stale: boolean }
export type Catalog = { tables: Table[]; dialogs: Dialog[] }
export type Conversation = { dialog: Dialog; messages: Message[] }
export type Consent = { token: string; prompt: string; tables: Table[]; model: string; limit: number }
export type ResultId = { dialogId: string; id: string }
export type Action = 'stop' | 'join' | 'extend' | 'finish'

export type Cell = string | number | boolean | null
export type Query = {
  title: string
  sql: string
  reason: string
  columns: string[]
  rows: Cell[][]
  truncated: boolean
  pending?: boolean
  chart: 'bar' | 'line' | 'table' | 'kpi'
  error: string | null
}
export type Link = {
  how: 'INNER' | 'LEFT'
  left: string
  right: string
  leftRows: number
  rightRows: number
  leftUnique: number
  rightUnique: number
  leftBlank: number
  rightBlank: number
  leftMatched: number
  rightMatched: number
  matched: number
  joinedRows: number
  kind: 'one_to_one' | 'one_to_many' | 'many_to_one' | 'many_to_many'
}
export type Message = {
  id: string
  question: string
  time: string
  lang: Language
  stale: boolean
  state: 'running' | 'join' | 'extend' | 'done' | 'error' | 'stopped' | 'clarify'
  phase: 'planning' | 'calculating' | 'reviewing' | 'interpreting'
  calls: number
  limit: number
  model: string
  tables: Table[]
  answer: string
  agreement?: string
  limitations: string[]
  method: string
  next: string[]
  queries: Query[]
  links: Link[]
  error: string | null
  info?: Info
}

// Keep numeric strings as written. A text identifier can have leading zeroes.
export function cellText(lang: Language) {
  const format = new Intl.NumberFormat(locale(lang), { maximumSignificantDigits: 15 })
  return (value: Cell | undefined) => {
    if (value == null) return '—'
    if (typeof value === 'number') return format.format(value)
    if (typeof value === 'boolean') return lang === 'ru' ? (value ? 'Да' : 'Нет') : value ? 'Yes' : 'No'
    return value || (lang === 'ru' ? '(пусто)' : '(blank)')
  }
}

// A small tabular answer can also be plotted. Keep text identifiers as labels
// and never plot positions, dates or foreign keys as if they were measurements.
export function plotFields({ rows, columns, chart }: Query) {
  const indexes = columns.map((_, i) => i)
  const automatic = chart === 'table'
  if (rows.length < 2 || rows.length > (automatic ? 15 : 100) || chart === 'kpi') return
  const dimensions = indexes.filter(
    (i) => (!automatic && i === 0) || rows.some((r) => typeof r[i] === 'string'),
  )
  if (!dimensions.length) return
  const identifier =
    /^(место|ранг|номер|позиция|индекс|код|идентификатор|год|месяц|день|дата|rn|row_number|rank|position|index|place|year|month|day|date)(?:$|_)|(?:^|_)id(?:$|_)|^№/
  const measures = indexes.filter((i) => {
    const name = columns[i]!.trim().replace(/\s+/g, '_')
    return (
      !dimensions.includes(i) &&
      !identifier.test(name.toLowerCase()) &&
      !/(?:ID|Id)$/.test(name) &&
      rows.every((r) => typeof r[i] === 'number')
    )
  })
  if (!measures.length) return
  const preferred = measures.find((i) => /%|дол[яию]|проц|pct|share|percent|rate/iu.test(columns[i]!))
  return { dimensions, measures, preferred: preferred ?? measures[0]! }
}
