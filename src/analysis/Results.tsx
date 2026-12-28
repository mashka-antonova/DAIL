import { useState } from 'react'
import { useDail } from '../ui.tsx'
import { cellText, plotFields, type Query } from './analyst.ts'

function ResultTable({ query }: { query: Query }) {
  const {
    state: { lang },
  } = useDail()
  const format = cellText(lang)
  return (
    <div className="va-scroll" tabIndex={0} role="region" aria-label={query.title}>
      <table>
        <thead>
          <tr>
            {query.columns.map((column, i) => (
              <th
                scope="col"
                key={i}
                className={
                  query.rows.every((r) => typeof r[i] === 'number' || r[i] == null)
                    ? 'va-number'
                    : undefined
                }
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {query.rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td className={typeof cell === 'number' ? 'va-number' : undefined} key={j}>
                  {format(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type Point = { label: string; value: number }
type Series = { points: Point[]; title: string }

function Bars({ points, title }: Series) {
  const {
    state: { lang },
  } = useDail()
  const format = cellText(lang)
  const values = points.map((p) => p.value)
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values)
  const scale = (n: number) => 100 * (n / (max - min || 1))
  return (
    <figure className="va-chart">
      <figcaption>{title}</figcaption>
      <div className="va-bars">
        {points.map(({ label, value }, i) => (
          <div className="va-bar" key={i}>
            <span>{label}</span>
            <div className="va-track" aria-hidden="true">
              <i
                className={value < 0 ? 'negative' : undefined}
                style={{
                  left: scale(Math.min(value, 0) - min) + '%',
                  width: scale(Math.abs(value)) + '%',
                }}
              />
              {min < 0 && <span style={{ left: scale(-min) + '%' }} />}
            </div>
            <strong>{format(value)}</strong>
          </div>
        ))}
      </div>
    </figure>
  )
}

function Trend({ points, title }: Series) {
  const {
    state: { lang },
  } = useDail()
  const format = cellText(lang)
  const values = points.map((p) => p.value)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const x = (i: number) => 6 + (488 * i) / (points.length - 1)
  const y = (n: number) => (min === max ? 76 : 146 - 140 * ((n - min) / (max - min)))
  return (
    <figure className="va-chart">
      <figcaption>{title}</figcaption>
      <div className="va-trend">
        <div className="va-scale">
          {min !== max && <span>{format(max)}</span>}
          <span>{format(min)}</span>
        </div>
        <div>
          <svg viewBox="0 0 500 152" role="img" aria-label={title}>
            {[6, 76, 146].map((y) => (
              <path key={y} d={'M0 ' + y + ' h500'} stroke="currentColor" opacity=".18" />
            ))}
            <polyline
              points={points.map((p, i) => x(i) + ',' + y(p.value)).join(' ')}
              stroke="currentColor"
              fill="none"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            {points.map((p, i) => (
              <circle
                key={i}
                cx={x(i)}
                cy={y(p.value)}
                r={points.length > 40 ? 2 : 4}
                fill="currentColor"
              >
                <title>{p.label + ' · ' + format(p.value)}</title>
              </circle>
            ))}
          </svg>
          <div className="va-endpoints">
            <span>{points[0]?.label}</span>
            <span>{points.at(-1)?.label}</span>
          </div>
        </div>
      </div>
    </figure>
  )
}

// Keep the full table accessible for every graph. Never convert strings to numbers,
// connect missing points, re-sort a ranking or silently drop rows.
function chartFor(
  query: Query,
  format: ReturnType<typeof cellText>,
  dimensions: number[],
  measure?: number,
) {
  const { rows, columns, chart } = query
  const row = rows[0]
  if (rows.length === 1 && row && (chart === 'kpi' || row.every((cell) => typeof cell === 'number'))) {
    return (
      <dl className="va-kpis">
        {row.map((value, i) => (
          <div key={i}>
            <dt>{columns[i]}</dt>
            <dd>{format(value)}</dd>
          </div>
        ))}
      </dl>
    )
  }
  if (measure == null) return null
  const points = rows.map((r) => ({
    label: dimensions.map((i) => format(r[i])).join(' · '),
    value: r[measure] as number,
  }))
  const title = columns[measure] + ' · ' + dimensions.map((i) => columns[i]).join(' / ')
  if (
    chart === 'line' &&
    dimensions.length === 1 &&
    new Set(points.map((p) => p.label)).size === rows.length
  )
    return <Trend points={points} title={title} />
  return <Bars points={points} title={title} />
}

export function Results({ query }: { query: Query }) {
  const { t, state } = useDail()
  const [selected, select] = useState<number>()
  const fields = plotFields(query)
  const measure = selected ?? fields?.preferred
  const chart = chartFor(query, cellText(state.lang), fields?.dimensions ?? [], measure)
  return (
    <section className="va-query">
      <h3>{query.title}</h3>
      {query.reason && <p className="qa-caption">{query.reason}</p>}
      {query.pending ? (
        <p>{t('Расчёт ещё не выполнен.', 'Calculation not yet run.')}</p>
      ) : query.error ? (
        <p className="qa-note">
          {t(
            'Этот расчёт не получился. Его нельзя использовать для выводов.',
            'This calculation failed. It cannot support a conclusion.',
          )}
        </p>
      ) : !query.rows.length ? (
        <p>{t('Подходящих строк нет.', 'No matching rows.')}</p>
      ) : (
        <>
          {fields && fields.measures.length > 1 && (
            <label className="va-controls va-measure">
              {t('Показатель на графике', 'Chart metric')}
              <select value={measure} onChange={(e) => select(Number(e.target.value))}>
                {fields.measures.map((i) => (
                  <option value={i} key={i}>
                    {query.columns[i]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {chart}
          {(!chart || query.chart === 'table') && <ResultTable query={query} />}
        </>
      )}
      {query.truncated && (
        <p className="qa-note">
          {t(
            'Показана только часть результата. Строк в отчёте',
            'Partial result. Rows included in the report',
          )}{' '}
          · {query.rows.length}
        </p>
      )}
      {chart && query.chart !== 'table' && !query.error && !query.pending && (
        <details>
          <summary>
            {t('Данные расчёта', 'Calculation data')} · {query.rows.length}
          </summary>
          <ResultTable query={query} />
        </details>
      )}
      <details>
        <summary>{t('Показать запрос SQL', 'Show SQL query')}</summary>
        <pre dir="ltr">
          <code>{query.sql}</code>
        </pre>
      </details>
    </section>
  )
}
