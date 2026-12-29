import { useMemo, useState } from 'react'
import { useColumnFocus } from './useColumnFocus.ts'
import { Frequency } from './Frequency.tsx'
import { Statistics } from './Statistics.tsx'
import { anomalyKeys, indexAnomalies } from '../findings.ts'
import type { Ready, Profile } from '../types.ts'
import { Matrix, useNumbers } from '../Charts.tsx'
import { Link, FindingLinks } from './shared.tsx'
import { label } from '../words.ts'

export function Anomalies(props: Ready) {
  const { t, n } = useNumbers()
  const { run, data } = props
  const { items, counts } = useMemo(() => indexAnomalies(run.findings), [run.findings])
  const [index, select] = useState(
    run.profiles.find((p) => p.stats?.outliers)?.index ?? run.profiles.find((p) => p.stats)?.index ?? 0,
  )
  const p = run.profiles[index]!
  const selected = items.filter((f) => f.columns.includes(index))
  const { open, detail } = useColumnFocus(index, select)
  const count = (column: Profile, key: string) => {
    const finding = counts.get(column.index)?.get(key)
    if (finding) return <Link open={() => props.finding(finding)}>{n(finding.count)}</Link>
    if (
      (['zero', 'negative', 'outlier'].includes(key) && !column.stats) ||
      (key === 'outlier' && column.stats?.lower == null) ||
      (key === 'rare' && column.role !== 'category')
    )
      return '—'
    return '0'
  }
  return (
    <>
      <div className="qp-block">
        <h3>{t('Необычные значения', 'Unusual values')}</h3>
        <p className="caption">
          {t(
            'Числа показывают количество записей. Прочерк означает, что показатель не определён. Нули, отрицательные значения и редкие категории могут быть допустимы.',
            'Counts refer to records. A dash indicates an undefined metric. Zeros, negative values and rare categories may be valid.',
          )}
        </p>
        <Matrix
          caption={t('Аномалии по столбцам', 'Anomalies per column')}
          numeric="afterLabel"
          labels={[t('Столбец', 'Column'), ...anomalyKeys.map((k) => label(k, t))]}
          rows={run.profiles.map((c) => [
            <button
              type="button"
              className="qp-link"
              aria-pressed={c.index === index}
              onClick={() => open(c.index)}
            >
              {data.columns[c.index]}
            </button>,
            ...anomalyKeys.map((k) => count(c, k)),
          ])}
        />
      </div>
      <div ref={detail} className="qp-block qp-focus" tabIndex={-1}>
        <div className="qp-row">
          <h2>{data.columns[index]}</h2>
          <span className="caption">
            {label(p.type, t)} · {label(p.role, t)}
          </span>
        </div>
        {!!selected.length && <FindingLinks props={props} items={selected} />}
        {p.stats ? (
          <Statistics {...props} p={p} />
        ) : (
          <>
            <p className="caption">
              {t(
                'Проверка выбросов применяется только к количественным данным. Проверь предполагаемую роль и формат во вкладке «Форматы».',
                'Outlier detection only applies to quantitative data. Review the role and format in Formats.',
              )}
            </p>
            <Frequency key={index} {...props} p={p} />
          </>
        )}
      </div>
    </>
  )
}
