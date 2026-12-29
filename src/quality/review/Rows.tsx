import { useDail } from '../../ui.tsx'
import { useState } from 'react'
import { number, post } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Notice, Loading } from '../../projects/shared.tsx'
import type { Run, RowFilter } from '../types.ts'

export type Focus = { filter: RowFilter; title: string; id?: string }
type Page = {
  rows: { id: number; values: string[]; missing: number[] }[]
  highlight: number[]
  different: number[]
  total: number
}

export function Rows({ run, base, focus }: { run: Run; base: string; focus: Focus }) {
  const { t, state } = useDail()
  const [all, setAll] = useState(false),
    [spaces, setSpaces] = useState(true)
  const [sort, order] = useState<number | null>(null),
    [desc, reverse] = useState(false)
  const [filteredOffset, setFilteredOffset] = useState(0)
  const [allOffset, setAllOffset] = useState(0)
  const [offset, setOffset] = all
    ? ([allOffset, setAllOffset] as const)
    : ([filteredOffset, setFilteredOffset] as const)
  const body = { filter: all ? {} : focus.filter, sort, desc, offset, limit: 50 }
  const path = base + '/' + run.id + '/rows'
  const bodyKey = JSON.stringify(body)
  const { value, error, refresh } = useResource<Page>(path + bodyKey, () => post<Page>(path, body))
  const different = new Set(value?.different)
  const highlight = new Set(value?.highlight)
  function sortBy(i: number | null) {
    order(i)
    reverse(i === sort ? !desc : false)
    setAllOffset(0)
    setFilteredOffset(0)
  }
  const glyph = (i: number | null) => (sort === i ? (desc ? ' ↓' : ' ↑') : '')
  const n = (v: number) => number(v, state.lang)
  return (
    <section className="dq-evidence">
      <div className="dq-tools">
        <h3>
          {t('Исходные записи', 'Source records')}
          {value && ' · ' + n(value.total)}
        </h3>
        <button className="outline" onClick={() => setAll(!all)}>
          {all ? t('Вернуть фильтр', 'Restore filter') : t('Все записи', 'All records')}
        </button>
        <label className="check">
          <input type="checkbox" checked={spaces} onChange={() => setSpaces(!spaces)} />
          {t('Показать пробелы', 'Show spaces')}
        </label>
      </div>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : !value ? (
        <Loading />
      ) : (
        <>
          {value.different.length > 0 && (
            <p>
              {t('Отличаются', 'Differences')} ·{' '}
              {value.different.map((i) => run.data.columns[i]).join(', ')}
            </p>
          )}
          <div className="table-scroll" tabIndex={0} key={bodyKey}>
            <table>
              <thead>
                <tr>
                  <th>
                    <button onClick={() => sortBy(null)}>№{glyph(null)}</button>
                  </th>
                  <th>{t('Пропуски', 'Missing')}</th>
                  {run.data.columns.map((col, i) => (
                    <th
                      key={i}
                      className={run.profiles[i]?.role === 'number' ? 'dq-number' : undefined}
                    >
                      <button onClick={() => sortBy(i)}>
                        {col}
                        {glyph(i)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {value.rows.map((r) => {
                  const missing = !all && r.missing.length ? new Set(r.missing) : undefined
                  return (
                    <tr key={r.id}>
                      <th>{n(r.id)}</th>
                      <td>{r.missing.length}</td>
                      {r.values.map((v, i) => (
                        <td
                          key={i}
                          data-number={run.profiles[i]?.role === 'number' || undefined}
                          className={
                            different.has(i) ? 'diff' : highlight.has(i) || missing?.has(i) ? 'hit' : ''
                          }
                        >
                          <div>
                            {v === ''
                              ? '∅'
                              : spaces
                                ? v
                                    .replaceAll(' ', '␣')
                                    .replaceAll('\t', '⇥')
                                    .replaceAll('\n', '↵')
                                    .replaceAll('\u00a0', '⍽')
                                : v}
                          </div>
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="caption">
            {t(
              '∅ — пустое поле. Нажми заголовок для сортировки по исходному тексту.',
              '∅ means an empty field. Click a heading to sort by original text.',
            )}
          </p>
          {value.total > 50 && (
            <div className="dq-tools">
              <button className="outline" disabled={!offset} onClick={() => setOffset(offset - 50)}>
                ← {t('Назад', 'Back')}
              </button>
              <span>
                {n(offset + 1)}–{n(offset + value.rows.length)} {t('из', 'of')} {n(value.total)}
              </span>
              <button
                className="outline"
                disabled={offset + 50 >= value.total}
                onClick={() => setOffset(offset + 50)}
              >
                {t('Далее', 'Next')} →
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
