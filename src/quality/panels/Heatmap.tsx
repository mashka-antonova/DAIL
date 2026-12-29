import { useState } from 'react'
import { Chart, Pages, useNumbers } from '../Charts.tsx'

export function Heatmap({
  columns,
  matrix,
  total,
  select,
}: {
  columns: string[]
  matrix: number[][]
  total: number
  select: (a: number, b: number) => void
}) {
  const { t, n, fraction } = useNumbers()
  const [start, scroll] = useState(0)
  const page = Math.min(start, Math.max(0, columns.length - 1))
  const names = columns.slice(page, page + 16)
  const title = t('Совместные пропуски', 'Co-occurring missing values')
  const axis = t(
    'Ячейка показывает число записей с пропусками сразу в обоих столбцах. На диагонали — пропуски одного столбца.',
    'Each cell counts records missing both fields. The diagonal counts records missing one field.',
  )
  const rows = () =>
    names.map((column, i) => [column, ...columns.map((_, j) => n(matrix[i + page]?.[j]))])
  return (
    <>
      <Chart title={title} axis={axis} labels={[t('Столбцы', 'Columns'), ...columns]} rows={rows}>
        <div className="table-scroll qp-heat" role="region" tabIndex={0} aria-label={title}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t('Столбцы', 'Columns')}</th>
                {columns.map((v, i) => (
                  <th scope="col" title={v} key={i}>
                    <span>{v}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {names.map((v, i) => (
                <tr key={i}>
                  <th scope="row" title={v}>
                    <span>{v}</span>
                  </th>
                  {columns.map((c, j) => {
                    const count = matrix[i + page]?.[j] ?? 0
                    const label = v + ' × ' + c + ' · ' + fraction(count, total)
                    return (
                      <td key={j}>
                        <button
                          type="button"
                          title={label}
                          aria-label={label}
                          disabled={!count}
                          style={{
                            background: `color-mix(in srgb,var(--violet) ${count && total ? 10 + 32 * Math.sqrt(count / total) : 0}%,var(--cardx))`,
                          }}
                          onClick={() => select(i + page, j)}
                        >
                          {n(count)}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Chart>
      {columns.length > 16 && <Pages offset={page} count={columns.length} step={16} move={scroll} />}
    </>
  )
}
