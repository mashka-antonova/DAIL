import { useMemo, useState } from 'react'
import { useColumnFocus } from './useColumnFocus.ts'
import { Frequency } from './Frequency.tsx'
import { Statistics } from './Statistics.tsx'
import { byColumn } from '../findings.ts'
import type { Ready, ColumnProps, Finding } from '../types.ts'
import { Matrix, useNumbers } from '../Charts.tsx'
import { Facts, FindingLinks, Link, showValue } from './shared.tsx'
import { label } from '../words.ts'

function ColumnDetail(props: ColumnProps & { findings: Finding[] }) {
  const { p, findings, data, rows } = props
  const { n, t, fraction } = useNumbers()
  const column = p.index
  const filter = (category: string, title: string) => () =>
    rows({ column, category }, data.columns[column] + ' · ' + title)
  const repeated = p.filled - p.singletons
  return (
    <div className="qp-block">
      <div className="qp-row">
        <h2>{data.columns[column]}</h2>
        <span className="caption">
          {label(p.type, t)} · {label(p.role, t)}
        </span>
      </div>
      <Facts
        items={[
          [
            t('Заполнено', 'Filled'),
            fraction(p.filled, data.rows),
            p.filled ? filter('filled', t('Заполнено', 'Filled')) : undefined,
          ],
          [
            t('Пропуски', 'Missing'),
            fraction(p.missing, data.rows),
            p.missing ? filter('missing', t('Пропуски', 'Missing')) : undefined,
          ],
          [
            t('Различных среди заполненных', 'Distinct among filled'),
            fraction(p.distinct, p.filled),
            p.distinct
              ? filter(
                  'distinct',
                  t(
                    'Первая запись с каждым заполненным значением',
                    'First record for each distinct non-missing value',
                  ),
                )
              : undefined,
          ],
          [
            t('Встречаются один раз', 'Occur once'),
            fraction(p.singletons, p.filled),
            p.singletons ? filter('singleton', t('Встречаются один раз', 'Occur once')) : undefined,
          ],
          [
            t('Участвуют в повторах', 'Part of repeated groups'),
            fraction(repeated, p.filled),
            repeated ? filter('repeated', t('Участвуют в повторах', 'Repeated values')) : undefined,
          ],
          [t('Длина · минимум', 'Min length'), n(p.minLength)],
          [t('Максимум', 'Max length'), n(p.maxLength)],
          [t('Средняя длина', 'Mean length'), n(p.meanLength)],
        ]}
      />
      {p.time && (
        <Facts
          items={[
            [t('Начало', 'From'), p.time.min],
            [t('Конец', 'To'), p.time.max],
            [t('Разница', 'Span'), p.time.span],
          ]}
        />
      )}
      {!!p.examples.length && (
        <div className="qp-examples">
          <strong>{t('Примеры', 'Examples')}</strong>
          {p.examples.map((v, i) => (
            <Link
              key={i}
              open={
                v.length > 4096
                  ? undefined
                  : () => rows({ column, value: v }, data.columns[column] + ' · ' + showValue(v))
              }
            >
              <code>{showValue(v)}</code>
            </Link>
          ))}
        </div>
      )}
      {!!findings.length && (
        <>
          <p className="caption">
            {t(
              'Выбери находку, чтобы посмотреть связанные строки и рекомендации.',
              'Choose a finding for related records and recommendations.',
            )}
          </p>
          <FindingLinks items={findings} props={props} />
        </>
      )}
      <Statistics {...props} />
      <Frequency {...props} />
    </div>
  )
}

export function Columns({ props, initialType }: { props: Ready; initialType: string }) {
  const { run, data } = props
  const { n, t, fraction, pct } = useNumbers()
  const [search, query] = useState('')
  const [type, filter] = useState(initialType)
  const [sort, order] = useState('index')
  const [selected, select] = useState<number>()
  const findings = useMemo(() => byColumn(run.findings), [run.findings])
  const count = (index: number) => findings.get(index)?.length ?? 0
  const queryText = search.toLowerCase()
  const visible = run.profiles.filter(
    (p) => (!type || p.type === type) && data.columns[p.index]!.toLowerCase().includes(queryText),
  )
  const list = visible.sort((a, b) =>
    sort === 'name'
      ? data.columns[a.index]!.localeCompare(data.columns[b.index]!)
      : sort === 'missing'
        ? b.missing - a.missing
        : sort === 'issues'
          ? count(b.index) - count(a.index)
          : sort === 'distinct'
            ? b.distinct - a.distinct
            : a.index - b.index,
  )
  const shown = visible.find((p) => p.index === selected) ?? list[0]
  const { open, detail } = useColumnFocus(shown?.index, select)
  const title = t('Профили столбцов', 'Column profiles')
  return (
    <>
      <div className="qp-block">
        <div className="qp-toolbar">
          <label>
            {t('Поиск по названию', 'Search columns')}
            <input type="search" value={search} onChange={(e) => query(e.target.value)} />
          </label>
          <label>
            {t('Тип данных', 'Data type')}
            <select value={type} onChange={(e) => filter(e.target.value)}>
              <option value="">{t('Все типы', 'All types')}</option>
              {[...new Set(run.profiles.map((p) => p.type))].map((id) => (
                <option key={id} value={id}>
                  {label(id, t)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Порядок', 'Order')}
            <select value={sort} onChange={(e) => order(e.target.value)}>
              <option value="index">{t('Как в CSV', 'CSV order')}</option>
              <option value="name">{t('По названию', 'By name')}</option>
              <option value="missing">{t('Больше пропусков', 'Most missing')}</option>
              <option value="issues">{t('Больше находок', 'Most findings')}</option>
              <option value="distinct">{t('Больше разных значений', 'Most distinct values')}</option>
            </select>
          </label>
        </div>
        {list.length ? (
          <Matrix
            caption={title}
            numeric={[2, 3, 4, 5]}
            labels={[
              t('Столбец', 'Column'),
              t('Тип', 'Type'),
              t('Заполнено', 'Filled'),
              t('Различных', 'Distinct'),
              t('Уникальность', 'Uniqueness'),
              t('Находки', 'Findings'),
            ]}
            rows={list.map((p) => [
              <button
                type="button"
                className="qp-link"
                aria-pressed={p.index === shown?.index}
                onClick={() => open(p.index)}
              >
                {data.columns[p.index]}
              </button>,
              label(p.type, t),
              fraction(p.filled, data.rows),
              n(p.distinct),
              pct(p.distinct, p.filled),
              n(count(p.index)),
            ])}
          />
        ) : (
          <p className="caption">
            {t('По этим условиям столбцов нет.', 'No columns match the filters.')}
          </p>
        )}
        <p className="caption">
          {t(
            'Уникальность — число разных значений, делённое на число заполненных ячеек. Открой столбец, чтобы увидеть его профиль.',
            'Uniqueness is the distinct count divided by filled cells. Select a column to view its profile.',
          )}
        </p>
      </div>
      {shown && (
        <div ref={detail} className="qp-focus" tabIndex={-1}>
          <ColumnDetail
            key={shown.index}
            p={shown}
            {...props}
            findings={findings.get(shown.index) ?? []}
          />
        </div>
      )}
    </>
  )
}
