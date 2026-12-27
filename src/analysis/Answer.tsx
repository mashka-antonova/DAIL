import { useEffect, useRef, useState, type ReactNode } from 'react'
import { locale, type Language, type T } from '../core/demo.ts'
import { useDail, Icon } from '../ui.tsx'
import { get, pageSize, type Dataset } from '../projects/api.ts'
import { useResource } from '../projects/library.ts'
import { Loading, Notice, numericColumns } from '../projects/shared.tsx'
import { Pages } from '../quality/Charts.tsx'
import { metricLabel, opLabel, periodLabel, type Entry, type Result, type Spec } from './types.ts'
import './answer.css'

type Props = { data: Dataset; entry: Entry; path: string; step?: number; children?: ReactNode }
type Group = Result['groups'][number]
type RowPage = { total: number; rows: { id: number; cells: string[] }[] }
type Format = (v: number | null) => string

function field(data: Dataset, id: string | null) {
  return id ? (data.columns[Number(id.slice(1))] ?? id) : ''
}

export function groupName(g: Pick<Group, 'label' | 'truncated'>, period: Spec['period'], t: T) {
  if (g.label === null)
    return period === 'none' ? t('∅ Без значения', '∅ Missing') : t('∅ Без даты', '∅ No valid date')
  return g.label.replace(/^\s+|\s+$/gu, (s) => '␣'.repeat(s.length)) + (g.truncated ? '…' : '')
}

function insight({ spec, result: r }: Entry, t: T, n: Format, ratio: Format) {
  if (!r.matched)
    return !r.total
      ? t('В таблице пока нет записей.', 'There are no records in this table.')
      : t(
          'Подходящих записей нет. Попробуй изменить условия.',
          'No matching records. Try changing the filters.',
        )
  if (r.value === null && spec.metric !== 'rows')
    return t('В выбранных записях нет чисел для расчёта.', 'No usable numbers in the selected records.')
  if (!spec.group) {
    if (spec.metric === 'count' || spec.metric === 'rows')
      return spec.filters.length
        ? t('Доля от всех записей', 'Share of all records') + ' · ' + ratio(r.matched / r.total)
        : t(
            'Каждая строка учтена отдельно, включая повторы.',
            'Every row is counted, including repeats.',
          )
    if (spec.metric === 'distinct')
      return r.valid === 0
        ? t('Все значения пустые.', 'All values are empty.')
        : r.valid === r.distinct
          ? t('Среди заполненных значений нет повторов.', 'All nonempty values are unique.')
          : t('Повторных вхождений сверх первого', 'Occurrences after the first') +
            ' · ' +
            n(r.valid - r.distinct)
    if (r.distinct === 1) return t('Все учтённые числа одинаковы.', 'All included numbers are equal.')
    return t('Разных чисел в расчёте', 'Distinct numbers used') + ' · ' + n(r.distinct)
  }
  // The database puts unresolved group labels last, regardless of the metric.
  const present = r.groups.filter((g) => g.value !== null && g.label !== null)
  const first = present[0]
  if (!first || first.value === null) return ''
  const shown = (g: Group) => {
    const name = groupName(g, spec.period, t)
    return name.length > 58 ? name.slice(0, 55) + '…' : name
  }
  if (spec.period !== 'none' && spec.sort === 'key') {
    const b = present.at(-1)
    if (!b || first === b || b.value === null) return ''
    const change = b.value - first.value
    const relative =
      first.value > 0 && Number.isFinite(change / first.value)
        ? ' (' + ratio(change / first.value) + ')'
        : ''
    const delta =
      change === 0
        ? t('Значение не изменилось.', 'The value stayed the same.')
        : t('Изменение', 'Change') + ' ' + (change > 0 ? '+' : '') + n(change) + relative + '.'
    const scope =
      r.groups.length < r.groupCount
        ? t('Среди показанных периодов · ', 'Within displayed periods · ')
        : ''
    return (
      scope +
      shown(first) +
      ' → ' +
      shown(b) +
      ' · ' +
      n(first.value) +
      ' → ' +
      n(b.value) +
      '. ' +
      delta
    )
  }
  if (spec.sort === 'key') return ''
  const top = spec.sort === 'desc'
  const leaders = present.filter((g) => g.value === first.value)
  const names = leaders
    .slice(0, 2)
    .map((g) => '«' + shown(g) + '»')
    .join(t(' и ', ' and '))
  const extra = leaders.length > 2 ? t(' и ещё ', ' and ') + n(leaders.length - 2) + t('', ' more') : ''
  const rank = top ? t('Максимум', 'Highest') : t('Минимум', 'Lowest')
  if (leaders.length > 1)
    return (
      rank +
      t(' у нескольких групп. ', ' is tied. ') +
      names +
      extra +
      t(' — по ', ' · ') +
      n(first.value) +
      '.'
    )
  const lead = rank + t(' у группы ', ' in ') + names + ' — ' + n(first.value)
  if (spec.metric === 'count')
    return lead + t(' из ', ' of ') + n(r.matched) + ' (' + ratio(first.value / r.matched) + ').'
  const next = present[1]
  if (!next || next.value === null) return lead + '.'
  const gap = n(Math.abs(first.value - next.value))
  const difference = top
    ? t(' Это на ' + gap + ' больше, чем в группе ', ' That is ' + gap + ' more than in ')
    : t(' Это на ' + gap + ' меньше, чем в группе ', ' That is ' + gap + ' less than in ')
  return lead + '.' + difference + '«' + shown(next) + '».'
}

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

function Records({ data, entry, path, bucket, step }: Props & { bucket?: number }) {
  const { t, state } = useDail()
  const [offset, move] = useState(0)
  const [spaces, setSpaces] = useState(false)
  const url =
    path +
    '/' +
    entry.id +
    '/records?page=' +
    (offset / pageSize + 1) +
    (step ? '&step=' + step : '') +
    (bucket === undefined ? '' : '&bucket=' + bucket)
  const { value, error, refresh } = useResource<RowPage>(url, (signal) => get(url, signal))
  const numeric = numericColumns(value?.rows.map((r) => r.cells) ?? [])
  const { spec } = entry
  const marked = new Set([spec.group, spec.measure, ...spec.filters.map((f) => f.column)])
  const title = t('Записи таблицы', 'Source records') + ' · ' + data.version
  return (
    <section className="qa-records raw-grid">
      <div className="qa-line">
        <label className="space-toggle">
          <input type="checkbox" checked={spaces} onChange={(e) => setSpaces(e.target.checked)} />
          {t('Показать пробелы', 'Show spaces')}
        </label>
        {value && (
          <div className="qp">
            <Pages offset={offset} count={value.total} move={move} step={pageSize} />
          </div>
        )}
      </div>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : !value ? (
        <Loading />
      ) : (
        <div className="table-scroll" key={offset} role="region" tabIndex={0} aria-label={title}>
          <table>
            <thead>
              <tr>
                <th scope="col">№</th>
                {data.columns.map((name, i) => (
                  <th key={i} scope="col" data-number={numeric[i] || undefined}>
                    <div>{name}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {value.rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.id.toLocaleString(locale(state.lang))}</th>
                  {r.cells.map((cell, i) => (
                    <td
                      key={i}
                      data-number={numeric[i] || undefined}
                      className={marked.has('c' + i) ? 'qa-mark' : ''}
                    >
                      <div>
                        {cell === ''
                          ? '∅'
                          : spaces
                            ? cell.replaceAll(' ', '␣').replaceAll('\t', '⇥')
                            : cell}
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="caption">
        {t('№ — номер записи в версии ', '№ is the record number in version ')}
        {data.version}. {t('∅ — пустое поле.', '∅ marks an empty field.')}
      </p>
    </section>
  )
}

function Drilldown({ close, bucket, ...props }: Props & { close: () => void; bucket: number | null }) {
  const { t, state } = useDail()
  const node = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = node.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const { result, spec } = props.entry
  const group = bucket === null ? undefined : result.groups[bucket]
  const title = group
    ? field(props.data, spec.group) + ' · ' + groupName(group, spec.period, t)
    : t('Записи после отбора', 'Matching records')
  const count = group?.count ?? result.matched
  const used = group?.valid ?? result.valid
  return (
    <dialog className="qa-source" ref={node} aria-label={title} onCancel={close}>
      <div className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="outline" onClick={close}>
          {t('Закрыть', 'Close')} ×
        </button>
      </div>
      <div className="dialog-body">
        {used < count && (
          <p>
            {t(
              'Здесь показаны все отобранные записи. В расчёт вошло ',
              'Showing all matching records. Values used in this calculation · ',
            )}
            {used.toLocaleString(locale(state.lang))} {t('из', 'of')}{' '}
            {count.toLocaleString(locale(state.lang))}.
          </p>
        )}
        <Records {...props} bucket={bucket ?? undefined} />
      </div>
    </dialog>
  )
}

function Breakdown({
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

function Method({ entry, data }: Pick<Props, 'entry' | 'data'>) {
  const { t } = useDail()
  const { result: r, spec } = entry
  const ids = new Set([spec.measure, spec.group, ...spec.filters.map((f) => f.column)])
  return (
    <details className="qa-method">
      <summary>{t('Как посчитано', 'How it was calculated')}</summary>
      <p>
        {data.name} · {data.version} ·{' '}
        {t('Каждая строка учитывается отдельно.', 'Each row is considered separately.')}{' '}
        {spec.metric === 'distinct' &&
          t(
            'Разные непустые значения подсчитаны отдельно в каждой группе и во всей выборке.',
            'Distinct nonempty values are counted separately for each group and for the full selection.',
          )}
        {spec.metric === 'avg' &&
          t(
            'Сумму чисел делим на количество распознанных чисел.',
            'The sum is divided by the number of valid numeric values.',
          )}
        {spec.metric === 'median' &&
          t(
            'Числа упорядочиваем и берём значение посередине. Если чисел чётное количество, берём среднее двух центральных.',
            'We sort the numbers and take the middle value. For an even count, we average the two middle values.',
          )}
        {r.groupCount > r.groups.length &&
          t(
            ' Итог по выборке учитывает и группы за пределами графика.',
            ' The overall value includes groups outside the chart.',
          )}
      </p>
      <p>
        {t(
          'SQL — запрос, который DAIL выполнил на компьютере.',
          'SQL is the query DAIL ran on your computer.',
        )}{' '}
        {t('В запросе src обозначает таблицу.', 'Here src refers to the table.')}{' '}
        {Array.from(ids)
          .filter(Boolean)
          .map((id) => id + ' → ' + field(data, id))
          .join(' · ')}
      </p>
      <pre tabIndex={0}>{r.sql}</pre>
      {r.params.length > 0 && (
        <>
          <b>{t('Параметры запроса', 'Query parameters')}</b>
          <pre tabIndex={0}>{JSON.stringify(r.params, null, 2)}</pre>
        </>
      )}
    </details>
  )
}

export function Answer(props: Props) {
  return <AnswerBody key={props.entry.id} {...props} />
}

export function answerDetails(data: Dataset, entry: Entry, lang: Language, t: T) {
  const { spec, result: r } = entry
  const language = locale(lang)
  const format = new Intl.NumberFormat(language, { maximumSignificantDigits: 12 })
  const average = new Intl.NumberFormat(language, { maximumFractionDigits: 2 })
  const small = new Intl.NumberFormat(language, { maximumSignificantDigits: 3 })
  const n: Format = (v) =>
    v == null
      ? '—'
      : Number.isSafeInteger(v)
        ? (v || 0).toLocaleString(language)
        : spec.metric === 'avg' || spec.metric === 'median'
          ? (Math.abs(v) < 0.1 ? small : average).format(v)
          : format.format(v)
  const ratio: Format = (v) =>
    v == null
      ? '—'
      : v.toLocaleString(language, {
          style: 'percent',
          maximumFractionDigits: Math.abs(v) < 0.0001 ? 6 : 2,
        })
  const summary = insight(entry, t, n, ratio)
  const rows = spec.metric === 'rows'
  const total = n(rows ? r.matched : r.value)
  const title = rows
    ? t('Найдено записей', 'Records found')
    : [metricLabel(spec.metric, t), field(data, spec.measure)].filter(Boolean).join(' · ')
  const scope = [
    spec.filters.length > 0
      ? t('Отобрано записей', 'Matching records') +
        ' · ' +
        n(r.matched) +
        t(' из ', ' of ') +
        n(r.total)
      : spec.measure && t('Всего записей', 'Total records') + ' · ' + n(r.total),
    spec.measure && r.valid !== r.matched && t('В расчёте', 'Used') + ' · ' + n(r.valid),
  ]
    .filter(Boolean)
    .join(' · ')
  return { n, summary, total, title, scope }
}

function AnswerBody(props: Props) {
  const { data, entry } = props
  const { spec, result: r } = entry
  const { state, t } = useDail()
  const [bucket, open] = useState<number | null>()
  const { n, summary, total, title, scope } = answerDetails(data, entry, state.lang, t)
  const rows = spec.metric === 'rows'
  return (
    <section className="qa-answer" aria-label={t('Ответ по данным', 'Answer from your data')}>
      <div className={total.length > 10 ? 'qa-top qa-top-wide' : 'qa-top'}>
        <div>
          <span className="qa-title">{title}</span>
          <strong
            className="qa-total"
            style={total.length > 10 ? { fontSize: `min(46px, ${160 / total.length}cqw)` } : undefined}
          >
            {total}
          </strong>
        </div>
        <div className="qa-summary">
          {summary && <p>{summary}</p>}
          {scope && <span className="caption">{scope}</span>}
        </div>
      </div>
      {!!spec.filters.length && (
        <div className="qa-filters">
          {spec.filters.map((f, i) => (
            <span key={i}>
              {field(data, f.column)} {opLabel(f.op, t)}{' '}
              {f.op !== 'empty' && f.op !== 'filled' && '«' + f.value + '»'}
            </span>
          ))}
        </div>
      )}
      {(!!r.missing || !!r.invalid || !!r.invalidDates || r.precisionWarning) && (
        <div className="qa-warning">
          {(!!r.missing || !!r.invalid) && (
            <p>
              {t('Не вошли в расчёт', 'Excluded from the calculation')} · {t('пропуски', 'missing')}{' '}
              {n(r.missing)}
              {r.invalid
                ? ' · ' + t('не удалось прочитать как число', 'not numeric') + ' ' + n(r.invalid)
                : ''}
              .
            </p>
          )}
          {!!r.invalidDates && (
            <p>
              {t('В группе «Без даты»', 'In the “No valid date” group')} ·{' '}
              {t('пустые даты', 'empty dates')} {n(r.missingDates)} ·{' '}
              {t('не распознано', 'unrecognized')} {n(r.invalidDates - r.missingDates)}.{' '}
              {t('Эти записи остаются в выборке.', 'These records remain in the selection.')}
            </p>
          )}
          {r.precisionWarning && (
            <p>
              {t(
                'Часть чисел показана с округлением. Для точных значений сверь исходные записи.',
                'Some numbers are rounded. Check the original records for exact values.',
              )}
            </p>
          )}
        </div>
      )}
      {props.children}
      {r.groups.length > 0 && <Breakdown data={data} entry={entry} open={open} n={n} />}
      {r.matched > 0 &&
        (rows ? (
          <Records {...props} />
        ) : (
          <button className="outline qa-open" type="button" onClick={() => open(null)}>
            {t('Показать записи', 'Show records')} <Icon>↗</Icon>
          </button>
        ))}
      <Method data={data} entry={entry} />
      {bucket !== undefined && <Drilldown {...props} close={() => open(undefined)} bucket={bucket} />}
    </section>
  )
}
