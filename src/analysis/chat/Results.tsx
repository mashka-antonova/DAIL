import { memo, useMemo, useState } from 'react'
import { useDail } from '../../ui.tsx'
import { cellText, plotFields, sqlLegend, type Query, type Table } from '../analyst.ts'
import { chartFor } from './Charts.tsx'
import { sqlIssue } from './errors.ts'

const ResultTable = memo(function ResultTable({ query }: { query: Query }) {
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
})

function displayQuery(query: Query) {
  return query.displayColumns ? { ...query, columns: query.displayColumns } : query
}

export function EvidenceChart({ result, column }: { result: Query; column?: number }) {
  const {
    state: { lang },
  } = useDail()
  const query = useMemo(() => displayQuery(result), [result])
  const fields = useMemo(() => plotFields(query), [query])
  const selected = (column ?? 0) - 1
  const metric = fields?.measures.includes(selected) ? selected : fields?.preferred
  const chart = chartFor(query, cellText(lang), fields?.dimensions ?? [], metric)
  return chart ?? <ResultTable query={query} />
}

export const Results = memo(function Results({
  query: result,
  tables,
}: {
  query: Query
  tables: Table[]
}) {
  const { t, state } = useDail()
  const query = useMemo(() => displayQuery(result), [result])
  const [selected, select] = useState<number>()
  const fields = useMemo(() => plotFields(query), [query])
  const measure = selected ?? fields?.preferred
  const unavailable = measure == null ? 0 : query.rows.filter((row) => row[measure] == null).length
  const legend = useMemo(() => sqlLegend(query.sql, tables), [query.sql, tables])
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
})
