import { useState } from 'react'
import { Heatmap } from './Heatmap.tsx'
import type { Ready } from '../types.ts'
import { Bars, Matrix, Pages, useNumbers } from '../Charts.tsx'
import { Facts, Link, showValue } from './shared.tsx'

export function Missing(props: Ready) {
  const { run, data, rows } = props
  const { n, t, fraction, pct } = useNumbers()
  const { missing, profiles } = run
  const total = data.rows
  const counts = missing.distribution
    .map((count, i) => ({
      name: n(i),
      value: count,
      open: () =>
        rows({ missingCount: i }, t('Пропусков в записи', 'Missing per record') + ' · ' + n(i)),
    }))
    .filter((item) => item.value)
  const patterns = missing.patterns
  const dictionary = profiles.flatMap((p) => p.tokens.map((token) => ({ column: p.index, ...token })))
  const perColumn = t('Пропуски по столбцам', 'Missing by column')
  const perRow = t('Пропуски по строкам', 'Missing by record')
  const categories = {
    empty: t('Пустые', 'Empty'),
    space: t('Пробелы', 'Whitespace'),
    token: t('Обозначения', 'Markers'),
    service: t('Служебные', 'Special'),
    filled: t('Заполнено', 'Filled'),
  }
  const cat = Object.keys(categories) as (keyof typeof categories)[]
  const empty = profiles.reduce((sum, p) => sum + p.empty, 0)
  const cells = total * profiles.length
  const full = missing.distribution[profiles.length] ?? 0
  const [tokenOffset, move] = useState(0)
  return (
    <>
      <div className="qp-block">
        <h3>{t('Сколько данных пропущено', 'Missing data')}</h3>
        <Facts
          items={[
            [t('Только пустые ячейки', 'Empty cells only'), fraction(empty, cells)],
            [
              t('Пропуски по выбранным правилам', 'Missing under selected rules'),
              fraction(missing.total, cells),
            ],
            [
              t('Строки с пропусками', 'Incomplete records'),
              fraction(total - missing.complete, total),
              total !== missing.complete
                ? () => rows({ category: 'anyMissing' }, t('Строки с пропусками', 'Incomplete records'))
                : undefined,
            ],
            [
              t('Все поля пропущены', 'All fields missing'),
              fraction(full, total),
              full
                ? () =>
                    rows(
                      { missingCount: profiles.length },
                      t('Все поля пропущены', 'All fields missing'),
                    )
                : undefined,
            ],
          ]}
        />
        <div className="qp-two">
          <MissingChart {...props} />
          <Bars
            title={perRow}
            axis={t(
              'Слева — пропусков в одной записи, справа — число таких записей',
              'Left · missing fields per record. Right · record count',
            )}
            items={counts}
            total={total}
          />
        </div>
        <Matrix
          caption={perColumn}
          numeric="afterLabel"
          labels={[
            t('Столбец', 'Column'),
            ...Object.values(categories),
            t('Пропущено по правилам', 'Missing by rule'),
          ]}
          rows={profiles.map((p) => [
            data.columns[p.index],
            ...cat.map((category) => (
              <Link
                open={
                  p[category]
                    ? () =>
                        rows(
                          { category, column: p.index },
                          data.columns[p.index] + ' · ' + categories[category],
                        )
                    : undefined
                }
              >
                {n(p[category])}
              </Link>
            )),
            <Link
              open={
                p.missing
                  ? () =>
                      rows(
                        { column: p.index, category: 'missing' },
                        data.columns[p.index] + ' · ' + perColumn,
                      )
                  : undefined
              }
            >
              {fraction(p.missing, total)}
            </Link>,
          ])}
        />
        <p className="caption">
          {t(
            'Обозначения и служебные значения могут входить в число заполненных ячеек. Итог зависит от выбранных категорий.',
            'Markers and special values may count as filled cells. Totals depend on selected categories.',
          )}
        </p>
        {!!dictionary.length && (
          <details className="qp-info">
            <summary>
              {t('Все найденные обозначения', 'All detected markers')} · {n(dictionary.length)}
            </summary>
            <Matrix
              caption={t('Обозначения', 'Markers')}
              numeric={[2, 3]}
              labels={[
                t('Столбец', 'Column'),
                t('Обозначение', 'Marker'),
                t('Число', 'Count'),
                t('Доля от всех записей', 'Share of all records'),
              ]}
              rows={dictionary
                .slice(tokenOffset, tokenOffset + 20)
                .map((item) => [
                  data.columns[item.column],
                  <Link
                    open={() =>
                      rows(
                        { column: item.column, category: 'marker', value: item.value },
                        data.columns[item.column] + ' · ' + item.value,
                      )
                    }
                  >
                    {showValue(item.value)}
                  </Link>,
                  n(item.count),
                  pct(item.count, total),
                ])}
            />
            <Pages offset={tokenOffset} count={dictionary.length} step={20} move={move} />
          </details>
        )}
      </div>
      <div className="qp-block">
        <Heatmap
          columns={data.columns}
          matrix={missing.heat}
          total={total}
          select={(a, b) => rows({ missingAll: [a, b] }, data.columns[a] + ' × ' + data.columns[b])}
        />
        {!!patterns.length && (
          <>
            <h3>{t('Частые сочетания пропусков', 'Common missing patterns')}</h3>
            <p className="caption">
              {t(
                'До 50 самых частых сочетаний. В остальных столбцах этих записей есть данные.',
                'Up to 50 most common patterns. The remaining fields in those records are filled.',
              )}
            </p>
            <Matrix
              caption={perRow}
              numeric="afterLabel"
              labels={[
                t('В каких столбцах нет данных', 'Missing fields'),
                t('Число записей', 'Records'),
                t('Доля от всех', 'Share of all'),
              ]}
              rows={patterns.map(({ columns, count }) => {
                const title = columns.map((i) => data.columns[i]).join(' + ')
                return [
                  <Link open={() => rows({ pattern: columns }, title)}>{title}</Link>,
                  n(count),
                  pct(count, total),
                ]
              })}
            />
          </>
        )}
      </div>
    </>
  )
}

export function MissingChart({ run, data, rows, go, compact = false }: Ready & { compact?: boolean }) {
  const { t, n } = useNumbers()
  const ordered = run.profiles.slice().sort((a, b) => b.missing - a.missing)
  const visible = compact ? ordered.slice(0, 6) : ordered
  const title = t('Пропуски по столбцам', 'Missing by column')
  return (
    <div className="qp-stack">
      <Bars
        title={title}
        axis={t('Доля от всех записей', 'Share of all records') + ' · ' + n(data.rows)}
        rate
        total={data.rows}
        items={visible.map((p) => ({
          name: data.columns[p.index]!,
          value: p.missing,
          open: p.missing
            ? () =>
                rows({ column: p.index, category: 'missing' }, data.columns[p.index] + ' · ' + title)
            : undefined,
        }))}
      />
      {visible.length < ordered.length && (
        <div>
          <Link open={() => go('missing')}>{t('Все столбцы', 'All columns')} →</Link>
        </div>
      )}
    </div>
  )
}
