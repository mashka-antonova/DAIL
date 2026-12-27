import { parse } from 'csv-parse/browser/esm/sync'

export const fields = ['household_key', 'day', 'coupon_upc', 'campaign', 'channel'] as const
export type Field = (typeof fields)[number]
export type Row = Readonly<Record<Field, string> & { id: number }>
export type Dataset = { readonly fields: readonly Field[]; readonly rows: readonly Row[] }
export type Method = 'trim' | 'raw'

export const checkout = 'Касса'
export const online = 'Онлайн'

// A record number counts parsed records, including quoted multiline fields.
export function readCsv(csv: string): Dataset {
  const [header, ...records]: string[][] = parse(csv, {
    bom: true,
    delimiter: ',',
    quote: '"',
    cast: false,
    trim: false,
    relax_column_count: false,
  })
  if (!header || header.length !== fields.length || fields.some((key, i) => header[i] !== key)) {
    throw new Error('Invalid coupons_demo.csv header')
  }
  const rows = records.map((values, i) => {
    const cells = Object.fromEntries(fields.map((key, index) => [key, values[index]])) as Record<
      Field,
      string
    >
    return Object.freeze({ id: i + 1, ...cells })
  })
  return Object.freeze({ fields: Object.freeze([...fields]), rows: Object.freeze(rows) })
}

export function auditRows(data: Dataset) {
  const missing = data.fields.map((field) => ({
    field,
    ids: data.rows.filter((row) => row[field] === '').map((row) => row.id),
  }))
  const tuples = new Map<string, number[]>()
  const spaces: number[] = []
  for (const row of data.rows) {
    // JSON preserves cell boundaries and literal spaces. The service id is excluded.
    const key = JSON.stringify(data.fields.map((field) => row[field]))
    const group = tuples.get(key)
    if (group) group.push(row.id)
    else tuples.set(key, [row.id])
    if (row.channel !== row.channel.trim()) spaces.push(row.id)
  }
  const groups = [...tuples.values()].filter((ids) => ids.length > 1)
  const participants = groups.flat()
  const repeats = groups.flatMap((ids) => ids.slice(1))
  return { missing, groups, participants, repeats, spaces, total: data.rows.length }
}
export type Audit = ReturnType<typeof auditRows>

export function prepareChannels(rows: readonly Row[], method: Method) {
  const channels = rows.map(({ id, channel }) => ({
    id,
    before: channel,
    after: method === 'trim' ? channel.trim() : channel,
  }))
  return {
    method,
    channels,
    changes: channels.filter((cell) => cell.before !== cell.after),
    distinctBefore: new Set(channels.map((c) => c.before).filter(Boolean)).size,
    distinctAfter: new Set(channels.map((c) => c.after).filter(Boolean)).size,
    emptyBefore: channels.filter((c) => !c.before).length,
    emptyAfter: channels.filter((c) => !c.after).length,
  }
}
export type Preparation = ReturnType<typeof prepareChannels>

export function groupChannels(prepared: Preparation, omitIds: readonly number[] = []) {
  const excluded = new Set(omitIds)
  const groups = new Map<string, number[]>([
    [checkout, []],
    [online, []],
  ])
  const unknown: number[] = []
  for (const { id, after } of prepared.channels) {
    if (excluded.has(id)) continue
    if (!after) unknown.push(id)
    else if (groups.has(after)) groups.get(after)!.push(id)
    else groups.set(after, [id])
  }
  // Even an empty category stays visible with a zero and no drill-down.
  groups.set('', unknown)
  const buckets = Array.from(groups, ([value, ids]) => ({ value, ids, count: ids.length }))
  const total = buckets.reduce((sum, group) => sum + group.count, 0)
  return { buckets, total, omitted: [...excluded], method: prepared.method }
}
export type Comparison = ReturnType<typeof groupChannels>

export function assessComparison(comparison: Comparison) {
  const count = (value: string) => comparison.buckets.find((group) => group.value === value)!.count
  const difference = count(checkout) - count(online)
  const unknown = count('')
  const leader = difference === 0 ? 'tie' : difference > 0 ? 'checkout' : 'online'
  const impact = !unknown
    ? 'none'
    : Math.abs(difference) === unknown
      ? 'tie'
      : Math.abs(difference) > unknown
        ? 'stable'
        : 'change'
  return { leader, impact } as const
}
export type Assessment = ReturnType<typeof assessComparison>
