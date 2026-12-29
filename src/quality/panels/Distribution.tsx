import { Chart, useNumbers } from '../Charts.tsx'
import type { Stats } from '../types.ts'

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
