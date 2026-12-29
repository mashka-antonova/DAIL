import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useDail } from '../ui.tsx'
import { attachNewTable } from '../assistant/Start.tsx'
import {
  dimensions,
  importsPath,
  post,
  prepare,
  problem,
  when,
  type Issue,
  type ProjectFields,
  type Saved,
  type Settings,
} from './api.ts'
import { navigate } from './library.ts'
import { Back, Grid, Notice, ProjectForm, useCurrentScreen } from './shared.tsx'
import { CsvFormat } from './CsvFormat.tsx'
import { draftPath, type ImportDraft, type Slot } from './ImportDrafts.tsx'
import './batch.css'

type Item = Slot & {
  format: Settings
  error?: Issue
  oneColumn?: boolean
  previous?: string
}

type Props = {
  draft: ImportDraft
  limit?: number
  cancel: () => void
}

export function BatchImport({ draft, limit, cancel }: Props) {
  const {
    library,
    state: { lang },
    t,
  } = useDail()
  const { scope } = draft
  const path = draftPath + '/' + draft.id
  const [items, setItems] = useState<Item[]>(() =>
    draft.items.map((row) => ({
      ...row,
      format: {
        encoding: row.preview?.encoding ?? 'utf-8',
        delimiter: row.preview?.delimiter ?? 'auto',
      },
    })),
  )
  const [selected, select] = useState(() =>
    Math.max(
      0,
      items.findIndex((i) => !i.saved),
    ),
  )
  const [target, setTarget] = useState(draft.target)
  const [fields, edit] = useState({ name: draft.name, description: draft.description })
  const [saving, busy] = useState(false)
  const [changing, setChanging] = useState(false)
  const [draftError, report] = useState<Issue>()
  const updates = useRef(Promise.resolve(true))
  const editId = useRef(0)
  const [failure, warn] = useState<{ issue: Issue; file: string }>()
  const currentScreen = useCurrentScreen()
  const selectionTitle = useRef<HTMLHeadingElement>(null)
  const confirmation = useRef<HTMLInputElement>(null)
  const active = useRef(true)
  const locked = changing || saving
  const targetName = library.items.value?.find((p) => p.id === target)?.name
  const next = items.find(
    (item) => !item.saved && !item.preview && !item.error && (item.file || item.previous),
  )
  const tooLarge = limit && next?.file && next.file.size > limit ? limit : undefined
  const current = items[selected]!
  const saved = items.filter((item) => item.saved).length
  const hashes = items.map((i) => i.preview?.sha256).filter(Boolean)
  const missing = (item: Item) => !item.saved && !item.preview && !item.file && !item.previous
  const issueIndex = items.findIndex(
    (item) =>
      !item.saved && (missing(item) || item.error || (item.preview?.singleColumn && !item.oneColumn)),
  )
  const issue = items[issueIndex]
  const ready = !next && !issue
  function showIssue() {
    select(issueIndex)
    requestAnimationFrame(() => {
      const target = confirmation.current ?? selectionTitle.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'center' })
    })
  }
  function change(item: Item, patch: Partial<Item>) {
    setItems((rows) => rows.map((old) => (old.slot === item.slot ? { ...old, ...patch } : old)))
  }
  function remember(values: ProjectFields, destination: string) {
    edit(values)
    setTarget(destination)
    const revision = ++editId.current
    updates.current = updates.current.then(async () => {
      // Coalesce rapid typing, keep the last destination and name in sequence.
      if (revision !== editId.current) return true
      try {
        await post(path + '/settings', { ...values, target: destination })
        report(undefined)
        return true
      } catch (reason) {
        report(problem(reason))
        return false
      }
    })
  }
  async function pause(destination: string) {
    if (locked) return
    setChanging(true)
    if (await updates.current) {
      if (currentScreen()) navigate(destination)
    } else setChanging(false)
  }
  useEffect(() => {
    active.current = true
    const release = () => {
      active.current = false
    }
    const resume = () => {
      active.current = true
    }
    window.addEventListener('pagehide', release)
    window.addEventListener('pageshow', resume)
    return () => {
      window.removeEventListener('pagehide', release)
      window.removeEventListener('pageshow', resume)
      release()
    }
  }, [])
  // Process one file at a time. Never start multiple large uploads or hold the CSVs in JS memory.
  useEffect(() => {
    if (!next) return
    const request = new AbortController()
    async function read(item: Item) {
      if (!item.name.toLowerCase().endsWith('.csv')) {
        change(item, { error: { code: 'filename' } })
        return
      }
      if (tooLarge) {
        change(item, { error: { code: 'size_limit', limit: tooLarge } })
        return
      }
      try {
        const preview = await prepare(
          item.previous ? { name: item.name } : item.file!,
          scope,
          item.format,
          request.signal,
          {
            batch: draft.id,
            slot: String(item.slot),
            ...(item.previous && { previous: item.previous }),
          },
        )
        if (!request.signal.aborted) change(item, { preview, previous: undefined })
      } catch (e) {
        if (!request.signal.aborted) change(item, { error: problem(e) })
      }
    }
    void read(next)
    return () => request.abort()
  }, [next, scope, tooLarge, draft.id])

  function recheck(format: Settings) {
    change(current, {
      preview: undefined,
      previous: current.preview?.id ?? current.previous,
      error: undefined,
      format,
      oneColumn: false,
    })
    warn(undefined)
  }
  async function remove() {
    if (current.saved || locked) return
    setChanging(true)
    try {
      await post(path + '/drop', { slot: current.slot, token: current.preview?.id ?? current.previous })
      if (!currentScreen()) return
      select(Math.max(0, selected - 1))
      setItems((list) => list.filter((i) => i.slot !== current.slot))
      warn(undefined)
      if (items.length === saved + 1 && saved) navigate('project/' + target)
    } catch (reason) {
      warn({ issue: problem(reason), file: current.name })
    } finally {
      setChanging(false)
    }
  }
  async function leave() {
    if (locked) return
    setChanging(true)
    try {
      await post(path + '/delete', {})
      if (!currentScreen()) return
      if (saved) navigate('project/' + target)
      else cancel()
    } catch (reason) {
      warn({ issue: problem(reason), file: current.name })
      setChanging(false)
    }
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    if (locked || !ready || !active.current) return
    warn(undefined)
    busy(true)
    if (!(await updates.current)) {
      busy(false)
      return
    }
    let projectId = target
    let first = items[0]?.saved
    for (const [index, item] of items.entries()) {
      if (item.saved || !item.preview) continue
      if (!active.current || !currentScreen()) return
      try {
        const result = await post<Saved>(importsPath(scope) + '/' + item.preview.id + '/confirm', {
          ...(projectId ? { projectId } : fields),
          oneColumn: !!item.oneColumn,
        })
        if (!active.current || !currentScreen()) {
          // A confirmation can succeed after the user has left this screen.
          // Refresh the list but never submit the remaining files or redirect.
          library.items.refresh()
          return
        }
        first ??= result
        projectId = result.projectId
        setTarget(projectId)
        change(item, { saved: result })
      } catch (e) {
        if (!active.current || !currentScreen()) {
          library.items.refresh()
          return
        }
        const issue = problem(e)
        select(index)
        busy(false)
        warn({ issue, file: item.name })
        library.items.refresh()
        return
      }
    }
    library.items.refresh()
    if (!active.current || !currentScreen()) return
    if (library.path === 'import/question' && first) attachNewTable(first, items[0]!.name)
    else navigate('project/' + projectId)
  }

  return (
    <>
      <Back onClick={() => void pause(saved ? 'project/' + target : 'projects')} disabled={locked}>
        {saved ? t('Обзор проекта', 'Project overview') : t('К проектам', 'Back to projects')}
      </Back>
      <div className="project-head">
        <div>
          <span className="minor">
            {t('Файлов проверено', 'Files checked')} ·{' '}
            {items.filter((i) => i.preview || i.error || i.saved).length} / {items.length}
          </span>
          <h1>{t('Добавить таблицы', 'Add tables')}</h1>
        </div>
      </div>
      <form className="import-form" onSubmit={save}>
        <section className="paper import-file">
          <p>
            {t(
              'Выбери файл, чтобы проверить первые строки и формат. Каждый CSV станет отдельной таблицей одного проекта.',
              'Select a file to review its first rows and format. Each CSV becomes a separate table in the same project.',
            )}
          </p>
          <div className="batch-files">
            {items.map((item, i) => (
              <button
                type="button"
                key={item.slot}
                aria-pressed={i === selected}
                disabled={changing}
                onClick={() => select(i)}
              >
                <b>{item.name}</b>
                <span>
                  {item.saved
                    ? t('Сохранено', 'Saved')
                    : missing(item)
                      ? t('Выбери файл заново', 'Select file again')
                      : item.error
                        ? t('Ошибка чтения', 'Read error')
                        : item.preview?.singleColumn && !item.oneColumn
                          ? t('Проверь один столбец', 'Check single column')
                          : item.preview
                            ? dimensions(item.preview, lang)
                            : item === next
                              ? t('Читаю…', 'Reading…')
                              : t('В очереди', 'Queued')}
                </span>
              </button>
            ))}
          </div>
          {hashes.length > new Set(hashes).size && (
            <p className="notice">
              {t(
                'Есть файлы с одинаковым содержимым. Чтобы не считать данные дважды, убери лишние файлы из списка.',
                'Some files are identical. Remove duplicates to avoid counting the same data twice.',
              )}
            </p>
          )}
          <div className="grid-heading">
            <h3 ref={selectionTitle} tabIndex={-1}>
              {current.name}
            </h3>
            {!current.saved && items.length > 1 && (
              <button
                type="button"
                className="link"
                disabled={locked || current === next}
                onClick={remove}
              >
                {t('Убрать из списка', 'Remove from list')}
              </button>
            )}
          </div>
          {missing(current) ? (
            <label>
              {t(
                'Файл ещё не был принят. Выбери его заново.',
                'Upload was interrupted. Select the file again.',
              )}
              <input
                type="file"
                key={current.slot}
                accept=".csv,text/csv"
                disabled={locked}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file)
                    change(
                      current,
                      file.name === current.name
                        ? { file, error: undefined }
                        : { error: { code: 'wrong_file' } },
                    )
                  e.target.value = ''
                }}
              />
            </label>
          ) : (
            !current.saved && (
              <CsvFormat
                settings={current.format}
                preview={current.preview}
                disabled={locked || current === next}
                onChange={recheck}
              />
            )
          )}
          {current.error?.code === 'wrong_file' ? (
            <p className="notice" role="alert">
              {t('Нужен файл с именем', 'Select a file named')} «{current.name}».
            </p>
          ) : (
            current.error && <Notice error={current.error} retry={() => recheck(current.format)} />
          )}
        </section>
        {current.preview && (
          <section className="paper preview">
            <Grid
              key={current.preview.id}
              columns={current.preview.columns}
              rows={current.preview.sample}
              label={t('Первые записи', 'First records') + ' · ' + current.preview.sample.length}
            />
            {current.preview.singleColumn && (
              <label className="check notice">
                <input
                  type="checkbox"
                  ref={confirmation}
                  checked={!!current.oneColumn}
                  disabled={locked || !!current.saved}
                  onChange={(e) => change(current, { oneColumn: e.target.checked })}
                />
                {t(
                  'Подтверждаю, что в этом файле один столбец.',
                  'This file should have just one column.',
                )}
              </label>
            )}
          </section>
        )}
        <section className="paper save-area">
          {!scope && !saved && (
            <label>
              {t('Куда сохранить', 'Save to')}
              <select
                value={target}
                onChange={(e) => remember(fields, e.target.value)}
                disabled={locked}
              >
                <option value="">{t('Новый проект', 'New project')}</option>
                {library.items.value?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {target ? (
            <strong>
              {t('Проект', 'Project')} · {targetName || fields.name}
            </strong>
          ) : (
            <ProjectForm
              value={fields}
              onChange={(value) => remember(value, target)}
              disabled={locked}
            />
          )}
          {draftError && <Notice error={draftError} retry={() => remember(fields, target)} />}
          {!scope && !saved && library.items.error && (
            <Notice error={library.items.error} retry={library.items.refresh} />
          )}
          <p className="caption" role="status">
            {t('Черновик доступен в «Проектах» до', 'Draft available in Projects until')}{' '}
            {when(draft.expiresAt, lang)}. {t('Сохранено', 'Saved')} · {saved} / {items.length}
          </p>
          {issue && (
            <div className="notice" role="status">
              <div>
                <b>{issue.name}</b> ·{' '}
                {missing(issue)
                  ? t(
                      'Выбери файл заново или убери его из списка.',
                      'Select the file again or remove it.',
                    )
                  : issue.error
                    ? t(
                        'Проверь формат или убери файл из списка.',
                        'Check the format or remove this file.',
                      )
                    : t(
                        'Подтверди один столбец или выбери другой разделитель.',
                        'Confirm a single column or change the delimiter.',
                      )}{' '}
                <button type="button" className="link" onClick={showIssue}>
                  {t('Перейти к файлу', 'Go to file')}
                </button>
              </div>
            </div>
          )}
          {failure && (
            <>
              <p>
                {t('Сохранение прервано на файле', 'Saving stopped at')} <b>{failure.file}</b>.{' '}
                {saved > 0 &&
                  t(
                    'Уже добавленные таблицы останутся в проекте. Можно повторить сохранение оставшихся файлов.',
                    'Saved tables stay in the project. You can retry the remaining files.',
                  )}
              </p>
              <Notice error={failure.issue} />
            </>
          )}
          <div className="actions">
            {(saving || saved < items.length) && (
              <button
                type="submit"
                className="primary"
                disabled={locked || !ready || !!draftError || (!target && !fields.name.trim())}
              >
                {saving
                  ? t('Сохраняю…', 'Saving…')
                  : t('Сохранить таблицы', 'Save tables') + ' · ' + (items.length - saved)}
              </button>
            )}
            <button
              type="button"
              className="outline"
              disabled={locked}
              onClick={() => void pause('projects')}
            >
              {t('Продолжить позже', 'Resume later')}
            </button>
            <button type="button" disabled={locked} onClick={leave}>
              {saved ? t('Отменить оставшиеся', 'Cancel remaining') : t('Отмена', 'Cancel')}
            </button>
          </div>
        </section>
      </form>
    </>
  )
}
