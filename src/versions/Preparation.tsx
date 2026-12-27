import { Ask, useFocusedColumn } from '../assistant/Ask.tsx'
import { useEffect, useRef, useState } from 'react'
import { useDail } from '../ui.tsx'
import {
  get,
  number,
  pageSize,
  post,
  problem,
  recordPath,
  when,
  type Dataset,
  type Issue,
  type Overview,
} from '../projects/api.ts'
import { navigate, useResource } from '../projects/library.ts'
import { Back, Loading, Notice } from '../projects/shared.tsx'
import type { Run, Summary } from '../quality/types.ts'
import { label } from '../quality/words.ts'
import './preparation.css'

type Action =
  { kind: 'trim_text'; columnId: string } | { kind: 'rename_column'; columnId: string; newName: string }
type Delta = { columnId: string; before: string; after: string }
type Counts = { changedCells: number; newEmpty: number; mergedValues: number; mergedGroups: number }
type Preview = Counts & {
  id: string
  changedRows: number
  changedHeaders: number
  headers: Delta[]
  columns: (Counts & { columnId: string; name: string })[]
  changes: (Delta & { record: number })[]
  offset: number
  total: number
  expiresAt: string
}
type Created = { versionId: number; version: string; parentId: number; sourceRunId: string | null }
type Props = { project: Overview; data: Dataset; runId?: string }

const actionId = (a: Action) => a.kind + '/' + a.columnId
const original = (data: Dataset, columnId: string) => data.columns[Number(columnId.slice(1))]!
// Match the Python and Arrow definition used by trim_text, including record separators.
const visible = (s: string) =>
  s === ''
    ? '∅'
    : s.replace(/[\p{White_Space}\u001c-\u001f]/gu, (c) =>
        c === '\t' ? '⇥' : c === '\n' ? '↵' : c === '\r' ? '␍' : c === ' ' ? '␣' : '⍽',
      )
const displayName = (s: string) =>
  s.replace(/^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$|[\t\n\r]/gu, visible)
const blank = (s: string) => /^[\p{White_Space}\u001c-\u001f]*$/u.test(s)
const outdated = (issue?: Issue) =>
  !!issue && ['preview_expired', 'preview_stale', 'version_changed'].includes(issue.code)

function useCopy() {
  const {
    t,
    state: { lang },
  } = useDail()
  const n = (v: number) => number(v, lang)
  const title = (kind: Action['kind']) =>
    kind === 'trim_text'
      ? t('Убрать пробелы по краям', 'Trim outer whitespace')
      : t('Переименовать столбец', 'Rename column')
  return { t, lang, n, title }
}

function Recommendations({
  run,
  actions,
  add,
  disabled,
}: {
  run: Run | null
  actions: Action[]
  add: (a: Action) => void
  disabled: boolean
}) {
  const { t, n, lang, title } = useCopy()
  const [query, search] = useState('')
  if (!run)
    return (
      <p className="caption">
        {t(
          'Для рекомендаций открой «Качество данных» и запусти аудит этой версии. Можно сразу добавить действия вручную.',
          'For suggestions, open Data quality and run an audit of this version. You can also add actions manually now.',
        )}
      </p>
    )
  const suggestions: { action: Action; detail: string }[] = []
  const padded = new Map(
    run.findings.filter((f) => f.code === 'spaces').map((f) => [f.columns[0], f.count]),
  )
  for (const p of run.profiles) {
    const columnId = 'c' + p.index
    const outer = padded.get(p.index) ?? 0
    // The audit counts all-whitespace strings separately from padded values.
    if (outer + p.space > 0) {
      const detail = [t('Ячеек', 'Cells') + ' · ' + n(outer + p.space)]
      if (p.space) detail.push(t('Станут пустыми', 'Will become empty') + ' · ' + n(p.space))
      suggestions.push({ action: { kind: 'trim_text', columnId }, detail: detail.join('   /   ') })
    }
  }
  for (const p of run.profiles) {
    if (!p.headerIssues.length) continue
    const columnId = 'c' + p.index
    const newName = p.suggested === original(run.data, columnId) ? '' : p.suggested
    suggestions.push({
      action: { kind: 'rename_column', columnId, newName },
      detail: p.headerIssues.map((code) => label(code, t)).join(' · '),
    })
  }
  const filtered = suggestions.filter(({ action }) =>
    original(run.data, action.columnId).toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <p className="caption">
        {t('По итогам аудита', 'Based on the audit')} · {when(run.time, lang)}
      </p>
      {!suggestions.length ? (
        <p>
          {t(
            'Аудит не выявил проблем с заголовками или крайними пробелами.',
            'The audit found no header or outer whitespace issues.',
          )}
        </p>
      ) : (
        <>
          {suggestions.length > 8 && (
            <input
              type="search"
              aria-label={t('Поиск по столбцам', 'Search columns')}
              placeholder={t('Поиск по столбцам', 'Search columns')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          )}
          <div className="prep-list" role="list">
            {filtered.map(({ action, detail }) => {
              const name = original(run.data, action.columnId)
              const chosen = actions.some((a) => actionId(a) === actionId(action))
              const rename = action.kind === 'rename_column'
              return (
                <div key={actionId(action)} role="listitem" className="prep-recommend">
                  <div>
                    <b className="prep-name">{displayName(name)}</b>
                    {rename && action.newName && (
                      <>
                        {' '}
                        → <span className="prep-target">{visible(action.newName)}</span>
                      </>
                    )}
                    <p>{title(action.kind)}</p>
                    <p className="caption">{detail}</p>
                  </div>
                  <button
                    type="button"
                    className="link"
                    disabled={chosen || disabled}
                    aria-label={title(action.kind) + ' · ' + name}
                    onClick={() => add(action)}
                  >
                    {chosen ? t('В плане', 'In plan') : t('+ Добавить', '+ Add')}
                  </button>
                </div>
              )
            })}
          </div>
          {!filtered.length && <p className="caption">{t('Ничего не найдено.', 'No matches.')}</p>}
        </>
      )}
      <p className="caption">
        {t(
          'Все замечания и решения — в разделе «Качество данных».',
          'See Data quality for all findings and decisions.',
        )}
      </p>
    </>
  )
}

function Plan({
  data,
  actions,
  change,
  preview,
  busy,
}: {
  data: Dataset
  actions: Action[]
  change: (actions: Action[]) => void
  preview: () => void
  busy: boolean
}) {
  const { t, n, title } = useCopy()
  const [columnId, setColumn] = useState('c0')
  useFocusedColumn(columnId)
  const [kind, setKind] = useState<Action['kind']>('trim_text')
  const [newName, name] = useState('')
  const [draft, edit] = useState(false)
  const candidate: Action = kind === 'trim_text' ? { kind, columnId } : { kind, columnId, newName }
  const duplicate = actions.some((a) => actionId(a) === actionId(candidate))
  const names = data.columns.slice()
  for (const action of actions) {
    if (action.kind === 'rename_column') names[Number(action.columnId.slice(1))] = action.newName
  }
  const invalid = names.some(blank) || new Set(names).size !== names.length
  function reset() {
    edit(false)
    name('')
    setKind('trim_text')
  }
  return (
    <section className="prep-plan">
      <div className="prep-tools">
        <h2>
          {t('План изменений', 'Change plan')} <span>· {n(actions.length)}</span>
        </h2>
        {!!actions.length && (
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => {
              change([])
              reset()
            }}
          >
            {t('Очистить план', 'Clear plan')}
          </button>
        )}
      </div>
      {!actions.length ? (
        <p className="caption">
          {t(
            'Добавь рекомендации или выбери действия вручную. Все изменения сохранятся вместе в одной новой версии.',
            'Add suggestions or select actions manually. All changes will be saved together as one new version.',
          )}
        </p>
      ) : (
        <div className="prep-list">
          {actions.map((a, i) => {
            const col = original(data, a.columnId)
            const invalidName =
              a.kind === 'rename_column' &&
              (blank(a.newName) || names.indexOf(a.newName) !== names.lastIndexOf(a.newName))
            return (
              <div className="prep-action" key={actionId(a)}>
                <span className="minor">{i + 1}</span>
                <div>
                  <b className="prep-name">{displayName(col)}</b>
                  {a.kind === 'trim_text' ? (
                    <p>{title(a.kind)}</p>
                  ) : (
                    <label>
                      {t('Новое название', 'New name')}
                      <input
                        aria-label={t('Новое название', 'New name') + ' · ' + col}
                        maxLength={1000}
                        value={a.newName}
                        disabled={busy}
                        aria-invalid={invalidName}
                        onChange={(e) =>
                          change(actions.map((x) => (x === a ? { ...a, newName: e.target.value } : x)))
                        }
                      />
                    </label>
                  )}
                </div>
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  aria-label={t('Убрать действие', 'Remove action') + ' ' + (i + 1) + ' · ' + col}
                  onClick={() => change(actions.filter((x) => x !== a))}
                >
                  {t('Убрать', 'Remove')}
                </button>
              </div>
            )
          })}
        </div>
      )}
      {invalid && (
        <p role="alert" className="notice">
          {t(
            'Проверь названия. У каждого столбца должно быть своё непустое название.',
            'Check the names. Each column needs a unique, non-empty name.',
          )}
        </p>
      )}
      <form
        className="prep-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (duplicate || busy || (kind === 'rename_column' && blank(newName))) return
          change([...actions, candidate])
          reset()
        }}
      >
        <h3>{t('Добавить вручную', 'Add manually')}</h3>
        <div className="prep-fields">
          <label>
            {t('Столбец', 'Column')}
            <select
              value={columnId}
              disabled={busy}
              onChange={(e) => {
                setColumn(e.target.value)
                name('')
                edit(true)
              }}
            >
              {data.columns.map((col, i) => (
                <option key={i} value={'c' + i}>
                  {displayName(col)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Действие', 'Action')}
            <select
              value={kind}
              disabled={busy}
              onChange={(e) => {
                setKind(e.target.value as Action['kind'])
                edit(true)
              }}
            >
              <option value="trim_text">{title('trim_text')}</option>
              <option value="rename_column">{title('rename_column')}</option>
            </select>
          </label>
        </div>
        {kind === 'rename_column' ? (
          <label>
            {t('Новое название', 'New name')}
            <input
              required
              maxLength={1000}
              value={newName}
              disabled={busy}
              onChange={(e) => {
                name(e.target.value)
                edit(true)
              }}
            />
          </label>
        ) : (
          <p className="caption">
            {t(
              'Пробелы внутри текста останутся. Ячейки, где есть только пробелы, станут пустыми.',
              'Internal spacing stays intact. Whitespace-only cells will become empty.',
            )}
          </p>
        )}
        <div className="prep-tools">
          <button
            className="outline"
            type="submit"
            disabled={busy || duplicate || (kind === 'rename_column' && blank(newName))}
          >
            {duplicate ? t('Уже в плане', 'Already in plan') : t('Добавить действие', 'Add action')}
          </button>
          {draft && (
            <button className="link" type="button" disabled={busy} onClick={reset}>
              {t('Отменить ввод', 'Discard input')}
            </button>
          )}
        </div>
      </form>
      {draft && !!actions.length && (
        <p className="caption">
          {duplicate
            ? t(
                'Измени действие в плане или отмени ввод.',
                'Edit this action in the plan or discard your input.',
              )
            : t(
                'Сначала добавь действие или отмени ввод.',
                'Add the action or discard your input first.',
              )}
        </p>
      )}
      <div className="prep-tools prep-next">
        <span className="caption">
          {t('Исходная таблица сохранится.', 'Your original will be preserved.')}
        </span>
        <button
          className="primary"
          type="button"
          disabled={busy || !actions.length || invalid || draft}
          onClick={preview}
        >
          {t('Предпросмотр', 'Preview')}
        </button>
      </div>
    </section>
  )
}

function PreviewDetails({
  data,
  preview,
  base,
  warn,
}: {
  data: Dataset
  preview: Preview
  base: string
  warn: (issue: Issue) => void
}) {
  const { t, lang, n } = useCopy()
  const [offset, setOffset] = useState(0)
  const [marks, setMarks] = useState(true)
  const show = (s: string) => (marks ? visible(s) : s || '∅')
  const path = offset
    ? base + '/previews/' + preview.id + '?offset=' + offset + '&limit=' + pageSize
    : ''
  const { value, error, refresh } = useResource<Preview>(path, (signal) => get(path, signal))
  useEffect(() => {
    if (error && outdated(error)) warn(error)
  }, [error, warn])
  const page = offset ? value : preview
  const area = useRef<HTMLDivElement>(null)
  function move(to: number) {
    setOffset(to)
    area.current?.scrollIntoView({ block: 'nearest' })
  }
  const metrics = [
    [t('Изменено заголовков', 'Headers changed'), n(preview.changedHeaders)],
    [t('Изменено ячеек', 'Cells changed'), n(preview.changedCells)],
    [
      t('Затронуто записей', 'Affected records'),
      n(preview.changedRows) + t(' из ', ' of ') + n(data.rows),
    ],
    [t('Новых пустых ячеек', 'New empty cells'), n(preview.newEmpty)],
  ]
  return (
    <>
      <dl className="prep-stats">
        {metrics.map(([caption, value]) => (
          <div key={caption}>
            <dt>{caption}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="prep-tools">
        <label className="check">
          <input type="checkbox" checked={marks} onChange={(e) => setMarks(e.target.checked)} />
          {t('Показать пробелы', 'Show whitespace')}
        </label>
        <span className="caption">
          {t('∅ — пустая ячейка.', '∅ marks an empty cell.')}{' '}
          {marks &&
            t(
              '␣ — пробел, ⇥ — табуляция, ↵ и ␍ — переносы строк, ⍽ — другие пробельные символы.',
              '␣ space, ⇥ tab, ↵ and ␍ line endings, ⍽ other whitespace.',
            )}
        </span>
      </div>
      {!!preview.headers.length && (
        <section>
          <h3>{t('Заголовки', 'Headers')}</h3>
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('Заголовки', 'Headers')}
          >
            <table>
              <thead>
                <tr>
                  <th>{t('Столбец', 'Column')}</th>
                  <th>{t('До', 'Before')}</th>
                  <th>{t('После', 'After')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.headers.map((h) => (
                  <tr key={h.columnId}>
                    <td>{Number(h.columnId.slice(1)) + 1}</td>
                    <td>{show(h.before)}</td>
                    <td className="prep-target">{show(h.after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {!!preview.columns.length && (
        <section>
          <h3>{t('Пробелы по краям', 'Outer whitespace')}</h3>
          <div
            className="table-scroll prep-trim"
            role="region"
            tabIndex={0}
            aria-label={t('Результаты по столбцам', 'Results by column')}
          >
            <table>
              <thead>
                <tr>
                  <th>{t('Столбец', 'Column')}</th>
                  <th>{t('Изменено ячеек', 'Changed cells')}</th>
                  <th>{t('Станут пустыми', 'New empty cells')}</th>
                  <th>{t('Вариантов до', 'Variants before')}</th>
                  <th>{t('Вариантов после', 'Variants after')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.columns.map((c) => (
                  <tr key={c.columnId}>
                    <td>{show(c.name)}</td>
                    <td data-label={t('Изменено ячеек', 'Changed cells')}>{n(c.changedCells)}</td>
                    <td data-label={t('Станут пустыми', 'New empty cells')}>{n(c.newEmpty)}</td>
                    <td data-label={t('Вариантов до', 'Variants before')}>
                      {n(c.mergedValues + c.mergedGroups)}
                    </td>
                    <td data-label={t('Вариантов после', 'Variants after')}>{n(c.mergedGroups)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="caption">
            {t(
              'Считаем только варианты написания, которые объединятся после удаления пробелов. Все строки сохранятся.',
              'Only variants that merge after trimming are counted. All rows are preserved.',
            )}
            {preview.mergedValues > 0 &&
              ' ' +
                t('Разных значений станет меньше на ', 'Distinct values will decrease by ') +
                n(preview.mergedValues) +
                '.'}
          </p>
        </section>
      )}
      {!!preview.changedCells && (
        <section ref={area}>
          <div className="prep-tools">
            <h3>{t('Изменённые ячейки', 'Changed cells')}</h3>
            {preview.total > pageSize && (
              <div className="prep-tools">
                <button
                  className="outline"
                  type="button"
                  disabled={!offset}
                  onClick={() => move(offset - pageSize)}
                >
                  ← {t('Назад', 'Back')}
                </button>
                <span aria-live="polite">
                  {n(offset + 1)}–{n(Math.min(offset + pageSize, preview.total))} {t('из', 'of')}{' '}
                  {n(preview.total)}
                </span>
                <button
                  className="outline"
                  type="button"
                  disabled={offset + pageSize >= preview.total}
                  onClick={() => move(offset + pageSize)}
                >
                  {t('Далее', 'Next')} →
                </button>
              </div>
            )}
          </div>
          {error ? (
            !outdated(error) && <Notice error={error} retry={refresh} />
          ) : !page ? (
            <Loading />
          ) : (
            <div
              className="table-scroll"
              role="region"
              key={offset}
              tabIndex={0}
              aria-label={t('Изменённые ячейки', 'Changed cells')}
            >
              <table>
                <thead>
                  <tr>
                    <th>{t('№ записи', 'Record no.')}</th>
                    <th>{t('Столбец', 'Column')}</th>
                    <th>{t('До', 'Before')}</th>
                    <th>{t('После', 'After')}</th>
                  </tr>
                </thead>
                <tbody>
                  {page.changes.map((c) => (
                    <tr key={c.record + '/' + c.columnId}>
                      <td>{n(c.record)}</td>
                      <td>{show(original(data, c.columnId))}</td>
                      <td>{show(c.before)}</td>
                      <td className="prep-target">{show(c.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <p className="caption">
        {t('Предпросмотр действует до', 'Preview expires')} {when(preview.expiresAt, lang)}.{' '}
        {t(
          'Переключение версии отменит предпросмотр.',
          'Switching versions will invalidate this preview.',
        )}
      </p>
    </>
  )
}

export function Preparation({ project, data, runId }: Props) {
  const base = recordPath(project.id, data.id) + '/versions/' + data.versionId
  const table = 'project/' + project.id + '/' + data.id
  const { t, n } = useCopy()
  const audits = base + '/audits'
  const {
    value: run,
    error,
    refresh,
  } = useResource<Run | null>(audits + '/' + (runId ?? ''), async (signal) => {
    const history = await get<{ runs: Summary[] }>(audits, signal)
    const source = history.runs.find((r) => r.state === 'done' && (!runId || r.id === runId))
    return source ? get<Run>(audits + '/' + source.id, signal) : null
  })
  return (
    <div className="prep">
      <Back onClick={() => navigate(table)}>{t('К таблице', 'Back to table') + ' · ' + data.name}</Back>
      <div className="project-head">
        <div>
          <h1>{t('Подготовка', 'Preparation')}</h1>
          <p className="caption">
            {data.version} · {t('Записей', 'Records')} {n(data.rows)} · {t('Столбцов', 'Columns')}{' '}
            {n(data.columns.length)}
          </p>
        </div>
        <Ask section="preparation" auditId={run?.id} />
        <button type="button" className="outline" onClick={() => navigate(table + '/quality')}>
          {t('Качество данных', 'Data quality')}
        </button>
      </div>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : run === undefined ? (
        <Loading />
      ) : (
        <Workspace
          key={base + '/' + data.epoch + '/' + (run?.id ?? '')}
          data={data}
          base={base}
          table={table}
          run={run}
        />
      )}
    </div>
  )
}

function Workspace({
  data,
  base,
  table,
  run,
}: {
  data: Dataset
  base: string
  table: string
  run: Run | null
}) {
  const { t } = useCopy()
  const [actions, setActions] = useState<Action[]>([])
  const [preview, setPreview] = useState<Preview>()
  const [created, publish] = useState<Created>()
  const [error, warn] = useState<Issue>()
  const [busy, mark] = useState<'preview' | 'apply' | 'cancel'>()
  const [cancelled, announce] = useState(false)
  const working = useRef(false)
  const applyKey = useRef('')
  const panel = useRef<HTMLDivElement>(null)
  const previews = base + '/previews'
  const changed = preview && (preview.changedHeaders > 0 || preview.changedCells > 0)
  const valid = !outdated(error)
  function edit(next: Action[]) {
    if (working.current) return
    setActions(next)
    announce(false)
    if (valid) warn(undefined)
  }
  async function send(mode: 'preview' | 'apply' | 'cancel', clear = false) {
    if (working.current) return
    working.current = true
    mark(mode)
    warn(undefined)
    announce(false)
    try {
      if (mode === 'preview') {
        const result = await post<Preview>(previews, {
          actions,
          epoch: data.epoch,
          sourceRunId: run?.id,
        })
        // One idempotency key per preview, including retries after a lost response.
        applyKey.current = crypto.randomUUID()
        setPreview(result)
      } else if (preview) {
        const path = previews + '/' + preview.id
        if (mode === 'apply') {
          publish(await post<Created>(path + '/apply', { key: applyKey.current }))
        } else {
          await post(path + '/cancel' + (clear ? '?reject=true' : ''), {})
          if (clear) {
            setActions([])
            announce(true)
          }
          setPreview(undefined)
        }
      }
    } catch (e) {
      warn(problem(e))
    } finally {
      working.current = false
      mark(undefined)
      requestAnimationFrame(() => {
        panel.current?.focus({ preventScroll: true })
        panel.current?.scrollIntoView({ block: 'start' })
      })
    }
  }
  return (
    <div className="prep-work" ref={panel} tabIndex={-1}>
      {error && <Notice error={error} />}
      {error?.code === 'preview_expired' ? (
        <div className="prep-tools">
          <button
            type="button"
            className="outline"
            disabled={!!busy}
            onClick={() => void send('preview')}
          >
            {t('Обновить предпросмотр', 'Refresh preview')}
          </button>
          <button
            type="button"
            className="link"
            disabled={!!busy}
            onClick={() => {
              setPreview(undefined)
              warn(undefined)
            }}
          >
            {t('К плану', 'Back to plan')}
          </button>
        </div>
      ) : (
        !valid && (
          <div className="prep-tools">
            <button type="button" className="outline" onClick={() => navigate(table)}>
              {t('Вернуться к текущей версии', 'Return to current version')}
            </button>
            <button type="button" className="link" onClick={() => window.location.reload()}>
              {t('Обновить страницу', 'Reload page')}
            </button>
          </div>
        )
      )}
      {created ? (
        <div className="paper prep-saved">
          <h2 role="status">
            {t('Сохранена версия', 'Saved version')} <span>{created.version}</span>
          </h2>
          <p>
            {t('Основа', 'Source')} · V{created.parentId}.{' '}
            {t(
              'Все предыдущие версии доступны в истории таблицы.',
              'Previous versions are available in the table history.',
            )}
          </p>
          {created.sourceRunId && (
            <p className="caption">
              {t(
                'Чтобы повторить аудит, открой «Качество данных» и нажми «Проверить по прежним правилам».',
                'To repeat the audit, open Data quality and run it using the previous settings.',
              )}
            </p>
          )}
          <div className="prep-tools">
            <button type="button" className="primary" onClick={() => navigate(table + '/analysis')}>
              {t('Анализировать', 'Analyze')} {created.version} →
            </button>
            <button type="button" className="outline" onClick={() => navigate(table + '/compare')}>
              {t('Сравнить версии', 'Compare versions')}
            </button>
            <button type="button" className="link" onClick={() => navigate(table)}>
              {t('К таблице', 'Back to table')}
            </button>
          </div>
        </div>
      ) : preview ? (
        <div className="paper prep-preview">
          <div className="prep-tools">
            <h2>{changed ? t('До / После', 'Before / After') : t('Изменений нет', 'No changes')}</h2>
            <button
              type="button"
              className="link"
              disabled={!!busy || !valid}
              onClick={() => void send('cancel')}
            >
              {t('Изменить действия', 'Edit actions')}
            </button>
          </div>
          {changed ? (
            <PreviewDetails data={data} preview={preview} base={base} warn={warn} key={preview.id} />
          ) : (
            <p className="caption">
              {t(
                'Значения и названия уже совпадают. Новая версия не потребуется.',
                'The values and names already match. No new version is needed.',
              )}
            </p>
          )}
          <div className="prep-tools prep-next">
            <button
              type="button"
              className="outline"
              disabled={!!busy || !valid}
              onClick={() => void send('cancel', true)}
            >
              {t('Отменить', 'Cancel')}
            </button>
            {changed && (
              <button
                type="button"
                className="primary"
                disabled={!!busy || !valid}
                onClick={() => void send('apply')}
              >
                {busy === 'apply'
                  ? t('Сохранение…', 'Saving…')
                  : t('Применить и сохранить', 'Apply and save')}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {cancelled && (
            <p role="status" className="caption">
              {t(
                'Предпросмотр отменён. Версия осталась прежней.',
                'Preview cancelled. The original version is unchanged.',
              )}
            </p>
          )}
          {busy === 'preview' && (
            <p role="status" className="caption">
              {t('Проверяю изменения по всей таблице…', 'Checking changes across the entire table…')}
            </p>
          )}
          <div className="prep-grid">
            <section className="prep-suggestions">
              <h2>{t('Рекомендации', 'Suggestions')}</h2>
              <Recommendations
                run={run}
                actions={actions}
                add={(a) => edit([...actions, a])}
                disabled={!!busy || !valid}
              />
            </section>
            <Plan
              data={data}
              actions={actions}
              change={edit}
              preview={() => void send('preview')}
              busy={!!busy || !valid}
            />
          </div>
        </>
      )}
    </div>
  )
}
