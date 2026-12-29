import { useState } from 'react'
import { get } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Loading, Notice } from '../../projects/shared.tsx'
import type { FrequencyPage, ColumnProps } from '../types.ts'
import { Bars, Matrix, Pages, useNumbers } from '../Charts.tsx'
import { Link, showValue } from './shared.tsx'

export function Frequency({ base, data, p, run, rows }: ColumnProps) {
  const { n, pct, t } = useNumbers()
  const [sort, setSort] = useState('count')
  const [desc, setDesc] = useState(true)
  const [q, setQ] = useState('')
  const [offset, setOffset] = useState(0)
  const limit = 20
  const column = p.index
  const path =
    base +
    '/' +
    run.id +
    '/frequency?' +
    new URLSearchParams({
      column: String(column),
      sort,
      desc: String(desc),
      q,
      offset: String(offset),
      limit: String(limit),
    })
  const { value, error, refresh } = useResource<FrequencyPage>(path, (signal) => get(path, signal))
  const title = t('Таблица частот', 'Frequency table')
  const open = (v: string) => rows({ column, value: v }, data.columns[column] + ' · ' + showValue(v))
  return (
    <>
      {!!p.top.length && (
        <Bars
          title={t('Частые значения', 'Most frequent values')}
          axis={t('Среди заполненных значений', 'Of all filled values') + ' · ' + n(p.filled)}
          total={p.filled}
          items={p.top.map((i) => ({
            name: showValue(i.value),
            value: i.count,
            open: 'truncated' in i && i.truncated ? undefined : () => open(i.value),
          }))}
        />
      )}
      <div className="qp-stack">
        <h3>{title}</h3>
        <div className="qp-toolbar">
          <label>
            {t('Поиск по значениям', 'Search values')}
            <input
              type="search"
              maxLength={200}
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setOffset(0)
              }}
            />
          </label>
          <label>
            {t('Сортировать по', 'Sort by')}
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value)
                setOffset(0)
              }}
            >
              <option value="count">{t('Частоте', 'Count')}</option>
              <option value="value">{t('Значению', 'Value')}</option>
            </select>
          </label>
          <button
            type="button"
            className="outline"
            onClick={() => {
              setDesc(!desc)
              setOffset(0)
            }}
          >
            {desc ? t('↓ По убыванию', '↓ Descending') : t('↑ По возрастанию', '↑ Ascending')}
          </button>
        </div>
        {error ? (
          <Notice error={error} retry={refresh} />
        ) : !value ? (
          <Loading />
        ) : (
          <>
            {value.total > 0 && (
              <Matrix
                caption={title}
                numeric={[1, 2]}
                labels={[
                  t('Значение', 'Value'),
                  t('Записи', 'Records'),
                  t('Доля от всех', 'Share of all') + ' · ' + n(data.rows),
                  t('Пропуск', 'Missing'),
                ]}
                rows={value.items.map((item) => [
                  <Link open={() => open(item.value)}>
                    <code>{showValue(item.value)}</code>
                  </Link>,
                  n(item.count),
                  pct(item.count, data.rows),
                  item.missing ? t('Да', 'Yes') : '—',
                ])}
              />
            )}
            <Pages offset={offset} step={limit} count={value.total} move={setOffset} />
          </>
        )}
      </div>
    </>
  )
}
