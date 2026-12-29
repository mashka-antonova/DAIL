import { useEffect, useRef, useState } from 'react'
import { useDail } from '../ui.tsx'
import {
  get,
  dimensions,
  post,
  recordPath,
  type Overview,
  type Dataset,
  type Saved,
  type Issue,
  problem,
} from '../projects/api.ts'
import { navigate, useResource } from '../projects/library.ts'
import { Notice, tableLabels } from '../projects/shared.tsx'
import type { Task } from './studies.ts'
import { analytical, fromHome, withAssistant } from '../analysis/open.ts'

type Source = Saved & { name: string; versionId: number; epoch: number }
let upload: Source | undefined
export function attachNewTable(saved: Saved, name: string) {
  upload = { ...saved, name, versionId: 1, epoch: 0 }
  navigate('')
}
export function useSelection() {
  const [selected, select] = useState(upload)
  useEffect(() => {
    upload = undefined
  }, [])
  const [busy, set] = useState(false)
  const [error, warn] = useState<Issue>()
  const { state, send } = useDail()
  async function start() {
    if (!selected || busy) return
    set(true)
    warn(undefined)
    const path =
      recordPath(selected.projectId, selected.datasetId) +
      '/versions/' +
      selected.versionId +
      '/investigations'
    try {
      if (withAssistant() || analytical(state.draft)) {
        const route = await fromHome(selected, state.draft, state.mode === 'quick')
        send({ type: 'draft', value: '' })
        navigate(route)
        return
      }
      const task = await post<Task>(path, {
        question: state.draft,
        mode: state.mode,
        epoch: selected.epoch,
      })
      send({ type: 'draft', value: '' })
      const route =
        'project/' +
        selected.projectId +
        '/' +
        selected.datasetId +
        '/study/' +
        task.id +
        '/' +
        selected.versionId
      if (state.mode === 'quick' && !task.clarification) {
        try {
          await post(path + '/' + task.id + '/answer', { epoch: task.epoch, revision: task.revision })
        } catch {
          navigate(route)
          return
        }
      }
      navigate(route)
    } catch (e) {
      warn(problem(e))
    } finally {
      set(false)
    }
  }
  return {
    selected,
    select: (source?: Source) => {
      if (source && state.attached) send({ type: 'detach' })
      warn(undefined)
      select(source)
    },
    start,
    busy,
    error,
  }
}
export function PickSource({ choose, close }: { choose: (s: Source) => void; close: () => void }) {
  const { library, t, state } = useDail()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  const items = library.items.value ?? []
  const [id, pick] = useState(items.find((item) => item.tableCount)?.id ?? '')
  const [column, select] = useState('')
  const path = id ? '/projects/' + id : ''
  const { value, error, refresh } = useResource<Overview>(path, (s) => get(path, s))
  const table = value?.datasets.find((d) => d.id === column) ?? value?.datasets[0]
  const tableName = tableLabels(value?.datasets ?? [])
  function useTable(d: Dataset) {
    choose({
      projectId: id,
      datasetId: d.id,
      name: tableName(d),
      epoch: d.epoch,
      versionId: d.versionId,
    })
    close()
  }
  return (
    <dialog className="ai-picker" ref={dialog} onCancel={close} aria-labelledby="pick-table">
      <h2 id="pick-table">{t('Выбрать таблицу', 'Select a table')}</h2>
      <label>
        {t('Проект', 'Project')}
        <select
          value={id}
          onChange={(e) => {
            pick(e.target.value)
            select('')
          }}
        >
          {items
            .filter((p) => p.tableCount > 0)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </label>
      {error && <Notice error={error} retry={refresh} />}
      <label>
        {t('Таблица', 'Table')}
        <select value={table?.id ?? ''} onChange={(e) => select(e.target.value)}>
          {value?.datasets.map((d) => (
            <option key={d.id} value={d.id}>
              {tableName(d)} · {d.version}
            </option>
          ))}
        </select>
      </label>
      {table && (
        <p className="caption ai-selection">
          {tableName(table)} · {table.version} · {dimensions(table, state.lang)}
        </p>
      )}
      <div className="ai-row">
        <button type="button" onClick={close}>
          {t('Отмена', 'Cancel')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!table}
          onClick={() => table && useTable(table)}
        >
          {t('Выбрать', 'Select')} →
        </button>
      </div>
    </dialog>
  )
}
