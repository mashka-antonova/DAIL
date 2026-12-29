import { useMemo, useState, type ReactNode } from 'react'
import { useDail } from '../ui.tsx'
import { numberFormatters } from './numbers.ts'

export function useNumbers() {
  const { state, t } = useDail()
  const formats = useMemo(() => numberFormatters(state.lang), [state.lang])
  return { ...formats, t }
}

export function Matrix({
  labels,
  rows,
  caption,
  numeric = [],
}: {
  labels: string[]
  rows: ReactNode[][]
  caption: string
  numeric?: number[] | 'afterLabel'
}) {
  const align = (index: number) =>
    (numeric === 'afterLabel' ? index > 0 : numeric.includes(index)) ? 'qp-number' : undefined
  return (
    <div className="table-scroll qp-grid" role="region" aria-label={caption} tabIndex={0}>
      <table>
        <thead>
          <tr>
            {labels.map((v, i) => (
              <th key={i} scope="col" className={align(i)}>
                {v}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((v, j) => (
                <td key={j} className={align(j)}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Chart({
  title,
  axis,
  children,
  labels,
  rows,
  numeric = 'afterLabel',
}: {
  title: string
  axis: string
  children: ReactNode
  labels: string[]
  rows: ReactNode[][] | (() => ReactNode[][])
  numeric?: number[] | 'afterLabel'
}) {
  const { t } = useDail()
  const [data, setData] = useState(false)
  return (
    <figure className="qp-chart">
      <figcaption className="qp-row">
        <h3>{title}</h3>
        <button
          type="button"
          className="link"
          aria-label={title + ' · ' + (data ? t('График', 'Chart') : t('Таблица', 'Table'))}
          onClick={() => setData(!data)}
        >
          {data ? t('График', 'Chart') : t('Таблица', 'Table')}
        </button>
      </figcaption>
      <div className="caption">{axis}</div>
      {data ? (
        <Matrix
          caption={title}
          labels={labels}
          rows={typeof rows === 'function' ? rows() : rows}
          numeric={numeric}
        />
      ) : (
        children
      )}
    </figure>
  )
}

type Point = { name: string; value: number; open?: () => void }
export function Bars({
  title,
  axis,
  items,
  total,
  rate = false,
}: {
  title: string
  axis: string
  items: Point[]
  total: number
  rate?: boolean
}) {
  const { n, t, fraction, pct } = useNumbers()
  const max = rate ? Math.max(total, 1) : Math.max(1, ...items.map((i) => i.value))
  return (
    <Chart
      title={title}
      axis={axis}
      labels={[t('Название', 'Name'), t('Число', 'Count'), t('Доля', 'Share')]}
      rows={() => items.map((i) => [i.name, n(i.value), pct(i.value, total)])}
    >
      <div className="qp-bars">
        {items.map(({ name, value, open }, i) => {
          const text = name + ' · ' + fraction(value, total)
          const content = (
            <>
              <span>{name}</span>
              <span className="qp-bar-track">
                <span style={{ width: (100 * value) / max + '%' }} />
              </span>
              <b>{rate ? pct(value, total) : n(value)}</b>
            </>
          )
          return open ? (
            <button
              type="button"
              key={i}
              className="qp-bar"
              title={text}
              aria-label={text}
              onClick={open}
            >
              {content}
            </button>
          ) : (
            <div key={i} className="qp-bar" title={text}>
              {content}
            </div>
          )
        })}
      </div>
    </Chart>
  )
}

export function Pages({
  offset,
  count,
  step,
  move,
}: {
  offset: number
  count: number
  step: number
  move: (v: number) => void
}) {
  const { n, t } = useNumbers()
  if (!count) return <p className="caption">{t('Ничего не найдено.', 'No matches.')}</p>
  return (
    <div className="qp-pages">
      <span>
        {n(offset + 1)}–{n(Math.min(offset + step, count))} {t('из', 'of')} {n(count)}
      </span>
      {count > step && (
        <>
          <button
            type="button"
            className="outline"
            aria-label={t('Предыдущая страница', 'Previous page')}
            disabled={!offset}
            onClick={() => move(Math.max(0, offset - step))}
          >
            ←
          </button>
          <button
            type="button"
            className="outline"
            aria-label={t('Следующая страница', 'Next page')}
            disabled={offset + step >= count}
            onClick={() => move(offset + step)}
          >
            →
          </button>
        </>
      )}
    </div>
  )
}
