import type { Cell, Query } from '../../analysis/analyst.ts'

export type Output = Pick<Query, 'columns' | 'displayColumns' | 'rows' | 'truncated'>

// Never align by sort order. Only compare unique text dimensions or scalar
// results. Numeric identifiers require a human choice of matching keys.
export function differences(before: Output, after: Output) {
  if (
    before.truncated ||
    after.truncated ||
    !before.rows.length ||
    !after.rows.length ||
    JSON.stringify(before.columns) !== JSON.stringify(after.columns)
  )
    return
  const rows = [...before.rows, ...after.rows]
  const labels: number[] = []
  const numbers: number[] = []
  before.columns.forEach((name, i) => {
    if (rows.every((row) => typeof row[i] === 'string')) labels.push(i)
    else if (
      rows.every((row) => typeof row[i] === 'number') &&
      !/(?:^|_)(id|key|код|номер|год|year)(?:$|_)/iu.test(name)
    )
      numbers.push(i)
  })
  if (!numbers.length || labels.length + numbers.length !== before.columns.length) return
  const key = (row: Cell[]) => JSON.stringify(labels.map((i) => row[i]))
  const old = new Map(before.rows.map((row) => [key(row), row]))
  if (old.size !== before.rows.length || new Set(after.rows.map(key)).size !== after.rows.length) return
  return after.rows
    .flatMap((row) => {
      const past = old.get(key(row))
      if (!past) return []
      return numbers.flatMap((i) => {
        const from = past[i] as number
        const to = row[i] as number
        if (to === from) return []
        return [
          {
            field: [...labels.map((j) => row[j]), after.displayColumns?.[i] ?? after.columns[i]].join(
              ' · ',
            ),
            from,
            to,
            change: to - from,
          },
        ]
      })
    })
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
}
