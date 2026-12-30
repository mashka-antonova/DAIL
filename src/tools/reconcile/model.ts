import type { Language, T } from '../../core/demo.ts'
import type { Dataset } from '../../projects/api.ts'

export type Source = {
  datasetId: string
  versionId: number
  keys: string[]
  amount: string
}
export type Pair = { left: Source; right: Source }
export type Request = { path: string; pair: Pair }
export type Reason = 'missing_key' | 'invalid_amount' | 'left_only' | 'right_only' | 'amount' | 'count'
type Totals = { left: string; right: string; difference: string; invalid: number }

export type Entry = Totals & {
  keys: string[]
  truncated: boolean
  anchor: number
  reason: Reason
  leftCount: number
  rightCount: number
}

export type Result = Totals & {
  matched: number
  repeated: number
  same: number
  issues: number
  reasons: { reason: Reason; count: number; difference: string }[]
  rows: Entry[]
  pageSize: number
}

export type Details = {
  rows: { side: number; record: number; original: string; truncated: boolean; amount: string | null }[]
  pageSize: number
}

export function labels(t: T): Record<Reason, string> {
  return {
    missing_key: t('Нет ключа', 'Missing key'),
    invalid_amount: t('Сумма неизвестна', 'Unknown amount'),
    left_only: t('Только в первой', 'First only'),
    right_only: t('Только во второй', 'Second only'),
    amount: t('Суммы различаются', 'Totals differ'),
    count: t('Суммы равны, число строк разное', 'Equal totals, different row counts'),
  }
}

// Never turn monetary text into a JS number. That can lose cents on large totals.
export function money(value: string, lang: Language) {
  const [whole, fraction] = value.split('.')
  const groups = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'ru' ? '\u00a0' : ',')
  return fraction ? groups + (lang === 'ru' ? ',' : '.') + fraction : groups
}

export function initial(data: Dataset, compound = false): Source {
  const fields = data.columns.map((name, i) => ({ name: name.trim(), id: 'c' + i }))
  const amount = fields.find((c) => /^(amount|total|sum|сумма|итого|выручка|платёж)$/i.test(c.name))
  const key =
    fields.find((c) => /^(id|ключ|номер|код|order[_ ]?id|номер заказа)$/i.test(c.name)) ??
    fields.find((c) => c !== amount)
  return {
    datasetId: data.id,
    versionId: data.versionId,
    keys: compound ? [key?.id ?? '', ''] : [key?.id ?? ''],
    amount: (amount ?? fields.find((c) => c !== key))?.id ?? '',
  }
}

export function complete(source: Source) {
  const fields = [...source.keys, source.amount]
  return fields.every(Boolean) && new Set(fields).size === fields.length
}
