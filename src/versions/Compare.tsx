import { Ask } from '../assistant/Ask.tsx'
import { useEffect, useRef, useState } from 'react'
import { useDail } from '../ui.tsx'
import { get, pageSize, recordPath, when, type Dataset, type Overview } from '../projects/api.ts'
import { navigate, useResource } from '../projects/library.ts'
import { Back, Loading, Notice, numericColumns } from '../projects/shared.tsx'
import { Chart, Matrix, Pages, useNumbers } from '../quality/Charts.tsx'
import '../quality/panels.css'
import './compare.css'

type Snapshot = {
  sourceVersionId: number
  versionId: number
  version: string
  parentId: number | null
  columns: string[]
  rows: number
  createdAt: string
}
type History = { activeVersionId: number; versions: Snapshot[] }
type Change = { columnId: string; before: string; after: string }
type Difference = {
  changedCells: number
  changedRows: number
  changedHeaders: number
  newEmpty: number
  headers: Change[]
  changes: (Change & { record: number })[]
  total: number
  offset: number
}
type Category = { bucket: string; value: string; count: number; truncated: boolean }
type Result = { total: number; missing: number[]; categories: Category[]; other: number }
type Panel = { snapshot: Snapshot; result: Result }
type Focus = { snapshot: Snapshot; column: number; bucket: string; title: string }
type RecordsPage = { total: number; offset: number; rows: { id: number; values: string[] }[] }

function visible(s: string) {
  return s === ''
    ? '∅'
    : s
        .replaceAll(' ', '␣')
        .replaceAll('\t', '⇥')
        .replaceAll('\r', '␍')
        .replaceAll('\n', '↵')
        .replaceAll('\u00a0', '⍽')
}
const indexOf = (id: string) => Number(id.slice(1))
function columnName(a: Snapshot, b: Snapshot, i: number) {
  return a.columns[i] === b.columns[i] ? a.columns[i]! : a.columns[i] + ' → ' + b.columns[i]
}
function distributionPath(base: string, snapshot: Snapshot) {
  return base + '/' + snapshot.versionId + '/distributions'
}

export function Compare({ project, data }: { project: Overview; data: Dataset }) {
  const { t } = useDail()
  const base = recordPath(project.id, data.id) + '/versions'
  const { value, error, refresh } = useResource<History>(base, (s) => get(base, s))
  const table = 'project/' + project.id + '/' + data.id
  return (
    <>
      <Back onClick={() => navigate(table)}>{t('К таблице', 'Back to table') + ' · ' + data.name}</Back>
      <div className="project-head">
        <div>
          <p className="minor">{project.name}</p>
          <h1>{t('Сравнение версий', 'Compare versions')}</h1>
        </div>
        <button className="outline" type="button" onClick={() => navigate(table + '/prepare')}>
          {t('Подготовка', 'Prepare')} →
        </button>
      </div>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : value ? (
        <Selector base={base} history={value} key={base} />
      ) : (
        <Loading />
      )}
    </>
  )
}

function Selector({ history, base }: { history: History; base: string }) {
  const { t, state } = useDail()
  const { versions, activeVersionId } = history
  const active = versions.find((v) => v.versionId === activeVersionId)
  const [before, pickBefore] = useState(
    active && active.sourceVersionId > 1 ? (active.parentId ?? 1) : 1,
  )
  const [after, pickAfter] = useState(activeVersionId === 1 ? versions[0]!.versionId : activeVersionId)
  const a = versions.find((v) => v.versionId === before)!
  const b = versions.find((v) => v.versionId === after)!
  const swap = () => {
    pickBefore(after)
    pickAfter(before)
  }
  const options = versions.map((v) => (
    <option key={v.versionId} value={v.versionId}>
      {v.version}
      {' · '}
      {when(v.createdAt, state.lang)}
    </option>
  ))
  return (
    <section className="qp vc">
      {versions.length > 1 ? (
        <div>
          <div className="vc-select">
            <label>
              {t('До', 'Before')}
              <select
                aria-label={t('До', 'Before')}
                value={before}
                onChange={(e) =>
                  Number(e.target.value) === after ? swap() : pickBefore(Number(e.target.value))
                }
              >
                {options}
              </select>
            </label>
            <button
              type="button"
              className="outline"
              aria-label={t('Поменять версии местами', 'Swap versions')}
              onClick={swap}
            >
              ⇄
            </button>
            <label>
              {t('После', 'After')}
              <select
                aria-label={t('После', 'After')}
                value={after}
                onChange={(e) =>
                  Number(e.target.value) === before ? swap() : pickAfter(Number(e.target.value))
                }
              >
                {options}
              </select>
            </label>
          </div>
          <p className="caption">
            {t('Сейчас открыта', 'Current version')} V{activeVersionId}.{' '}
            {t('Сравнение не меняет рабочую версию.', 'Comparing versions does not change it.')}
          </p>
        </div>
      ) : (
        <p className="caption">
          {t(
            'Доступен оригинал V1. После сохранения изменений здесь можно будет сравнить две версии.',
            'Only the original V1 is available. Save changes to compare two versions here.',
          )}
        </p>
      )}
      <Comparison key={before + '-' + after} a={a} b={b} base={base} />
    </section>
  )
}

type Pair = { a: Snapshot; b: Snapshot; base: string }
const diffPath = (base: string, a: Snapshot, b: Snapshot, offset: number) =>
  base + '/' + a.versionId + '/compare/' + b.versionId + '?offset=' + offset + '&limit=' + pageSize

function Comparison({ a, b, base }: Pair) {
  const { t } = useDail()
  const different = a.sourceVersionId !== b.sourceVersionId
  const path = a === b || different ? '' : diffPath(base, a, b, 0)
  const { value, error, refresh } = useResource<Difference>(path, (s) => get(path, s))
  if (error) return <Notice error={error} retry={refresh} />
  if (path && !value) return <Loading />
  const first = value?.changes[0] ?? value?.headers[0]
  return (
    <>
      {different && (
        <p className="qa-note">
          {t(
            'Это разные выгрузки. Номера строк могут относиться к разным записям. Сравнивай количество строк, категории и пропуски на графиках.',
            'These uploads may contain different records at the same row number. Compare row counts, category frequencies and missing values below.',
          )}
        </p>
      )}
      {value && <Changes a={a} b={b} base={base} diff={value} />}
      <Charts a={a} b={b} base={base} initial={first?.columnId ?? 'c0'} />
    </>
  )
}

function Changes({ a, b, base, diff }: Pair & { diff: Difference }) {
  const { t, n } = useNumbers()
  const [offset, move] = useState(0)
  const path = offset ? diffPath(base, a, b, offset) : ''
  const { value, error, refresh } = useResource<Difference>(path, (s) => get(path, s))
  const page = offset ? value : diff
  const before = t('До', 'Before') + ' ' + a.version
  const after = t('После', 'After') + ' ' + b.version
  const facts: [string, number][] = [
    [t('Изменено заголовков', 'Headers changed'), diff.changedHeaders],
    [t('Изменено ячеек', 'Cells changed'), diff.changedCells],
    [t('Затронуто записей', 'Records affected'), diff.changedRows],
    [t('Новых пустых ячеек', 'New empty cells'), diff.newEmpty],
  ]
  return (
    <>
      <div className="qp-overview">
        <dl className="qp-facts">
          {facts.map(([name, total]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{n(total)}</dd>
            </div>
          ))}
        </dl>
      </div>
      {!diff.changedHeaders && !diff.changedCells ? (
        <p className="caption">
          {t('Заголовки и значения совпадают.', 'Headers and values are identical.')}
        </p>
      ) : (
        <div className="qp-block vc-changes">
          {!!diff.changedHeaders && (
            <>
              <h3>{t('Изменённые заголовки', 'Changed headers')}</h3>
              <Matrix
                caption={t('Изменённые заголовки', 'Changed headers')}
                numeric={[0]}
                labels={[t('№ столбца', 'Column no.'), before, after]}
                rows={diff.headers.map((h) => [
                  n(indexOf(h.columnId) + 1),
                  <code>{visible(h.before)}</code>,
                  <code>{visible(h.after)}</code>,
                ])}
              />
            </>
          )}
          {!!diff.changedCells && (
            <>
              <div className="qp-row">
                <h3>{t('Изменённые ячейки', 'Changed cells')}</h3>
                <Pages offset={offset} step={pageSize} count={diff.total} move={move} />
              </div>
              {error ? (
                <Notice error={error} retry={refresh} />
              ) : page ? (
                <Matrix
                  caption={t('Изменённые ячейки', 'Changed cells')}
                  numeric={[0]}
                  labels={[t('№ записи', 'Record no.'), t('Столбец', 'Column'), before, after]}
                  rows={page.changes.map((c) => [
                    n(c.record),
                    <div className="qp-wrap">{columnName(a, b, indexOf(c.columnId))}</div>,
                    <code>{visible(c.before)}</code>,
                    <code>{visible(c.after)}</code>,
                  ])}
                />
              ) : (
                <Loading />
              )}
            </>
          )}
          <SpaceGuide
            values={[...diff.headers, ...(page?.changes ?? [])].flatMap((c) => [c.before, c.after])}
          />
        </div>
      )}
    </>
  )
}

function SpaceGuide({ values }: { values: string[] }) {
  const { t } = useDail()
  const marks = [
    values.some((s) => s.includes(' ')) && t('␣ — пробел', '␣ space'),
    values.some((s) => s.includes('\u00a0')) && t('⍽ — неразрывный пробел', '⍽ non-breaking space'),
    values.some((s) => s.includes('\t')) && t('⇥ — табуляция', '⇥ tab'),
    values.some((s) => /[\r\n]/.test(s)) && t('↵ и ␍ — переносы строк', '↵ and ␍ line endings'),
    values.includes('') && t('∅ — пустая ячейка', '∅ empty cell'),
  ].filter(Boolean)
  return marks.length ? <p className="caption">{marks.join(' · ')}</p> : null
}

function useDistribution(base: string, snapshot: Snapshot, columnId: string, enabled = true) {
  const path = enabled ? distributionPath(base, snapshot) + '?column_id=' + columnId : ''
  return useResource<Result>(path, (s) => get(path, s))
}

function Charts({ a, b, base, initial }: Pair & { initial: string }) {
  const { t, n } = useNumbers()
  const [columnId, choose] = useState(initial)
  const [focus, show] = useState<Focus>()
  const left = useDistribution(base, a, columnId)
  const right = useDistribution(base, b, columnId, a !== b)
  const column = indexOf(columnId)
  const panels: Panel[] = []
  if (left.value) panels.push({ snapshot: a, result: left.value })
  if (right.value) panels.push({ snapshot: b, result: right.value })
  const error = left.error ?? right.error
  return (
    <>
      <div className="qp-toolbar">
        <label>
          {t('Столбец для сравнения', 'Comparison column')}
          <select
            aria-label={t('Столбец для сравнения', 'Comparison column')}
            value={columnId}
            onChange={(e) => choose(e.target.value)}
          >
            {a.columns.map((_, i) => (
              <option key={i} value={'c' + i}>
                {columnName(a, b, i)}
              </option>
            ))}
          </select>
        </label>
        <p className="caption">
          {t('Записей', 'Records')} · {n(a.rows)}
          {a !== b &&
            (a.rows === b.rows
              ? t(' в каждой версии', ' in each version')
              : ' (' + a.version + ') / ' + n(b.rows) + ' (' + b.version + ')')}
        </p>
        {a.sourceVersionId === b.sourceVersionId && (
          <Ask
            section="comparison"
            columnId={columnId}
            beforeId={a === b ? undefined : a.versionId}
            afterId={a === b ? undefined : b.versionId}
          />
        )}
      </div>
      {error ? (
        <Notice
          error={error}
          retry={() => {
            if (left.error) left.refresh()
            if (right.error) right.refresh()
          }}
        />
      ) : !left.value || (a !== b && !right.value) ? (
        <Loading />
      ) : !a.rows || !b.rows ? (
        <p className="caption">
          {t(
            'В одной из версий есть только заголовки. Для построения графиков нужны записи.',
            'One version has only headers. Charts need records.',
          )}
        </p>
      ) : (
        <>
          <CategoryChart panels={panels} column={column} show={show} />
          <MissingChart panels={panels} show={show} />
        </>
      )}
      {focus && <Records base={base} focus={focus} close={() => show(undefined)} />}
    </>
  )
}

type GraphProps = { panels: Panel[]; show: (focus: Focus) => void }
function CategoryChart({ panels, column, show }: GraphProps & { column: number }) {
  const { t, fraction, n, pct } = useNumbers()
  const groups = panels.map(({ snapshot, result }) => {
    const items = result.categories.map((c) => ({
      bucket: c.bucket,
      title: c.truncated ? '#' + c.bucket + ' · ' + visible(c.value) + '…' : visible(c.value),
      count: c.count,
    }))
    if (result.other > 0)
      items.push({ bucket: 'other', title: t('∑ Остальные', '∑ Other'), count: result.other })
    items.push({
      bucket: 'missing',
      title: t('∅ Пусто', '∅ Missing'),
      count: result.missing[column]!,
    })
    return { snapshot, total: result.total, items }
  })
  const max = Math.max(1, ...groups.flatMap((g) => g.items.map((p) => p.count)))
  return (
    <div className="qp-block">
      <Chart
        title={t('Частоты категорий', 'Category frequencies')}
        numeric={[3, 4]}
        axis={t(
          'Для каждой категории показаны число записей и доля от общего числа в версии. Нажми на столбец, чтобы увидеть записи.',
          'Each category shows its count and share of all records in that version. Select a bar to see the records.',
        )}
        labels={[
          t('Версия', 'Version'),
          t('Столбец', 'Column'),
          t('Категория', 'Category'),
          t('Записей', 'Records'),
          t('Доля', 'Share'),
        ]}
        rows={groups.flatMap(({ snapshot, total, items }) =>
          items.map(({ bucket, title, count }) => [
            snapshot.version,
            <div className="qp-wrap">{snapshot.columns[column]}</div>,
            <code>{title}</code>,
            count ? (
              <button
                type="button"
                className="qp-link"
                onClick={() => show({ snapshot, column, bucket, title })}
              >
                {n(count)}
              </button>
            ) : (
              n(count)
            ),
            pct(count, total),
          ]),
        )}
      >
        <div className="vc-frequencies">
          {groups.map(({ snapshot, total, items }, side) => (
            <section key={snapshot.version} data-side={side}>
              <div className="vc-label">
                {snapshot.version} · {snapshot.columns[column]}
              </div>
              <div
                className="vc-scroll"
                tabIndex={0}
                role="region"
                aria-label={snapshot.version + ' · ' + snapshot.columns[column]}
              >
                <div className="vc-columns">
                  {items.map(({ bucket, title, count }) => {
                    const text = snapshot.version + ' · ' + title + ' · ' + fraction(count, total)
                    return (
                      <button
                        key={bucket}
                        type="button"
                        data-bucket={bucket}
                        title={text}
                        aria-label={text}
                        disabled={!count}
                        onClick={() => show({ snapshot, column, bucket, title })}
                      >
                        <span className="vc-scale">
                          <span style={{ height: (count * 100) / max + '%' }}>
                            <b>{n(count)}</b>
                          </span>
                        </span>
                        <span className="vc-key">{title}</span>
                        <small>{pct(count, total)}</small>
                      </button>
                    )
                  })}
                </div>
              </div>
            </section>
          ))}
        </div>
      </Chart>
      {groups.some((g) => g.items.some((p) => p.bucket === 'other')) && (
        <p className="caption">
          {t(
            'Для каждой версии отдельно выделены 10 самых частых значений. Остальные непустые значения объединены.',
            'Each version shows its 10 most frequent values. Other non-empty values are grouped together.',
          )}
        </p>
      )}
      {panels.some((panel) => panel.result.categories.some((p) => p.truncated)) && (
        <p className="caption">
          {t(
            'У длинных подписей указан номер. Для подсчёта взяты полные значения.',
            'Long labels include their rank. Counts use the full values.',
          )}
        </p>
      )}
      <SpaceGuide values={panels.flatMap((p) => p.result.categories.map((c) => c.value))} />
    </div>
  )
}

function MissingChart({ panels, show }: GraphProps) {
  const { t, n, pct, fraction } = useNumbers()
  const names = panels[0]!.snapshot.columns
  const title = t('Пустые ячейки', 'Empty cells')
  return (
    <div className="qp-block">
      <Chart
        title={t('Доли пропусков', 'Missing shares')}
        numeric={[2, 3, 4]}
        axis={t(
          'Доля пустых ячеек от всех записей версии. Ячейки с пробелами считаются заполненными.',
          'Share of all records with an empty cell. Cells containing spaces count as filled.',
        )}
        labels={[
          t('Версия', 'Version'),
          t('Столбец', 'Column'),
          title,
          t('Записей', 'Records'),
          t('Доля', 'Share'),
        ]}
        rows={names.flatMap((_, column) =>
          panels.map(({ snapshot, result }) => {
            const count = result.missing[column]!
            return [
              snapshot.version,
              <div className="qp-wrap">{snapshot.columns[column]}</div>,
              count ? (
                <button
                  type="button"
                  className="qp-link"
                  onClick={() => show({ snapshot, column, bucket: 'missing', title })}
                >
                  {n(count)}
                </button>
              ) : (
                n(count)
              ),
              n(result.total),
              pct(count, result.total),
            ]
          }),
        )}
      >
        <div
          className="vc-fields"
          role="region"
          aria-label={t('Пропуски по столбцам', 'Missing by column')}
          tabIndex={0}
        >
          {names.map((_, column) => (
            <div key={column}>
              {panels.map(({ snapshot, result }, side) => {
                const count = result.missing[column]!
                const name = snapshot.version + ' · ' + snapshot.columns[column]
                const text = name + ' · ' + title + ' · ' + fraction(count, result.total)
                const item = (
                  <>
                    <span>{name}</span>
                    <span className="vc-track">
                      <i style={{ width: (100 * count) / result.total + '%' }} />
                    </span>
                    <b>
                      <span>
                        {n(count)} / {n(result.total)}
                      </span>{' '}
                      <span>{pct(count, result.total)}</span>
                    </b>
                  </>
                )
                return count ? (
                  <button
                    type="button"
                    className="vc-line"
                    key={side}
                    title={text}
                    aria-label={text}
                    data-side={side}
                    onClick={() => show({ snapshot, column, bucket: 'missing', title })}
                  >
                    {item}
                  </button>
                ) : (
                  <div className="vc-line" key={side} title={text} data-side={side}>
                    {item}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </Chart>
    </div>
  )
}

function Records({ focus, base, close }: { focus: Focus; base: string; close: () => void }) {
  const { t, n } = useNumbers()
  const { snapshot, column, bucket, title } = focus
  const dialog = useRef<HTMLDialogElement>(null)
  const [offset, move] = useState(0)
  const path =
    distributionPath(base, snapshot) +
    '/rows?' +
    new URLSearchParams({
      column_id: 'c' + column,
      bucket,
      offset: String(offset),
      limit: String(pageSize),
    })
  const { value, error, refresh } = useResource<RecordsPage>(path, (s) => get(path, s))
  const numeric = numericColumns(value?.rows.map((r) => r.values) ?? [])
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog className="vc-records" ref={dialog} onCancel={close} aria-labelledby="vc-record-title">
      <div className="qp-row">
        <p className="minor">
          {snapshot.version} · {snapshot.columns[column]}
        </p>
        <button type="button" className="outline" onClick={close}>
          {t('Закрыть', 'Close')} ×
        </button>
      </div>
      <h2 id="vc-record-title">{title}</h2>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : value ? (
        <div className="raw-grid">
          <div className="qp-row">
            <h3>{t('Исходные номера записей', 'Original record numbers')}</h3>
            <Pages offset={offset} step={pageSize} move={move} count={value.total} />
          </div>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
            <table>
              <thead>
                <tr>
                  <th scope="col">№</th>
                  {snapshot.columns.map((v, i) => (
                    <th key={i} scope="col" data-number={numeric[i] || undefined}>
                      <div>{v}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {value.rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{n(r.id)}</th>
                    {r.values.map((v, i) => (
                      <td
                        key={i}
                        className={column === i ? 'vc-hit' : ''}
                        data-number={numeric[i] || undefined}
                      >
                        <div>{visible(v)}</div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <SpaceGuide values={value.rows.flatMap((r) => r.values)} />
        </div>
      ) : (
        <Loading />
      )}
    </dialog>
  )
}
