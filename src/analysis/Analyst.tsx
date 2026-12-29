import { useEffect, useRef, useState } from 'react'
import { useDail } from '../ui.tsx'
import { get, post, problem, when, type Dataset, type Overview, type Issue } from '../projects/api.ts'
import { navigate, useResource } from '../projects/library.ts'
import { Loading, Notice } from '../projects/shared.tsx'
import { useConfig } from '../assistant/Codex.tsx'
import {
  mergeConversation,
  type Action,
  type Catalog,
  type Consent,
  type Conversation,
  type Depth,
  type Message,
  type ResultId,
} from './analyst.ts'
import { AnalystReport, Sources, explanation } from './AnalystReport.tsx'
import { takeText } from './open.ts'
import './deep.css'

type Preview = Consent & { question: string; recalculateId?: string }
type Props = { project: Overview; table: string; data: Dataset; dialogId?: string }

// Keep unsent drafts in this page's memory only. Changing the focus table
// or switching to manual mode never submits a draft or records it in the URL.
const drafts = new Map<string, string>()

function DepthChoice({
  depth,
  change,
  disabled,
}: {
  depth: Depth
  change: (value: Depth) => void
  disabled: boolean
}) {
  const { t } = useDail()
  return (
    <div className="vi-depth" role="group" aria-label={t('Глубина анализа', 'Analysis depth')}>
      {(['quick', 'deep'] as const).map((value) => (
        <button
          key={value}
          type="button"
          disabled={disabled}
          aria-pressed={depth === value}
          onClick={() => {
            if (depth !== value) change(value)
          }}
        >
          <span aria-hidden="true">{value === 'quick' ? '↗' : '✧'}</span>
          {value === 'quick'
            ? t('Быстрый ответ', 'Quick answer')
            : t('Глубокий анализ', 'Deep analysis')}
        </button>
      ))}
    </div>
  )
}

function Controls({
  message,
  busy,
  act,
}: {
  message: Message
  busy: boolean
  act: (action: Action) => void
}) {
  const { t } = useDail()
  const phase = {
    planning: t('Выбираю показатели и способ расчёта…', 'Choosing metrics and an approach…'),
    calculating: t('Выполняю расчёты на компьютере…', 'Calculating on this computer…'),
    reviewing: t(
      'Проверяю результаты и ищу, что стоит уточнить…',
      'Checking results and looking for gaps…',
    ),
    interpreting: t('Готовлю выводы по результатам…', 'Preparing conclusions…'),
  }
  if (message.state === 'running')
    return (
      <div className="qa-actions va-progress">
        <span className="va-pulse" aria-hidden="true" />
        <strong role="status">{phase[message.phase]}</strong>
        <span className="qa-fill" />
        <button className="outline" type="button" disabled={busy} onClick={() => act('stop')}>
          {t('Остановить', 'Stop')}
        </button>
      </div>
    )
  if (message.stale && (message.state === 'join' || message.state === 'extend'))
    return (
      <button className="outline" type="button" disabled={busy} onClick={() => act('stop')}>
        {t('Остановить анализ прежних версий', 'Stop analysis of older versions')}
      </button>
    )
  if (message.state === 'join')
    return (
      <div className="qa-actions va-join">
        <button
          className="primary"
          type="button"
          disabled={busy || !message.links.length}
          onClick={() => act('join')}
        >
          {t('Подтвердить связь', 'Confirm relationship')}
        </button>
        <button className="outline" type="button" disabled={busy} onClick={() => act('finish')}>
          {t('Завершить без объединения', 'Finish without joining')}
        </button>
      </div>
    )
  if (message.state === 'extend')
    return (
      <div className="va-extend">
        <p>
          {t(
            'Лимит на этот вопрос достигнут. Можно отправить результаты в Codex ещё один раз или закончить с уже полученными данными.',
            'This question has reached its limit. Send the results to Codex once more or finish with the available data.',
          )}
        </p>
        <div className="qa-actions">
          <button className="primary" type="button" disabled={busy} onClick={() => act('extend')}>
            {t('Разрешить ещё один запрос', 'Allow one more request')}
          </button>
          <button className="outline" type="button" disabled={busy} onClick={() => act('finish')}>
            {t('Завершить без запроса', 'Finish without another request')}
          </button>
        </div>
      </div>
    )
  return null
}

function Earlier({ message, recalculate }: { message: Message; recalculate?: () => void }) {
  const {
    state: { lang },
  } = useDail()
  const [expanded, setExpanded] = useState(false)
  return (
    <details className="va-earlier" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary>
        {message.question} <small>{when(message.time, lang)}</small>
      </summary>
      {expanded && <AnalystReport message={message} recalculate={recalculate} />}
    </details>
  )
}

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
  const received = useRef<{ path: string; value: Conversation } | null>(null)
  const room = useResource<Conversation>(
    path,
    async (signal) => {
      const previous = received.current?.path === path ? received.current.value : undefined
      const tail = previous?.messages.at(-1)
      const search =
        tail && previous?.revision
          ? '?' + new URLSearchParams({ tail: tail.id, known: previous.revision })
          : ''
      const update = await get<Conversation>(path + search, signal)
      const value = mergeConversation(previous, update)
      if (!signal.aborted) received.current = { path, value }
      return value
    },
    true,
  )
  const config = useConfig()
  const draftKey = path || base
  const [text, update] = useState(() => drafts.get(draftKey) ?? '')
  function write(value: string) {
    update(value)
    drafts.delete(draftKey)
    if (value) drafts.set(draftKey, value)
    if (drafts.size > 24) drafts.delete(drafts.keys().next().value!)
  }
  const [preview, review] = useState<Preview>()
  const [busy, wait] = useState(false)
  const [error, warn] = useState<Issue>()
  const box = useRef<HTMLTextAreaElement>(null)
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
  const choices = latest
    ? latest.next
    : [
        t('Что означает одна строка?', 'What does each row represent?'),
        t('Какие различия между группами самые заметные?', 'Which groups differ most?'),
        t('Где чаще встречаются пропуски?', 'Where are values most often missing?'),
      ]
  useEffect(() => {
    const question = takeText(table)
    if (!dialogId && question.trim()) {
      write(question)
      void prepare(question)
    }
  }, [table, dialogId])
  useEffect(() => {
    if (!running) return
    const id = window.setTimeout(room.refresh, 850)
    return () => window.clearTimeout(id)
  }, [running, room.value, room.refresh])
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

  function fill(question: string) {
    write(question)
    box.current?.focus()
  }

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
      if (!action) write('')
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
                    onClick={() => fill(latest.question)}
                  >
                    {t('Вернуть вопрос в поле ввода', 'Edit this question')}
                  </button>
                )}
              </div>
            </AnalystReport>
          </div>
        )}
        {preview ? (
          <section className="paper qa-card va-consent" ref={consent}>
            <div className="qa-actions">
              <span className="minor">{t('Подтверждение', 'Confirmation')}</span>
              <span className="qa-fill" />
              <span className="qa-caption">Codex · {preview.model}</span>
            </div>
            <h2>{preview.question}</h2>
            <DepthChoice
              depth={preview.depth}
              disabled={busy}
              change={(next) => {
                setDepth(next)
                void prepare(preview.question, preview.recalculateId, next)
              }}
            />
            {preview.recalculateId && (
              <p className="qa-note">
                {t(
                  'ИИ заново выберет метод и проверит вопрос по текущим данным в новом диалоге. Прежний отчёт сохранится.',
                  'The analyst will choose a method afresh using the current data in a new conversation. The old report stays available.',
                )}
              </p>
            )}
            <Sources tables={preview.tables} label={t('Рабочие таблицы проекта', 'Project tables')} />
            <p>
              {t(
                'Codex получит вопрос, часть диалога, названия таблиц и столбцов, разрешённые описания из словаря и сводки.',
                'Codex receives your question, relevant chat history, table and column names, shared dictionary entries and summaries.',
              )}{' '}
              {preview.exampleLimit === 0
                ? t(
                    'Чтобы уместить все таблицы, DAIL убрал примеры значений.',
                    'DAIL omitted examples to fit all tables.',
                  )
                : t(
                    `Примеров значений на столбец — до ${preview.exampleLimit ?? 5}.`,
                    `Up to ${preview.exampleLimit ?? 5} sample values per column.`,
                  )}{' '}
              {t(
                'Далее Codex получит результаты расчётов. Перед объединением таблиц ты увидишь связь.',
                'Codex will also receive calculation results. Review relationships before any join.',
              )}
            </p>
            <details>
              <summary>
                {t('Что получит Codex в первом запросе', 'Preview the first request to Codex')}
              </summary>
              <pre>{preview.prompt}</pre>
            </details>
            <strong>
              {t('По подписке ChatGPT · до ', 'ChatGPT plan · up to ')}
              {preview.limit}
              {t(' обращений на вопрос', ' calls per question')}
            </strong>
            <p className="qa-caption">
              {t(
                'Каждое обращение расходует лимит ChatGPT. API-ключ не используется. Если лимит закончится во время запроса, могут списаться купленные кредиты.',
                'Each call uses your ChatGPT allowance. No API key is used. If the limit is reached during a request, purchased credits may apply.',
              )}
            </p>
            <div className="qa-actions">
              <button
                type="button"
                className="primary"
                disabled={busy || !config.value || !preview.token}
                onClick={() => void run()}
              >
                {config.value?.enabled
                  ? t('Подтвердить и отправить', 'Confirm and send')
                  : t('Включить ИИ и отправить', 'Enable AI and send')}
              </button>
              <button type="button" className="outline" disabled={busy} onClick={cancel}>
                {preview.recalculateId ? t('Отмена', 'Cancel') : t('Изменить вопрос', 'Edit question')}
              </button>
            </div>
            {config.error && <Notice error={config.error} retry={config.refresh} />}
          </section>
        ) : canWrite ? (
          <section className="paper qa-compose va-compose">
            <h2>
              {latest
                ? t('Продолжить диалог', 'Continue conversation')
                : t('Что хочешь узнать из данных?', 'What would you like to know?')}
            </h2>
            <DepthChoice depth={depth} change={setDepth} disabled={busy} />
            <p className="qa-caption">
              {depth === 'quick'
                ? t(
                    'Краткий вывод и расчёты по таблицам проекта.',
                    'A short answer with calculations across the project.',
                  )
                : t(
                    'Аналитик проверит несколько объяснений, покажет графики и предложит действия.',
                    'The analyst will test alternative explanations, show charts and suggest actions.',
                  )}
            </p>
            <textarea
              ref={box}
              aria-label={t('Вопрос аналитику', 'Question for the analyst')}
              maxLength={2000}
              rows={latest ? 2 : 3}
              value={text}
              disabled={busy}
              onChange={(e) => write(e.target.value)}
              placeholder={
                latest
                  ? t(
                      'Уточни вопрос или предложи, что ещё проверить',
                      'Ask a follow-up or suggest another check',
                    )
                  : t(
                      'Например, какие группы отличаются сильнее всего и почему?',
                      'For example, which groups differ the most and why?',
                    )
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void prepare(text)
                }
              }}
            />
            <div className="qa-actions">
              <span className="qa-caption">
                {t('Отправка в Codex после подтверждения', 'Nothing sent to Codex until you confirm')}
              </span>
              <span className="qa-fill" />
              <button
                type="button"
                className="primary"
                disabled={busy || !text.trim()}
                onClick={() => void prepare(text)}
              >
                {latest ? t('Уточнить', 'Ask follow-up') : t('Получить отчёт', 'Get report')} →
              </button>
            </div>
            {!!choices.length && (
              <div className="qa-chips">
                {choices.map((q, i) => (
                  <button key={i} type="button" disabled={busy} onClick={() => fill(q)}>
                    {q}
                  </button>
                ))}
              </div>
            )}
            {catalog.value && (
              <Sources
                tables={catalog.value.tables}
                label={t('Рабочие таблицы проекта', 'Project tables')}
              />
            )}
          </section>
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
      <aside
        className="qa-history va-dialogs"
        ref={dialogs}
        tabIndex={-1}
        aria-label={t('Диалоги проекта', 'Project conversations')}
      >
        <div className="qa-actions">
          <b>{t('Диалоги проекта', 'Project conversations')}</b>
          {dialogId && (
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => navigate(route + 'chat')}
            >
              ＋ {t('Новый диалог', 'New conversation')}
            </button>
          )}
        </div>
        {catalog.error && <Notice error={catalog.error} retry={catalog.refresh} />}
        {catalog.value?.dialogs.length === 0 && (
          <p className="caption">
            {t(
              'Здесь сохранятся вопросы и отчёты по всем таблицам проекта.',
              'Questions and reports across the project will appear here.',
            )}
          </p>
        )}
        <div className="qa-list">
          {catalog.value?.dialogs.map((dialog) => (
            <button
              type="button"
              key={dialog.id}
              aria-current={dialog.id === dialogId ? 'page' : undefined}
              disabled={busy}
              onClick={() => navigate(route + dialog.id)}
            >
              {dialog.title}
              <small>
                {dialog.stale && t('Прежние версии · ', 'Older versions · ')}
                {when(dialog.time, lang)}
              </small>
            </button>
          ))}
        </div>
      </aside>
    </div>
  )
}
