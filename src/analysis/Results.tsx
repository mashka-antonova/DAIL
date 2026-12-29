import { useState } from 'react'
import { useDail } from '../ui.tsx'
import type { T } from '../core/demo.ts'
import { cellText, plotFields, sqlLegend, timeline, type Query, type Table } from './analyst.ts'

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
                <td
                  className={typeof cell === 'number' || cell == null ? 'va-number' : undefined}
                  key={j}
                >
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
    value: typeof r[measure] === 'number' ? r[measure] : null,
  }))
  const title = columns[measure] + ' · ' + dimensions.map((i) => columns[i]).join(' / ')
  if (chart === 'line' && dimensions.length === 1) {
    const positions = timeline(rows.map((r) => r[dimensions[0]!]))
    if (positions) return <Trend points={points} title={title} positions={positions} />
  }
  return <Bars points={points} title={title} />
}

export function sqlIssue(error: string, t: T) {
  if (/^Join duplicates measures/i.test(error))
    return t(
      'Расчёт остановлен. После объединения одна сумма могла попасть в расчёт несколько раз. Проверь итоги по каждой таблице отдельно.',
      'This calculation was blocked because the join could count an amount more than once. Check totals for each table separately.',
    )
  if (/^No matching keys/i.test(error))
    return t(
      'Общих значений в выбранных столбцах нет. Проверь написание и формат ключей.',
      'There are no shared values. Check the spelling and format of the keys.',
    )
  if (/^Join exceeds/i.test(error))
    return t(
      'После объединения получилось бы больше двух миллионов строк. Выбери столбцы с меньшим числом повторов.',
      'The join would produce over two million rows. Choose keys with fewer duplicates.',
    )
  if (/^Use one|^Review the join/i.test(error))
    return t(
      'Так связать таблицы за один шаг нельзя. Начни с двух таблиц с общим ключом.',
      'This join could not be run in one step. Start with two tables that share a key.',
    )
  if (/hidden column/i.test(error))
    return t(
      'Выбранный столбец скрыт от ИИ. Используй другой ключ.',
      'This column is hidden from the analyst. Choose another key.',
    )
  if (/memory limit|time limit/i.test(error))
    return t(
      'Расчёт превысил лимит памяти или времени. Сузь период или уменьши число групп.',
      'The calculation exceeded the memory or time limit. Narrow the period or reduce the number of groups.',
    )
  if (/nonfinite/i.test(error))
    return t(
      'В расчёте нет конечного числа. Проверь, есть ли группы с нулевым знаменателем.',
      'The calculation produced a non-finite value. Check for groups with a zero denominator.',
    )
  if (/^Check column|^Unknown table/i.test(error))
    return t(
      'Не удалось сопоставить таблицы, столбцы или их типы. Проверь названия и единицы измерения.',
      'Could not match tables, columns or data types. Check field names and units.',
    )
  if (/at most 20 columns/i.test(error))
    return t(
      'В результате больше 20 столбцов. Выбери меньше показателей.',
      'The result exceeds 20 columns. Choose fewer metrics.',
    )
  return t(
    'DAIL не смог выполнить предложенный запрос. Причина указана под SQL. Этот расчёт не использован в выводах.',
    'DAIL could not execute this calculation. See the SQL details for the reason. This result was excluded.',
  )
}

function displayQuery(query: Query) {
  return query.displayColumns ? { ...query, columns: query.displayColumns } : query
}

export function EvidenceChart({ result, column }: { result: Query; column?: number }) {
  const {
    state: { lang },
  } = useDail()
  const query = displayQuery(result)
  const fields = plotFields(query)
  const selected = (column ?? 0) - 1
  const metric = fields?.measures.includes(selected) ? selected : fields?.preferred
  const chart = chartFor(query, cellText(lang), fields?.dimensions ?? [], metric)
  return chart ?? <ResultTable query={query} />
}

export function Results({ query: result, tables }: { query: Query; tables: Table[] }) {
  const { t, state } = useDail()
  const query = displayQuery(result)
  const [selected, select] = useState<number>()
  const fields = plotFields(query)
  const measure = selected ?? fields?.preferred
  const unavailable = measure == null ? 0 : query.rows.filter((row) => row[measure] == null).length
  const legend = sqlLegend(query.sql, tables)
  const chart = chartFor(query, cellText(state.lang), fields?.dimensions ?? [], measure)
  return (
    <section className="va-query" tabIndex={-1}>
      <h3>{query.title}</h3>
      {query.reason && <p className="qa-caption">{query.reason}</p>}
      {query.pending ? (
        <p>{t('Расчёт ещё не выполнен.', 'Calculation not yet run.')}</p>
      ) : query.error ? (
        <p className="qa-note">{sqlIssue(query.error, t)}</p>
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
          {unavailable > 0 && (
            <p className="qa-caption">
              {t('Нет значения в строках', 'Rows with no value')} · {unavailable} {t('из', 'of')}{' '}
              {query.rows.length}.{' '}
              {t('Пропуски не приравнены к нулю.', 'Missing values are distinct from zero.')}
            </p>
          )}
          {chart}
          {(!chart || query.chart === 'table') && <ResultTable query={query} />}
        </>
      )}
      {query.sentRows != null && query.sentRows < query.rows.length && (
        <p className="qa-note">
          {t('Codex увидел только часть расчёта', 'Codex saw part of this calculation')} ·{' '}
          {query.sentRows} {t('из', 'of')} {query.rows.length}.{' '}
          {t('Остальные строки доступны только в DAIL.', 'The other rows are available in DAIL only.')}
        </p>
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
      {query.derivedFrom ? (
        <p className="qa-caption">
          {t('Расчёт на основе групп из таблицы результатов №', 'Based on groups from result table #')}
          {query.derivedFrom}
        </p>
      ) : (
        <details className="va-sql">
          <summary>{t('Показать запрос SQL', 'Show SQL query')}</summary>
          {legend.map(({ id, table, fields }) => (
            <div className="va-source" key={id}>
              <strong>
                <code>{id}</code> · <bdi>{table.name}</bdi> · V{table.versionId}
              </strong>
              <div className="va-fields">
                {fields.map((index) => (
                  <span key={index}>
                    <code>
                      {id}.c{index}
                    </code>{' '}
                    <bdi>{table.columns[index]}</bdi>
                  </span>
                ))}
              </div>
            </div>
          ))}
          <pre dir="ltr">
            <code>{query.sql}</code>
          </pre>
          {query.error && <p className="qa-caption">{query.error}</p>}
        </details>
      )}
    </section>
  )
}
