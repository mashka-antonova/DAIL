import { useDail } from '../../ui.tsx'
import { cellText, timeline, type Query } from '../analyst.ts'

type Point = { label: string; value: number | null }
type Series = { points: Point[]; title: string }

function Bars({ points, title }: Series) {
  const {
    state: { lang },
  } = useDail()
  const format = cellText(lang)
  const values = points.map((p) => p.value ?? 0)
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
              {value != null && (
                <i
                  className={value < 0 ? 'negative' : undefined}
                  style={{
                    left: scale(Math.min(value, 0) - min) + '%',
                    width: scale(Math.abs(value)) + '%',
                  }}
                />
              )}
              {min < 0 && <span style={{ left: scale(-min) + '%' }} />}
            </div>
            <strong>{format(value)}</strong>
          </div>
        ))}
      </div>
    </figure>
  )
}

function Trend({ points, title, positions }: Series & { positions: number[] }) {
  const {
    state: { lang },
  } = useDail()
  const format = cellText(lang)
  const values = points.flatMap((p) => (p.value == null ? [] : [p.value]))
  const min = Math.min(...values)
  const max = Math.max(...values)
  const x = (i: number) => 6 + 488 * positions[i]!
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
            <path
              d={points
                .map((p, i) =>
                  p.value == null
                    ? ''
                    : (points[i - 1]?.value == null ? 'M' : 'L') + x(i) + ' ' + y(p.value),
                )
                .join(' ')}
              stroke="currentColor"
              fill="none"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            {points.map(
              (p, i) =>
                p.value != null && (
                  <circle
                    key={i}
                    cx={x(i)}
                    cy={y(p.value)}
                    r={points.length > 40 ? 2 : 4}
                    fill="currentColor"
                  >
                    <title>{p.label + ' · ' + format(p.value)}</title>
                  </circle>
                ),
            )}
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
export function chartFor(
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
    value: typeof r[measure] === 'number' ? r[measure] : null,
  }))
  const title = columns[measure] + ' · ' + dimensions.map((i) => columns[i]).join(' / ')
  if (chart === 'line' && dimensions.length === 1) {
    const positions = timeline(rows.map((r) => r[dimensions[0]!]))
    if (positions) return <Trend points={points} title={title} positions={positions} />
  }
  return <Bars points={points} title={title} />
}
