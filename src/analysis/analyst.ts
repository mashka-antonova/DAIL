import { numberFormats } from './formatNumbers.ts'
import type { PromptRule } from '../tools/metrics/model.ts'
import type { Language } from '../core/demo.ts'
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
export type Conversation = {
  dialog: Dialog
  messages: Message[]
  revision?: string
  fromMessage?: string | null
}

// A response without a matching cursor is a full reload, including after
// switching dialogs. Never append data from a previous dialog or version.
export function mergeConversation(
  previous: Conversation | undefined,
  update: Conversation,
): Conversation {
  const tail = previous?.messages.at(-1)
  if (!previous || !tail || previous.dialog.id !== update.dialog.id || tail.id !== update.fromMessage)
    return update
  const prefix = update.messages[0]?.id === tail.id ? previous.messages.slice(0, -1) : previous.messages
  const old =
    previous.dialog.stale === update.dialog.stale
      ? prefix
      : prefix.map((message) => ({ ...message, stale: update.dialog.stale }))
  return { ...update, messages: update.messages.length ? [...old, ...update.messages] : old }
}
export type Consent = {
  omittedRules?: number
  projectRulesChanged?: boolean
  businessMetrics?: PromptRule[]
  depth: Depth
  token: string
  prompt: string
  tables: Table[]
  model: string
  limit: number
  exampleLimit: number
}
export type ResultId = { dialogId: string; id: string }
export type Action = 'stop' | 'join' | 'extend' | 'finish'

export type Cell = string | number | boolean | null
export type Query = {
  derivedFrom?: number
  title: string
  sql: string
  reason: string
  columns: string[]
  displayColumns?: string[]
  rows: Cell[][]
  truncated: boolean
  pending?: boolean
  sentRows?: number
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
  outputRows?: number
  chainRows?: number
  via?: string
  fanout?: boolean
  repeatedLeft?: boolean
  repeatedRight?: boolean
  kind: 'one_to_one' | 'one_to_many' | 'many_to_one' | 'many_to_many'
}
export type Depth = 'quick' | 'deep'
export type Hypothesis = {
  column: number
  title: string
  status: 'supported' | 'contradicted' | 'insufficient'
  explanation: string
  limitation: string
  queries: number[]
}
export type Recommendation = { action: string; basis: string; risk: string; metric: string }
export type Message = {
  businessMetrics?: PromptRule[]
  depth?: Depth
  overview?: number
  overviewColumn?: number
  hypotheses?: Hypothesis[]
  recommendations?: Recommendation[]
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
  unverifiedNumbers?: boolean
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
  const format = numberFormats(lang).cell
  return (value: Cell | undefined) => {
    if (value == null) return '—'
    if (typeof value === 'number') return format(value)
    if (typeof value === 'boolean') return lang === 'ru' ? (value ? 'Да' : 'Нет') : value ? 'Yes' : 'No'
    return value || (lang === 'ru' ? '(пусто)' : '(blank)')
  }
}

// Respect explicit chart requests and column order. Numeric IDs, positions and
// periods are labels, not measures. A missing value is never treated as zero.
export function plotFields({ rows, columns, chart }: Query) {
  if (rows.length < 2 || rows.length > 100 || chart === 'kpi') return
  const dimensions: number[] = []
  const measures: number[] = []
  const identifiers: number[] = []
  const preferred =
    /%|(?:^|[^\p{L}])(?:дол[яию]|процент[а-я]*|pct|share|percent(?:age)?|rate)(?!\p{L})/iu
  columns.forEach((column, i) => {
    const name = column.trim().replace(/\s+/g, '_')
    if (
      /^(место|ранг|номер|позиция|индекс|rn|row_number|rank|position|index|place)(?:$|_)|^№/iu.test(
        name,
      )
    )
      return
    if (/(?:^|_)(?:код|идентификатор|id)(?:$|_)/iu.test(name) || /(?:ID|Id)$/.test(name)) {
      identifiers.push(i)
      return
    }
    const label =
      /^(год|квартал|месяц|день|дата|неделя|year|quarter|month|day|date|week)(?:$|_)/iu.test(name)
    if (label || (chart !== 'table' && i === 0) || rows.some((r) => typeof r[i] === 'string'))
      dimensions.push(i)
    else if (
      rows.some((r) => typeof r[i] === 'number') &&
      rows.every((r) => r[i] == null || typeof r[i] === 'number')
    )
      measures.push(i)
  })
  if (!dimensions.length && identifiers.length && chart !== 'table') dimensions.push(identifiers[0]!)
  if (!dimensions.length || !measures.length) return
  // Prefer rates only for automatically chosen plots, not an explicit line or bar.
  const rate =
    chart === 'table'
      ? measures.find((i) => preferred.test(columns[i]!.replace(/(\p{Ll})(\p{Lu})/gu, '$1_$2')))
      : undefined
  return { dimensions, measures, preferred: rate ?? measures[0]! }
}

// Labels derived solely from the SQL aliases. Ambiguous names are left alone.
// This is a display helper, never used to rewrite or execute a statement.
export function sqlLegend(sql: string, tables: Table[]) {
  const clean = sql
    .replace(/'(?:''|[^'])*'|--[^\r\n]*|\/\*[\s\S]*?\*\//g, ' ')
    .replace(/"([\w]+)"/g, '$1')
    .toLowerCase()
  const sources = new Map<string, { table: Table; fields: Set<number> }>()
  const aliases = new Map<string, string>()
  for (const match of clean.matchAll(
    /\b(?:from|join)\s+(t(\d+))\b(?:\s+(?:as\s+)?(?!join\b)([a-z_]\w*))?/g,
  )) {
    const [, id, index, alias] = match
    const table = tables[Number(index) - 1]
    if (!id || !table) continue
    sources.set(id, { table, fields: new Set<number>() })
    aliases.set(id, id)
    if (alias && !/^(?:on|left|inner|join|group|order|where|limit|qualify|having)$/.test(alias))
      aliases.set(alias, id)
  }
  for (const match of clean.matchAll(/\b(?:([a-z_]\w*)\s*\.\s*)?c(\d+)\b/g)) {
    const id = match[1]
      ? aliases.get(match[1])
      : sources.size === 1
        ? sources.keys().next().value
        : undefined
    const source = id && sources.get(id)
    const field = Number(match[2])
    if (source && field < source.table.columns.length) source.fields.add(field)
  }
  return [...sources].map(([id, { table, fields }]) => ({ id, table, fields: [...fields] }))
}

// Use actual time intervals, including absent calendar periods. Avoid a
// misleading line when the labels are unordered or not dates or numbers.
export function timeline(labels: (Cell | undefined)[]) {
  const values = labels.map((label) => {
    if (typeof label === 'number') return label
    if (typeof label !== 'string') return NaN
    if (/^\d{4}-\d{2}(?:-|$)/.test(label)) {
      // Date.parse silently moves 31 February into March. Check the calendar
      // date before applying an optional time or UTC offset.
      const date = label.length === 7 ? label + '-01' : label.slice(0, 10)
      const day = Date.parse(date)
      if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) return NaN
      if (label.length <= 10) return day
      if (
        !/^[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?$/i.test(
          label.slice(10),
        )
      )
        return NaN
      const stamp = label.replace(' ', 'T')
      return Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(stamp) ? stamp : stamp + 'Z')
    }
    return /^\d{1,4}$/.test(label) ? Number(label) : NaN
  })
  if (values.length < 2 || !values.every((n, i) => Number.isFinite(n) && (!i || n > values[i - 1]!)))
    return
  const start = values[0]!
  const span = values.at(-1)! - start
  return values.map((n) => (n - start) / span)
}
