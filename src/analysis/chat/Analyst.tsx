import { useEffect, useRef, useState } from 'react'
import { useDail } from '../../ui.tsx'
import { get, post, problem, type Dataset, type Overview, type Issue } from '../../projects/api.ts'
import { navigate, useResource } from '../../projects/library.ts'
import { Loading, Notice } from '../../projects/shared.tsx'
import { useConfig } from '../../assistant/Codex.tsx'
import {
  type Action,
  type Catalog,
  type Consent,
  type Depth,
  type Message,
  type ResultId,
} from '../analyst.ts'
import { takeText } from '../open.ts'
import type { QuestionEditor } from '../QuestionInput.tsx'
import { AnalystReport } from './AnalystReport.tsx'
import { explanation } from './errors.ts'
import { Composer } from './Composer.tsx'
import { Confirmation, type Preview } from './Confirmation.tsx'
import { Controls } from './Controls.tsx'
import { Earlier, Dialogs } from './Dialogs.tsx'
import { useConversation } from './useConversation.ts'

type Props = { project: Overview; table: string; data: Dataset; dialogId?: string }

// Keep unsent drafts in this page's memory only. Changing the focus table
// or switching to manual mode never submits a draft or records it in the URL.
const drafts = new Map<string, string>()

export function Analyst({ project, table, data, dialogId }: Props) {
  const {
    state: { lang },
    t,
    library,
  } = useDail()
  const base = '/projects/' + project.id + '/analyst'
  const route = table + '/analysis/'
  const catalog = useResource<Catalog>(base, (signal) => get(base, signal), true)
  const path = dialogId ? base + '/dialogs/' + dialogId : ''
  const room = useConversation(path)
  const config = useConfig()
  const draftKey = path || base
  function remember(value: string) {
    drafts.delete(draftKey)
    if (value) drafts.set(draftKey, value)
    if (drafts.size > 24) drafts.delete(drafts.keys().next().value!)
  }
  const [preview, review] = useState<Preview>()
  const [busy, wait] = useState(false)
  const [error, warn] = useState<Issue>()
  const box = useRef<QuestionEditor>(null)
  const consent = useRef<HTMLElement>(null)
  const report = useRef<HTMLDivElement>(null)
  const dialogs = useRef<HTMLElement>(null)
  const alert = useRef<HTMLDivElement>(null)
  const messages = room.value?.messages ?? []
  const latest = messages.at(-1)
  const [pickedDepth, setDepth] = useState<Depth>()
  const depth = pickedDepth ?? latest?.depth ?? 'quick'
  const stale = room.value?.dialog.stale
  const running = latest?.state === 'running'
  const pending = running || latest?.state === 'join' || latest?.state === 'extend'
  const canWrite = (!dialogId || room.value) && !pending && !stale
  useEffect(() => {
    const question = takeText(table)
    if (!dialogId && question.trim()) {
      box.current?.write(question)
      void prepare(question)
    }
  }, [table, dialogId])
  useEffect(() => {
    if (preview) consent.current?.scrollIntoView({ block: 'nearest' })
  }, [preview])
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  useEffect(() => {
    if (latest) report.current?.scrollIntoView({ block: 'start' })
  }, [latest?.id])
  useEffect(() => {
    if (latest && !running) catalog.refresh()
  }, [latest?.id, running, catalog.refresh])

  async function prepare(input: string, recalculateId?: string, selected: Depth = depth) {
    const question = input.trim()
    if (busy || !question) return
    wait(true)
    warn(undefined)
    try {
      const prepared = await post<Consent>(base + '/preview', {
        dialogId: recalculateId ? null : (dialogId ?? null),
        focusId: data.id,
        question,
        depth: selected,
        lang,
        recalculateId,
      })
      review({ ...prepared, question, recalculateId })
    } catch (e) {
      // A failed depth change invalidates the previous confirmation in this view.
      review(undefined)
      const issue = problem(e)
      warn(issue)
      if (issue.code === 'version_changed') {
        catalog.refresh()
        room.refresh()
      }
    } finally {
      wait(false)
    }
  }

  async function run(action?: Action) {
    if (busy || (action ? !latest : !preview || !config.value)) return
    wait(true)
    warn(undefined)
    try {
      if (!action && !config.value?.enabled) {
        const enabled = await post<{ enabled: boolean; cliError?: string }>('/assistant', {
          enabled: true,
        })
        window.dispatchEvent(new Event('dail:config'))
        if (!enabled.enabled) {
          warn({ code: enabled.cliError ?? 'cli_missing' })
          return
        }
        if (location.hash !== '#' + library.path) return
      }
      const result = action
        ? await post<ResultId>(base + '/messages/' + latest!.id + '/action', { action })
        : await post<ResultId>(base + '/ask', { token: preview!.token })
      if (!action && drafts.get(draftKey)?.trim() === preview?.question) drafts.delete(draftKey)
      if (location.hash !== '#' + library.path) return
      review(undefined)
      if (!action) drafts.delete(draftKey)
      if (dialogId !== result.dialogId) navigate(route + result.dialogId)
      else {
        room.refresh()
        catalog.refresh()
      }
    } catch (e) {
      const issue = problem(e)
      warn(issue)
      // The server consumes a confirmation token on the first attempt.
      // Never reuse it, even when the network drops after a successful send.
      if (!action) review(undefined)
      room.refresh()
      catalog.refresh()
    } finally {
      wait(false)
    }
  }

  function cancel() {
    review(undefined)
    warn(undefined)
    requestAnimationFrame(() => box.current?.focus())
  }
  function challenge() {
    const text = t(
      'Попробуй опровергнуть последний вывод. Перепроверь его на данных. Выбери уместные альтернативы по периоду, составу групп, пропускам или крупнейшим значениям. Сохрани исходную формулу проекта как базу. Покажи, при каком условии меняется рекомендация и чего мы ещё не знаем.',
      'Try to disprove the last conclusion with actual calculations. Test relevant periods, group composition, missing data or influential values. Keep the project formula as baseline. State when the recommendation changes and what remains unknown.',
    )
    setDepth('deep')
    void prepare(text, undefined, 'deep')
  }
  const recalculate = (message: Message) =>
    message.stale && !busy && !preview && !pending
      ? () => void prepare(message.question, message.id, message.depth ?? 'quick')
      : undefined
  return (
    <div className="qa-layout">
      <div className="qa-work va-work">
        {room.error ? (
          <Notice error={room.error} retry={room.refresh} />
        ) : (
          dialogId && !room.value && <Loading />
        )}
        {messages.slice(0, -1).map((message) => (
          <Earlier key={message.id} message={message} recalculate={recalculate(message)} />
        ))}
        {latest && (
          <div className="va-current" ref={report}>
            <AnalystReport key={latest.id} message={latest} recalculate={recalculate(latest)}>
              <div className="va-controls">
                <Controls message={latest} busy={busy} act={run} />
                {!pending && !preview && (
                  <div className="qa-actions va-jumps">
                    {canWrite && latest.state === 'done' && latest.answer && (
                      <button className="outline" type="button" disabled={busy} onClick={challenge}>
                        {t('Оспорить вывод', 'Challenge conclusion')}
                      </button>
                    )}
                    {canWrite && (
                      <button className="link" type="button" onClick={() => box.current?.focus()}>
                        {t('К уточнению', 'Follow up')} ↓
                      </button>
                    )}
                    <button
                      className="link"
                      type="button"
                      onClick={() => {
                        dialogs.current?.focus({ preventScroll: true })
                        dialogs.current?.scrollIntoView({ block: 'start' })
                      }}
                    >
                      {t('К диалогам', 'Conversations')}
                    </button>
                  </div>
                )}
                {!stale && (latest.state === 'error' || latest.state === 'stopped') && !preview && (
                  <button
                    type="button"
                    className="outline"
                    disabled={busy}
                    onClick={() => {
                      box.current?.write(latest.question)
                      box.current?.focus()
                    }}
                  >
                    {t('Вернуть вопрос в поле ввода', 'Edit this question')}
                  </button>
                )}
              </div>
            </AnalystReport>
          </div>
        )}
        {preview ? (
          <Confirmation
            ref={consent}
            preview={preview}
            busy={busy}
            config={config}
            changeDepth={(next) => {
              setDepth(next)
              void prepare(preview.question, preview.recalculateId, next)
            }}
            confirm={() => void run()}
            cancel={cancel}
          />
        ) : canWrite ? (
          <Composer
            key={draftKey}
            box={box}
            initial={drafts.get(draftKey)}
            latest={latest}
            tables={catalog.value?.tables}
            depth={depth}
            setDepth={setDepth}
            busy={busy}
            onDraft={remember}
            prepare={prepare}
          />
        ) : stale && !pending ? (
          <p className="qa-note">
            {t(
              'В этом диалоге остались прежние результаты. Выбери вопрос для нового исследования или начни новый диалог.',
              'This conversation keeps the original results. Choose a question to investigate again or start a new chat.',
            )}
          </p>
        ) : null}
        {busy && <span role="status">{t('Подожди немного…', 'One moment…')}</span>}
        {error && (
          <div ref={alert}>
            {[
              'offline',
              'not_found',
              'table_missing',
              'assistant_busy',
              'assistant_off',
              'busy',
            ].includes(error.code) ? (
              <Notice error={error} />
            ) : (
              <p role="alert" className="qa-note">
                {explanation(error.code, t)}
              </p>
            )}
          </div>
        )}
      </div>
      <Dialogs ref={dialogs} catalog={catalog} dialogId={dialogId} route={route} busy={busy} />
    </div>
  )
}
