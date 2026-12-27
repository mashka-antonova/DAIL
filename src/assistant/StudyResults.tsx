import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, useDail } from '../ui.tsx'
import { get, pageSize, when } from '../projects/api.ts'
import { navigate, useResource } from '../projects/library.ts'
import { Loading, Notice, numericColumns } from '../projects/shared.tsx'
import { Bars, Pages, useNumbers } from '../quality/Charts.tsx'
import '../quality/panels.css'
import { columnOf, methodOf, nameOf, type Audit, type Counts, type Run, type Task } from './studies.ts'

type Context = { task: Task; path: string; table: string }
type ResultProps = Context & { run: Run }
type Group = { title: string; bucket: string }

function Modal({
  title,
  rows,
  close,
  children,
}: {
  title: string
  rows?: boolean
  close: () => void
  children: ReactNode
}) {
  const { t } = useDail()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = ref.current!
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog className={rows ? 'is-rows' : 'protocol'} onCancel={close} ref={ref} aria-label={title}>
      <div className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="outline" onClick={close}>
          {t('Закрыть', 'Close')} ×
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  )
}

export function Protocol({
  run,
  path,
  task,
  close,
}: Omit<ResultProps, 'table'> & { close: () => void }) {
  const { t, state } = useDail()
  const url = path + '/runs/' + run.id + '/protocol?lang=' + state.lang
  const { value, error, refresh } = useResource<{ text: string }>(url, (signal) => get(url, signal))
  function download(text: string) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
    link.download =
      'DAIL-' + run.kind + '-v' + task.versionId + '-' + run.id.slice(0, 8) + '.' + state.lang + '.md'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return (
    <Modal title={t('Протокол этапа', 'Step report')} close={close}>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : !value ? (
        <Loading />
      ) : (
        <>
          <div className="dialog-intro">
            <span className="caption">
              {nameOf(run.kind, t)} · {when(run.time, state.lang)}
            </span>
            <button type="button" className="primary" onClick={() => download(value.text)}>
              {t('Скачать Markdown', 'Download Markdown')} <Icon>↓</Icon>
            </button>
          </div>
          <pre className="is-text">{value.text}</pre>
        </>
      )}
    </Modal>
  )
}

export function History({ task, path }: Pick<Context, 'task' | 'path'>) {
  const { t, state } = useDail()
  const [selected, open] = useState<Run>()
  const { n } = useNumbers()
  if (!task.history.length) return null
  return (
    <details className="is-history">
      <summary>
        {t('История запусков', 'Run history')} · {n(task.history.length)}
      </summary>
      {task.history.map((run) => (
        <button key={run.id} type="button" onClick={() => open(run)}>
          <span>
            {nameOf(run.kind, t)}{' '}
            {run.params.columnId && ' · ' + columnOf(task.columns, run.params.columnId)}
            {run.params.deduplicate && ' · ' + t('Без повторов', 'Without repeats')}
          </span>
          <span className="caption">
            {t('Редакция', 'Revision')} {run.revision} · {when(run.time, state.lang)}
          </span>
          <Icon>↗</Icon>
        </button>
      ))}
      {selected && <Protocol task={task} path={path} run={selected} close={() => open(undefined)} />}
    </details>
  )
}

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

function Records({
  task,
  path,
  run,
  group,
  close,
}: Omit<ResultProps, 'table'> & { group: Group; close: () => void }) {
  const { n, t } = useNumbers()
  const [offset, move] = useState(0)
  const url =
    path +
    '/runs/' +
    run.id +
    '/rows?' +
    new URLSearchParams({ bucket: group.bucket, offset: String(offset) })
  const { value, error, refresh } = useResource<{
    total: number
    rows: { id: number; values: string[] }[]
  }>(url, (s) => get(url, s))
  const selected = run.params.columnId
  const numeric = numericColumns(value?.rows.map((r) => r.values) ?? [])
  return (
    <Modal rows title={group.title} close={close}>
      <div className="inline">
        <span className="minor">
          {t('Исходные записи', 'Source records')} · V{task.versionId} ·{' '}
          {columnOf(task.columns, selected)}
        </span>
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
        <div className="raw-grid">
          <div className="table-scroll" tabIndex={0} role="region" aria-label={group.title}>
            <table>
              <thead>
                <tr>
                  <th scope="col">№</th>
                  {task.columns.map((name, i) => (
                    <th key={i} scope="col" data-number={numeric[i] || undefined}>
                      <div>{name}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {value.rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{n(r.id)}</th>
                    {r.values.map((cell, i) => (
                      <td
                        key={i}
                        data-number={numeric[i] || undefined}
                        className={selected === 'c' + i ? 'is-hit' : ''}
                      >
                        <div>{visible(cell)}</div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="caption">
            {t(
              '∅ — пустое поле. ␣ — пробел. № — номер записи в таблице.',
              '∅ marks an empty field. ␣ marks a space. № is the record number.',
            )}
          </p>
        </div>
      )}
    </Modal>
  )
}

function Frequencies({
  result,
  show,
  column,
}: {
  result: Counts
  show: (group: Group) => void
  column?: string
}) {
  const { n, t, pct } = useNumbers()
  const { categories, total, other, missing, excluded } = result
  const groups = categories.map(({ bucket, value, count, truncated }) => ({
    bucket,
    count,
    title: visible(value) + (truncated ? '…' : ''),
  }))
  if (other) groups.push({ bucket: 'other', title: t('∑ Остальные', '∑ Other'), count: other })
  if (missing) groups.push({ bucket: 'missing', title: t('∅ Не указано', '∅ Missing'), count: missing })
  return (
    <>
      {total > 0 && (
        <figure className="is-bars">
          <figcaption className="inline">
            <b>{column}</b>
            <span className="caption">
              {t('Записей в расчёте', 'Records counted')} · {n(total)}
            </span>
          </figcaption>
          {groups.map((item) => (
            <button
              key={item.bucket}
              type="button"
              data-bucket={item.bucket}
              title={item.title + ' · ' + n(item.count)}
              onClick={() => show(item)}
            >
              <span>{item.title}</span>
              <span className="track">
                <span className="fill" style={{ width: (item.count / total) * 100 + '%' }} />
              </span>
              <b>{n(item.count)}</b>
              <span className="caption">{pct(item.count, total)}</span>
              <Icon>↗</Icon>
            </button>
          ))}
          <p className="caption">
            {t(
              'Доля от всех записей в расчёте. Нажми на полосу, чтобы открыть записи.',
              'Shares use all records counted. Select a bar to see the records.',
            )}{' '}
            {!!other &&
              t(
                'Показаны 10 самых частых значений, остальные объединены.',
                'Showing the top ten values and grouping the rest.',
              )}
          </p>
        </figure>
      )}
      {!!excluded && (
        <p className="caption">
          {t('Исключено из расчёта полных повторов', 'Exact repeats excluded here')} · {n(excluded)}.{' '}
          {t('В таблице сохранены все записи.', 'All source records are retained.')}
        </p>
      )}
    </>
  )
}

function Metrics({ items }: { items: [string, number | null][] }) {
  const { n, t } = useNumbers()
  return (
    <dl className="is-totals">
      {items.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value == null ? t('Нет проверки', 'Not checked') : n(value)}</dd>
        </div>
      ))}
    </dl>
  )
}

function QualitySummary({
  result,
  link,
  columns,
}: {
  result: Audit
  link?: string
  columns: string[]
}) {
  const { t, fraction, n } = useNumbers()
  const [offset, move] = useState(0)
  const fields = columns
    .map((name, i) => ({ name, value: result.missingByColumn[i] ?? 0 }))
    .filter((item) => item.value)
    .sort((a, b) => b.value - a.value)
  return (
    <>
      <Metrics
        items={[
          [t('Пустых ячеек по правилам', 'Missing cells by rule'), result.missing],
          [t('Групп совпадений', 'Exact match groups'), result.groups],
          [t('Записей в группах', 'Records in groups'), result.participants],
          [t('Повторов сверх первого', 'Extra repeats'), result.repeats],
        ]}
      />
      <div className="is-complete">
        <div className="inline">
          <span>{t('Полностью заполненные записи', 'Complete records')}</span>
          <b>{fraction(result.complete, result.total)}</b>
        </div>
        {result.total > 0 && (
          <span className="track">
            <span className="fill" style={{ width: (result.complete / result.total) * 100 + '%' }} />
          </span>
        )}
      </div>
      {!!fields.length && (
        <div className="qp">
          <Bars
            title={t('Доля пропусков по столбцам', 'Missing rate by column')}
            axis={
              t(
                'Только столбцы с пропусками. Всего записей',
                'Only columns with missing values. Total records',
              ) +
              ' · ' +
              n(result.total)
            }
            items={fields.slice(offset, offset + 10)}
            total={result.total}
            rate
          />
          {fields.length > 10 && <Pages offset={offset} count={fields.length} step={10} move={move} />}
        </div>
      )}
      <div className="actions">
        {link && (
          <button className="outline" onClick={() => navigate(link)}>
            {t('Открыть аудит', 'Open audit')} <Icon>↗</Icon>
          </button>
        )}
        {result.reused && (
          <p className="caption">
            {t('Использован подходящий аудит этой версии.', 'Used a matching audit for this version.')}
          </p>
        )}
      </div>
    </>
  )
}

export function StudyResult({ task, table, path, run }: ResultProps) {
  const { state, t } = useDail()
  const [group, show] = useState<Group>()
  const { result } = run
  const column = columnOf(task.columns, result.columnId)
  return (
    <>
      <div className="is-stack">
        <h2>{result.summary[state.lang]}</h2>
        {result.limitation[state.lang] && <p className="is-caution">{result.limitation[state.lang]}</p>}
      </div>
      {run.kind === 'schema' && (
        <>
          <Metrics
            items={[
              [t('Записей', 'Records'), result.total],
              [t('Столбцов', 'Columns'), run.result.fields],
            ]}
          />
          <details className="is-columns">
            <summary>{t('Столбцы таблицы', 'Table columns')}</summary>
            <ol>
              {task.columns.map((name, i) => (
                <li key={i}>{name}</li>
              ))}
            </ol>
          </details>
        </>
      )}
      {run.kind === 'audit' && (
        <QualitySummary
          columns={task.columns}
          result={run.result}
          link={task.active ? table + '/quality/' + run.result.auditId : undefined}
        />
      )}
      {run.kind === 'counts' && (
        <>
          <p className="caption">{methodOf(run.params, t)}</p>
          <Frequencies result={run.result} column={column} show={show} />
          {group && (
            <Records task={task} path={path} run={run} group={group} close={() => show(undefined)} />
          )}
        </>
      )}
      {run.kind === 'preview' && (
        <>
          <Metrics
            items={[
              [t('Изменится ячеек', 'Cells to change'), run.result.changedCells],
              [t('Затронуто записей', 'Records affected'), run.result.changedRows],
              [t('Новых пустых ячеек', 'Newly empty cells'), run.result.newEmpty],
              [t('Лишних написаний', 'Extra spellings'), run.result.mergedValues],
            ]}
          />
          {task.active && (
            <div className="actions">
              <button className="outline" onClick={() => navigate(table + '/prepare')}>
                {t('Открыть подготовку', 'Open preparation')} <Icon>↗</Icon>
              </button>
              <span className="caption">{t('Таблица не изменилась.', 'Table unchanged.')}</span>
            </div>
          )}
        </>
      )}
    </>
  )
}
