import { useDail, Icon } from '../../ui.tsx'
import { useState } from 'react'
import type { Dataset } from '../../projects/api.ts'
import { metricLabel, periodLabel, type Entry } from '../types.ts'
import { field, groupName, type Format, type Group } from './answerDetails.ts'

function download(entry: Entry, labels: string[], ru: boolean, version: string) {
  // Neutralize formula-like text, preserving numeric cells as numbers.
  function cell(x: string | number | null) {
    if (x === null) return ''
    if (typeof x === 'number') return ru ? String(x).replace('.', ',') : String(x)
    const text = /^[\s\u0000-\u001f]*[+=@-]/u.test(x.normalize('NFKC')) ? "'" + x : x
    return '"' + text.replaceAll('"', '""') + '"'
  }
  const lines = [
    labels,
    ...entry.result.groups.map((g) => [g.label, g.value, g.count, g.valid].slice(0, labels.length)),
  ]
  const csv = lines.map((row) => row.map(cell).join(ru ? ';' : ',')).join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\ufeff', csv, '\r\n'], { type: 'text/csv;charset=utf-8' }))
  link.download = 'DAIL-' + version + '-' + entry.spec.metric + '-' + entry.id.slice(0, 8) + '.csv'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function Breakdown({
  data,
  entry,
  open,
  n,
}: {
  data: Dataset
  entry: Entry
  open: (i: number) => void
  n: Format
}) {
  const { state, t } = useDail()
  const [table, toggle] = useState(false)
  const { spec, result: r } = entry
  const metric = [metricLabel(spec.metric, t), field(data, spec.measure)].filter(Boolean).join(' · ')
  const heading = [field(data, spec.group), spec.period === 'none' ? '' : periodLabel(spec.period, t)]
    .filter(Boolean)
    .join(' · ')
  const headers = [heading, metric]
  if (spec.measure) headers.push(t('Записей', 'Records'), t('В расчёте', 'Used'))
  const values = r.groups.map((g) => g.value ?? 0)
  const wideValues = r.groups.some((g) => n(g.value).length > 15)
  const lo = Math.min(0, ...values),
    hi = Math.max(0, ...values)
  const scale = 100 / (hi - lo || 1)
  const zero = -lo * scale
  const cropped = r.groupCount > r.groups.length
  const truncated = r.groups.some((g) => g.truncated)
  const name = (g: Group) => groupName(g, spec.period, t)
  return (
    <figure className="qa-figure">
      <figcaption className="qa-line">
        <h3>{heading}</h3>
        <div className="qa-switch" role="group" aria-label={t('Вид результата', 'Result view')}>
          <button type="button" aria-pressed={!table} onClick={() => toggle(false)}>
            {t('График', 'Chart')}
          </button>
          <button type="button" aria-pressed={table} onClick={() => toggle(true)}>
            {t('Таблица', 'Table')}
          </button>
        </div>
      </figcaption>
      {table ? (
        <div className="table-scroll qa-groups" role="region" aria-label={heading} tabIndex={0}>
          <table>
            <thead>
              <tr>
                {headers.map((h, i) => (
                  <th key={i} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.groups.map((g, i) => (
                <tr key={i}>
                  <td>
                    <button type="button" className="link" onClick={() => open(i)}>
                      {name(g)} <Icon>↗</Icon>
                    </button>
                  </td>
                  <td>{n(g.value)}</td>
                  {spec.measure && (
                    <>
                      <td>{n(g.count)}</td>
                      <td>{n(g.valid)}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={wideValues ? 'qa-bars qa-bars-wide' : 'qa-bars'}>
          {r.groups.map((g, i) => {
            const label = name(g),
              v = g.value ?? 0
            return (
              <button
                type="button"
                key={i}
                onClick={() => open(i)}
                title={label + ' · ' + n(g.value)}
                aria-label={label + ' · ' + n(g.value) + ' · ' + t('Показать записи', 'Show records')}
              >
                <span className="qa-name">{label}</span>
                <span className="qa-track" aria-hidden="true">
                  {lo < 0 && <span className="qa-zero" style={{ left: zero + '%' }} />}
                  <span
                    className={v < 0 ? 'qa-neg' : ''}
                    style={{
                      left: Math.min(zero, zero + v * scale) + '%',
                      width: Math.abs(v * scale) + '%',
                    }}
                  />
                </span>
                <b>{n(g.value)}</b>
                <Icon>↗</Icon>
              </button>
            )
          })}
        </div>
      )}
      <div className="qa-line">
        <span className="caption">
          {cropped &&
            t('Показано групп ', 'Groups shown · ') +
              n(r.groups.length) +
              t(' из ', ' of ') +
              n(r.groupCount) +
              '. '}
          {table
            ? t('Нажми на название для просмотра записей.', 'Select a label to see the records.')
            : t('Нажми на полосу для просмотра записей.', 'Select a bar to see the records.')}
        </span>
        {!truncated && (
          <button
            className="link"
            type="button"
            onClick={() => download(entry, headers, state.lang === 'ru', data.version)}
          >
            {cropped
              ? t('Скачать показанные группы', 'Download visible groups') + ' · CSV'
              : t('Скачать CSV', 'Download CSV')}{' '}
            <Icon>↓</Icon>
          </button>
        )}
      </div>
      {truncated && (
        <p className="caption">
          {t(
            'Длинные названия сокращены. Полные значения доступны в записях.',
            'Long labels are shortened here. Open records to see full values.',
          )}
        </p>
      )}
    </figure>
  )
}
