import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useDail } from '../ui.tsx'
import { attachNewTable } from '../assistant/Start.tsx'
import {
  dimensions,
  discard,
  importsPath,
  post,
  prepare,
  problem,
  type Issue,
  type Preview,
  type ProjectFields,
  type Saved,
  type Settings,
} from './api.ts'
import { navigate } from './library.ts'
import { Back, Grid, Notice, ProjectForm, useCurrentScreen } from './shared.tsx'
import { CsvFormat } from './CsvFormat.tsx'
import './batch.css'

type Item = {
  file: File
  format: Settings
  preview?: Preview
  error?: Issue
  oneColumn?: boolean
  saved?: Saved
}

type Props = {
  files: File[]
  scope?: string
  target: string
  setTarget: (target: string) => void
  initial: ProjectFields
  limit?: number
  cancel: () => void
}

export function BatchImport({ files, scope, target, setTarget, initial, limit, cancel }: Props) {
  const {
    library,
    state: { lang },
    t,
  } = useDail()
  const [items, setItems] = useState<Item[]>(() =>
    files.map((file) => ({ file, format: { encoding: 'utf-8', delimiter: 'auto' } })),
  )
  const [selected, select] = useState(0)
  const [fields, edit] = useState(initial)
  const [saving, busy] = useState(false)
  const [failure, warn] = useState<{ issue: Issue; file: string }>()
  const currentScreen = useCurrentScreen()
  const selectionTitle = useRef<HTMLHeadingElement>(null)
  const confirmation = useRef<HTMLInputElement>(null)
  const previews = useRef(new Set<string>())
  const active = useRef(true)
  const targetName = library.items.value?.find((p) => p.id === target)?.name
  const next = items.find((item) => !item.preview && !item.error)
  const tooLarge = limit && next && next.file.size > limit ? limit : undefined
  const current = items[selected]!
  const saved = items.filter((item) => item.saved).length
  const hashes = items.map((i) => i.preview?.sha256).filter(Boolean)
  const issueIndex = items.findIndex(
    (item) => !item.saved && (item.error || (item.preview?.singleColumn && !item.oneColumn)),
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
    setItems((rows) => rows.map((old) => (old.file === item.file ? { ...old, ...patch } : old)))
  }
  useEffect(() => {
    active.current = true
    const release = () => {
      active.current = false
      for (const token of previews.current) void discard(token)
      previews.current.clear()
    }
    window.addEventListener('pagehide', release)
    return () => {
      window.removeEventListener('pagehide', release)
      release()
    }
  }, [])
  // Process one file at a time. Never start multiple large uploads or hold the CSVs in JS memory.
  useEffect(() => {
    if (!next) return
    const request = new AbortController()
    async function read(item: Item) {
      if (!item.file.name.toLowerCase().endsWith('.csv')) {
        change(item, { error: { code: 'filename' } })
        return
      }
      if (tooLarge) {
        change(item, { error: { code: 'size_limit', limit: tooLarge } })
        return
      }
      try {
        const preview = await prepare(item.file, scope, item.format, request.signal)
        if (request.signal.aborted || !active.current) {
          void discard(preview.id)
          return
        }
        previews.current.add(preview.id)
        change(item, { preview })
      } catch (e) {
        if (!request.signal.aborted) change(item, { error: problem(e) })
      }
    }
    void read(next)
    return () => request.abort()
  }, [next, scope, tooLarge])

  function dropPreview(item: Item) {
    if (item.preview && previews.current.delete(item.preview.id)) void discard(item.preview.id)
  }
  function recheck(format: Settings) {
    dropPreview(current)
    change(current, { preview: undefined, error: undefined, format, oneColumn: false })
    warn(undefined)
  }
  function remove() {
    if (current.saved || saving) return
    dropPreview(current)
    select(Math.max(0, selected - 1))
    setItems(items.filter((i) => i !== current))
    warn(undefined)
  }
  function leave() {
    if (saved) navigate('project/' + target)
    else cancel()
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    if (saving || !ready || !active.current) return
    warn(undefined)
    busy(true)
    let projectId = target
    let first = items[0]?.saved
    for (const [index, item] of items.entries()) {
      if (item.saved || !item.preview) continue
      if (!active.current || !currentScreen()) return
      // Leaving can discard queued previews, but the one being committed
      // now belongs to the server until it returns a definite result.
      previews.current.delete(item.preview.id)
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
          void discard(item.preview.id)
          library.items.refresh()
          return
        }
        previews.current.add(item.preview.id)
        const issue = problem(e)
        if (issue.code === 'expired') {
          dropPreview(item)
          change(item, { preview: undefined, oneColumn: false })
        }
        select(index)
        busy(false)
        warn({ issue, file: item.file.name })
        library.items.refresh()
        return
      }
    }
    library.items.refresh()
    if (!active.current || !currentScreen()) return
    if (library.path === 'import/question' && first) attachNewTable(first, items[0]!.file.name)
    else navigate('project/' + projectId)
  }

  return (
    <>
      <Back onClick={leave} disabled={saving}>
        {saved
          ? t('Обзор проекта', 'Project overview')
          : t('Выбрать другие файлы', 'Choose other files')}
      </Back>
      <div className="project-head">
        <div>
          <span className="minor">
            {t('Файлов проверено', 'Files checked')} ·{' '}
            {items.filter((i) => i.preview || i.error).length} / {items.length}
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
              <button type="button" key={i} aria-pressed={i === selected} onClick={() => select(i)}>
                <b>{item.file.name}</b>
                <span>
                  {item.saved
                    ? t('Сохранено', 'Saved')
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
              {current.file.name}
            </h3>
            {!current.saved && items.length > 1 && (
              <button type="button" className="link" disabled={saving} onClick={remove}>
                {t('Убрать из списка', 'Remove from list')}
              </button>
            )}
          </div>
          <CsvFormat
            settings={current.format}
            preview={current.preview}
            disabled={saving || !!current.saved || current === next}
            onChange={recheck}
          />
          {current.error && <Notice error={current.error} retry={() => recheck(current.format)} />}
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
                  disabled={saving || !!current.saved}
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
              <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={saving}>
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
            <ProjectForm value={fields} onChange={edit} disabled={saving} />
          )}
          {!scope && !saved && library.items.error && (
            <Notice error={library.items.error} retry={library.items.refresh} />
          )}
          <p className="caption" role="status">
            {t(
              'Файлы сохраняются по очереди. При остановке уже добавленные таблицы останутся в проекте.',
              'Files are saved in order. If interrupted, saved tables stay in the project.',
            )}{' '}
            {t('Сохранено', 'Saved')} · {saved} / {items.length}
          </p>
          {issue && (
            <div className="notice" role="status">
              <div>
                <b>{issue.file.name}</b> ·{' '}
                {issue.error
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
                disabled={saving || !ready || (!target && !fields.name.trim())}
              >
                {saving
                  ? t('Сохраняю…', 'Saving…')
                  : t('Сохранить таблицы', 'Save tables') + ' · ' + (items.length - saved)}
              </button>
            )}
            <button type="button" disabled={saving} onClick={leave}>
              {saved ? t('К проекту', 'Open project') : t('Отмена', 'Cancel')}
            </button>
          </div>
        </section>
      </form>
    </>
  )
}
