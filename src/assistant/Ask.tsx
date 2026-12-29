import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useDail } from '../ui.tsx'
import type { Dataset } from '../projects/api.ts'
import { store, type Scope } from './conversation/session.ts'
import { Conversation } from './conversation/Conversation.tsx'

export { baseFor } from './conversation/session.ts'
export { useLog } from './conversation/useLog.ts'
export { Message, Insights } from './conversation/Message.tsx'

const ask = createContext<(scope: Scope) => void>(() => {})
const focusColumn = createContext<(id?: string) => void>(() => {})
export function useFocusedColumn(id?: string) {
  const set = useContext(focusColumn)
  useEffect(() => {
    set(id)
    return () => set(undefined)
  }, [id, set])
}
function Star() {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    >
      <path d="M10 3 Q11 11 19 13 Q11 14 10 22 Q9 14 1 13 Q9 11 10 3Z" />
      <path d="M19 1V9M15 5H23" />
    </svg>
  )
}
export function Ask(props: Scope) {
  const open = useContext(ask)
  const { t } = useDail()
  return (
    <button type="button" className="ai-ask" onClick={() => open(props)}>
      <Star />
      {props.label ?? t('Спросить DAIL', 'Ask DAIL')}
    </button>
  )
}
export function AssistantHost({ data, children }: { data: Dataset; children: ReactNode }) {
  const { t, library } = useDail()
  const [scope, set] = useState<Scope>()
  const [column, focus] = useState<string>()
  const [minimized, min] = useState(false)
  const [wide, expand] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const draft = useRef({ key: '', text: '' })
  const { section, runId: id, version } = library
  useEffect(() => {
    if (section === 'study' && id && (!version || version === String(data.versionId))) store(data, id)
  }, [id, section, version, data])
  useEffect(() => {
    const d = dialog.current
    if (!d || !scope || minimized) return
    d.showModal()
    return () => d.close()
  }, [scope, minimized])
  const close = () => {
    min(false)
    set(undefined)
  }
  const open = useCallback(
    (next: Scope) => {
      min(false)
      set(
        next.columnId === undefined && ['quality', 'preparation'].includes(next.section)
          ? { ...next, columnId: column }
          : next,
      )
    },
    [column],
  )
  return (
    <focusColumn.Provider value={focus}>
      <ask.Provider value={open}>
        {children}
        {scope && (
          <>
            {minimized && (
              <button type="button" className="ai-peek ai-ask" onClick={() => min(false)}>
                <Star />
                {t('Развернуть помощника', 'Restore assistant')}
              </button>
            )}
            <dialog
              ref={dialog}
              aria-labelledby="ai-title"
              className={'ai-panel' + (wide ? ' wide' : '')}
              onCancel={close}
            >
              <div className="ai-top">
                <h2 id="ai-title">
                  <Star />
                  {t('Помощник DAIL', 'DAIL assistant')}
                </h2>
                <button type="button" aria-label={t('Свернуть', 'Minimize')} onClick={() => min(true)}>
                  −
                </button>
                <button
                  type="button"
                  aria-label={wide ? t('Сузить', 'Narrow') : t('Развернуть', 'Expand')}
                  onClick={() => expand(!wide)}
                >
                  {wide ? '↙' : '↗'}
                </button>
                <button
                  type="button"
                  aria-label={t('Закрыть помощника', 'Close assistant')}
                  onClick={close}
                >
                  ×
                </button>
              </div>
              <Conversation
                data={data}
                scope={scope}
                close={close}
                key={JSON.stringify(scope)}
                draft={draft.current}
              />
            </dialog>
          </>
        )}
      </ask.Provider>
    </focusColumn.Provider>
  )
}
