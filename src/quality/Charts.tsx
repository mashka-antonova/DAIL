import { useState, type ReactNode } from 'react'
import { useDail } from '../ui.tsx'
import { locale } from '../core/demo.ts'
import type { Stats } from './types.ts'

export function useNumbers() {
  const { state, t } = useDail()
  const language = locale(state.lang)
  const n = (v: number | null | undefined) =>
    v == null || !Number.isFinite(v) ? '—' : v.toLocaleString(language, { maximumSignificantDigits: 9 })
  const pct = (v: number, total: number) =>
    total > 0
      ? (v / total).toLocaleString(language, {
          style: 'percent',
          maximumFractionDigits: v > 0 && v / total < 0.0001 ? 6 : 2,
        })
      : '—'
  const fraction = (v: number, total: number) => n(v) + ' / ' + n(total) + ' · ' + pct(v, total)
  return { n, pct, fraction, t }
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
  rows: ReactNode[][]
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
      {data ? <Matrix caption={title} labels={labels} rows={rows} numeric={numeric} /> : children}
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
      rows={items.map((i) => [i.name, n(i.value), pct(i.value, total)])}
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
  const rows = names.map((column, i) => [column, ...columns.map((_, j) => n(matrix[i + page]?.[j]))])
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

export function Distribution({
  stats,
  open,
  show,
}: {
  stats: Stats
  open: (i: number) => void
  show: () => void
}) {
  const { t, n, pct } = useNumbers()
  const { min, max, bins, q1, q3, median, lower, upper, outliers } = stats
  const peak = Math.max(1, ...bins.map((b) => b.count))
  const range = (i: number) =>
    '[' + n(bins[i]!.low) + ' … ' + n(bins[i]!.high) + (i === bins.length - 1 ? ']' : ')')
  const axis = t(
    'По горизонтали — интервалы, по вертикали — число записей. Верхняя граница включена только в последний интервал.',
    'Value ranges along the horizontal axis, record counts vertically. Only the last interval includes its upper bound.',
  )
  // Reserve half a marker at each extreme, using the same scale for all marks.
  const pos = (value: number) =>
    max === min ? 0.5 : Math.min(1, Math.max(0, (value - min) / (max - min)))
  const left = (value: number) => `calc(6px + (100% - 12px) * ${pos(value)})`
  const span = (start: number, end: number) => ({
    left: left(start),
    width: `calc((100% - 12px) * ${pos(end) - pos(start)})`,
  })
  const whiskerLow = stats.whiskerMin ?? min,
    whiskerHigh = stats.whiskerMax ?? max
  const points: [[string, number], ...[string, number][]] = [
    [t('Левый ус', 'Left whisker'), whiskerLow],
    ['Q1', q1],
    [t('Медиана', 'Median'), median],
    ['Q3', q3],
    [t('Правый ус', 'Right whisker'), whiskerHigh],
  ]
  return (
    <div className="qp-two">
      <Chart
        title={t('Гистограмма', 'Histogram')}
        axis={axis}
        labels={[t('Интервал', 'Interval'), t('Записей', 'Records'), t('Доля', 'Share')]}
        rows={bins.map((b, i) => [range(i), n(b.count), pct(b.count, stats.n)])}
      >
        <div className="qp-hist">
          {bins.map((b, i) => {
            const title = range(i) + ' · ' + n(b.count) + ' / ' + n(stats.n)
            return (
              <button
                type="button"
                key={i}
                title={title}
                aria-label={title}
                disabled={!b.count}
                onClick={() => open(i)}
              >
                <span style={{ height: (b.count * 100) / peak + '%' }} />
              </button>
            )
          })}
        </div>
        <div className="qp-row caption">
          <span>{n(min)}</span>
          <span>
            {t('Максимум записей в интервале', 'Peak count')} · {n(peak)}
          </span>
          <span>{n(max)}</span>
        </div>
      </Chart>
      <Chart
        title={t('Ящик с усами', 'Box plot')}
        axis={t(
          'В ящике — средние 50 % значений. Черта — медиана. Усы показывают крайние значения внутри границ.',
          'The box covers the middle 50%. The line is the median. Whiskers mark the extremes within the bounds.',
        )}
        labels={[t('Показатель', 'Metric'), t('Значение', 'Value')]}
        rows={[
          ...points.map(([name, value]) => [name, n(value)]),
          [t('Нижняя граница', 'Lower bound'), n(lower)],
          [t('Верхняя граница', 'Upper bound'), n(upper)],
        ]}
      >
        <div
          className="qp-box"
          role="img"
          aria-label={points.map(([name, v]) => name + ' ' + n(v)).join(' · ')}
        >
          <span className="qp-whiskers" style={span(whiskerLow, whiskerHigh)} />
          <span
            className="qp-quartiles"
            title={'Q1 ' + n(q1) + ' · Q3 ' + n(q3)}
            style={span(q1, q3)}
          />
          {points.map(([name, v], i) => (
            <i key={i} data-point={i} title={name + ' · ' + n(v)} style={{ left: left(v) }} />
          ))}
          {stats.outlierExamples?.map((v, i) => (
            <b key={i} title={n(v)} style={{ left: left(v) }} />
          ))}
        </div>
        <div className="qp-row caption">
          <span>{n(min)}</span>
          <strong>
            {t('Медиана', 'Median')} · {n(median)}
          </strong>
          <span>{n(max)}</span>
        </div>
        {lower != null && upper != null ? (
          <button type="button" className="link" disabled={!outliers} onClick={show}>
            {t('За границами', 'Outside bounds')} [{n(lower)} … {n(upper)}] · {n(outliers)}
          </button>
        ) : (
          <p className="caption">
            {t(
              'Границы не определены. Нужно от четырёх наблюдений и ненулевой размах между квартилями.',
              'Bounds require at least four observations and a nonzero interquartile range.',
            )}
          </p>
        )}
        {outliers > 0 && (
          <small className="caption">
            {t('Точки показывают примеры выбросов.', 'Dots show examples of outliers.')}
          </small>
        )}
      </Chart>
    </div>
  )
}
