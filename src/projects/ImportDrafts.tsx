import { useState } from 'react'
import { useDail } from '../ui.tsx'
import {
  get,
  post,
  problem,
  when,
  type Issue,
  type Preview,
  type ProjectFields,
  type Saved,
} from './api.ts'
import { navigate, useResource } from './library.ts'
import { Notice } from './shared.tsx'
import './batch.css'

export type DraftId = { id: string; expiresAt: string }
export type Slot = { slot: number; name: string; preview?: Preview; saved?: Saved; file?: File }
export type ImportDraft = DraftId & ProjectFields & { scope?: string; target: string; items: Slot[] }
type Summary = DraftId & {
  target: string | null
  name: string
  firstFile: string
  total: number
  ready: number
  saved: number
}
export const draftPath = '/import-drafts'

export function ImportDrafts({ scope }: { scope?: string }) {
  const {
    t,
    state: { lang },
  } = useDail()
  const list = useResource(draftPath, (signal) => get<Summary[]>(draftPath, signal))
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Issue>()
  async function remove(id: string) {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      await post(draftPath + '/' + id + '/delete', {})
      setConfirm('')
      list.refresh()
    } catch (reason) {
      setError(problem(reason))
    } finally {
      setBusy(false)
    }
  }
  const drafts = list.value?.filter((batch) => !scope || batch.target === scope)
  if (!drafts?.length) return null
  return (
    <section className="import-drafts">
      <h2>{t('Незавершённые загрузки', 'Unfinished uploads')}</h2>
      {drafts.map(({ id, expiresAt, total, saved, ready, firstFile, name }) => (
        <div className="import-draft" key={id}>
          <div>
            <strong>
              {name ? name + ' · ' : ''}
              {firstFile}
            </strong>
            <p>
              {t('Файлов', 'Files')} · {total} · {t('В проекте', 'Saved')} {saved} ·{' '}
              {t('В черновике', 'Ready')} {ready}
              {total > saved + ready &&
                ' · ' + t('Выбрать заново', 'Select again') + ' ' + (total - saved - ready)}
            </p>
            <p>
              {t('Доступно на этом компьютере до', 'Available locally until')} {when(expiresAt, lang)}
            </p>
          </div>
          {confirm === id ? (
            <div className="draft-controls">
              <span>
                {t(
                  'Удалить временные копии? Таблицы в проекте останутся.',
                  'Delete temporary copies? Saved tables will stay in the project.',
                )}
              </span>
              <button type="button" className="outline" disabled={busy} onClick={() => void remove(id)}>
                {t('Да, удалить', 'Yes, delete')}
              </button>
              <button type="button" className="link" disabled={busy} onClick={() => setConfirm('')}>
                {t('Отмена', 'Cancel')}
              </button>
            </div>
          ) : (
            <div className="draft-controls">
              <button type="button" className="outline" onClick={() => navigate('import/draft/' + id)}>
                {t('Продолжить загрузку', 'Resume upload')}
              </button>
              <button type="button" className="link" disabled={busy} onClick={() => setConfirm(id)}>
                {t('Удалить черновик', 'Delete draft')}
              </button>
            </div>
          )}
        </div>
      ))}
      {error && <Notice error={error} retry={list.refresh} />}
    </section>
  )
}
