import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useDail } from '../ui.tsx'
import {
  dimensions,
  post,
  problem,
  recordPath,
  when,
  type Dataset,
  type Issue,
  type Overview,
} from './api.ts'
import { navigate } from './library.ts'
import { Notice, tableLabels, useCurrentScreen } from './shared.tsx'
import './management.css'

export type Operation = { project: Overview } & (
  { kind: 'rename' | 'project' } | { kind: 'table' | 'renameTable'; data: Dataset }
)

export function ManageDialog({
  operation,
  close,
  reload,
}: {
  operation: Operation
  close: () => void
  reload: () => void
}) {
  const { t, state, library } = useDail()
  const currentScreen = useCurrentScreen()
  const { project, kind } = operation
  const table = 'data' in operation ? operation.data : undefined
  const renaming = kind === 'rename' || kind === 'renameTable'
  const currentName = table?.name ?? project.name
  const [name, rename] = useState(currentName)
  const [error, fail] = useState<Issue>()
  const [busy, working] = useState(false)
  const [pending, warn] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    node.querySelector('input')?.select()
    return () => node.close()
  }, [])

  function finish() {
    library.items.refresh()
    if (!currentScreen()) return
    close()
    if (kind === 'project') navigate('projects')
    else reload()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || pending) return
    const base = table ? recordPath(project.id, table.id) : '/projects/' + project.id
    const updatedAt = project.updatedAt
    working(true)
    fail(undefined)
    try {
      if (renaming) {
        await post(base + '/rename', { updatedAt, name: name.trim() })
      } else {
        const result = await post<{ cleanupPending: boolean }>(base + '/delete', {
          updatedAt,
          confirm: true,
        })
        if (result.cleanupPending) {
          warn(true)
          return
        }
      }
      finish()
    } catch (e) {
      fail(problem(e))
    } finally {
      working(false)
    }
  }

  return (
    <dialog
      className="pm-dialog"
      ref={dialog}
      aria-labelledby="pm-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) (pending ? finish : close)()
      }}
    >
      {pending ? (
        <div className="dialog-body">
          <h2 id="pm-title">{t('Удалено из DAIL', 'Deleted from DAIL')}</h2>
          <p>
            {t(
              'Некоторые файлы DAIL пока остались на диске. Приложение повторит очистку автоматически.',
              'Some DAIL files are still on disk. Cleanup will retry automatically.',
            )}
          </p>
          <button type="button" className="outline" onClick={finish}>
            {t('Закрыть', 'Close')}
          </button>
        </div>
      ) : (
        <form className="dialog-body" onSubmit={submit}>
          <h2 id="pm-title">
            {renaming
              ? table
                ? t('Переименовать таблицу', 'Rename table')
                : t('Переименовать проект', 'Rename project')
              : table
                ? t('Удалить таблицу?', 'Delete table?')
                : t('Удалить проект?', 'Delete project?')}
          </h2>
          {renaming ? (
            <label>
              {table ? t('Название таблицы', 'Table name') : t('Название проекта', 'Project name')}
              <input
                required
                maxLength={120}
                value={name}
                disabled={busy}
                onChange={(e) => rename(e.target.value)}
              />
              {table && (
                <small className="caption">
                  {t('Имя CSV останется прежним', 'CSV name stays the same')} · {table.fileName}
                </small>
              )}
            </label>
          ) : (
            <>
              <div className="pm-target">
                <strong>{table ? tableLabels(project.datasets)(table) : project.name}</strong>
                <span className="caption">
                  {table
                    ? [
                        project.name,
                        table.version,
                        dimensions(table, state.lang),
                        when(table.versionCreatedAt, state.lang),
                      ].join(' · ')
                    : t('Таблиц', 'Tables') + ' · ' + project.datasets.length}
                </span>
              </div>
              <p>
                {table
                  ? t(
                      'DAIL удалит все версии таблицы, её словарь, проверки, исследования и историю вопросов. Также исчезнут все диалоги, в которых аналитик имел доступ к таблице, даже если ты спрашивала о других данных.',
                      'All versions of this table, its dictionary, audits, investigations and question history will be deleted. This includes every conversation where the analyst had access to this table, even when you asked about other data.',
                    )
                  : t(
                      'DAIL удалит проект со всеми таблицами, версиями, словарями, диалогами с аналитиком и историей работы.',
                      'DAIL will delete the project, including all tables, versions, dictionaries, analyst conversations and history.',
                    )}
              </p>
              <p>
                {t(
                  'Отменить удаление нельзя. Исходные CSV на компьютере сохранятся.',
                  'This cannot be undone. Your original CSV files will be kept.',
                )}
              </p>
            </>
          )}
          {error && <Notice error={error} />}
          <div className="actions">
            <button type="button" className="outline" disabled={busy} onClick={close}>
              {t('Отмена', 'Cancel')}
            </button>
            {renaming ? (
              <button
                type="submit"
                className="primary"
                disabled={
                  busy || !name.trim() || name.trim() === currentName || name.trim().length > 120
                }
              >
                {t('Сохранить название', 'Save name')}
              </button>
            ) : (
              <button type="submit" className="primary pm-confirm" disabled={busy}>
                {t('Удалить навсегда', 'Delete permanently')}
              </button>
            )}
          </div>
        </form>
      )}
    </dialog>
  )
}
