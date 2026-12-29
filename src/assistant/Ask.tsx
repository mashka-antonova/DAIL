import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, useDail } from '../ui.tsx'
import { get, post, recordPath, problem, when, type Dataset, type Issue } from '../projects/api.ts'
import { navigate, useResource } from '../projects/library.ts'
import { Notice } from '../projects/shared.tsx'
import { Consent, Limits, failure, running, useConfig, type Status } from './Codex.tsx'
import { ContextForm, Dictionary, factText, type SharedFact, type SendBody } from './Context.tsx'
import { columnOf, methodOf, nameOf, type Action, type Task, type TaskSummary } from './studies.ts'
import type { Spec } from '../analysis/types.ts'
import { openAnalysis, preferAssistant } from '../analysis/open.ts'

type Scope = {
  section: 'table' | 'quality' | 'finding' | 'comparison' | 'preparation' | 'study' | 'dictionary'
  columnId?: string | null
  question?: string
  label?: string
  detail?: string
  taskId?: string
  auditId?: string
  findingId?: string
  beforeId?: number
  afterId?: number
  purpose?: 'plan' | 'explain'
  missing?: boolean
}
type Answer = {
  kind: 'plan' | 'clarification' | 'explanation' | 'query' | 'report'
  query?: Spec
  plan: Action[]
  clarification: string
  facts: SharedFact[]
  hypotheses: string[]
  limitations: string[]
  checks: string[]
  future: string[]
}
type Run = Status & {
  task: string
  question: string
  purpose: 'plan' | 'explain' | 'query' | 'report'
  reply: Answer | null
  stale: boolean
  decision: 'accepted' | 'rejected' | null
  auditId?: string
  sent: number
}
type Log = { used: number; limit: number; runs: Run[] }
const ask = createContext<(scope: Scope) => void>(() => {})
const focusColumn = createContext<(id?: string) => void>(() => {})
export function useFocusedColumn(id?: string) {
  const set = useContext(focusColumn)
  useEffect(() => {
    set(id)
    return () => set(undefined)
  }, [id, set])
}
export const baseFor = (id: string, data: Dataset) =>
  recordPath(id, data.id) + '/versions/' + data.versionId
const remember = (data: Dataset) => 'dail:study:' + data.id + ':' + data.versionId
function previous(data: Dataset) {
  try {
    return sessionStorage.getItem(remember(data)) ?? ''
  } catch {
    return ''
  }
}
function store(data: Dataset, id: string) {
  try {
    sessionStorage.setItem(remember(data), id)
  } catch {
    /* optional */
  }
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
  const id = library.path.split('/')[4]
  useEffect(() => {
    if (
      id &&
      library.path.split('/')[3] === 'study' &&
      (!library.path.split('/')[5] || library.path.split('/')[5] === String(data.versionId))
    )
      store(data, id)
  }, [id, library.path, data])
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
  return (
    <focusColumn.Provider value={focus}>
      <ask.Provider
        value={(next) => {
          min(false)
          set(
            next.columnId === undefined && ['quality', 'preparation'].includes(next.section)
              ? { ...next, columnId: column }
              : next,
          )
        }}
      >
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
export function useLog(data: Dataset, taskId: string) {
  const { library } = useDail()
  const path = taskId ? baseFor(library.id!, data) + '/agent-runs?task=' + taskId : ''
  const log = useResource<Log>(path, (s) => get(path, s), true)
  const run = log.value?.runs.at(-1)
  useEffect(() => {
    if (!running(run)) return
    const timeout = setTimeout(log.refresh, 600)
    return () => clearTimeout(timeout)
  }, [run, log.refresh])
  useEffect(() => {
    window.addEventListener('dail:log', log.refresh)
    return () => window.removeEventListener('dail:log', log.refresh)
  }, [log.refresh])
  return log
}

export function Message({
  data,
  run,
  onDecision,
  groupNames,
  onClarify,
}: {
  data: Dataset
  run: Run
  onDecision?: (accept: boolean) => void
  groupNames?: (string | null)[]
  onClarify?: () => void
}) {
  const { t, state, library } = useDail()
  const a = run.reply
  const local = (text: string) =>
    text.replace(
      /\b(column|group)_(\d+)\b/g,
      (value, kind: string, n: string) =>
        (kind === 'column' ? data.columns : groupNames)?.[Number(n) - 1] ?? value,
    )
  const groups = a
    ? ([
        [t('Возможные объяснения', 'Possible explanations'), a.hypotheses],
        [t('Ограничения', 'Limitations'), a.limitations],
        [t('Что проверить', 'Recommended checks'), a.checks],
        [t('На будущее · инструмент пока недоступен', 'For later · tool unavailable'), a.future],
      ] as const)
    : []
  return (
    <article className="ai-message">
      <small>
        {when(run.time, state.lang)} · {data.version} ·{' '}
        {run.sent ? 'Codex' : t('Без отправки', 'Not sent')}
        {a &&
          !run.stale &&
          !a.clarification &&
          ' · ' +
            (a.query
              ? t('Расчёт предложен', 'Calculation suggested')
              : a.plan?.length
                ? t('План предложен', 'Plan suggested')
                : t('Ответ готов', 'Answer ready'))}
      </small>
      <p className="ai-question">{local(run.question)}</p>
      {run.stale && (
        <strong>{t('Результат устарел · сохранён в истории', 'Out of date · saved in history')}</strong>
      )}
      {running(run) && (
        <p role="status">
          {run.state === 'checking'
            ? t('Проверяется подключение…', 'Checking connection…')
            : run.purpose === 'query'
              ? t('Подбираю расчёт…', 'Planning a calculation…')
              : run.purpose === 'plan'
                ? t('Формируется план…', 'Building a plan…')
                : t('Анализируются результаты…', 'Interpreting results…')}
        </p>
      )}
      {run.error && <p role="alert">{failure(run.error, t)}</p>}
      {a && (
        <>
          {a.clarification && (
            <p>
              <b>{t('Требуется уточнение', 'Clarification needed')}</b> · {local(a.clarification)}
              {onClarify && (
                <button className="link" type="button" onClick={onClarify}>
                  {t('Дополнить вопрос', 'Add details')}
                </button>
              )}
            </p>
          )}
          {!!a.facts.length && (
            <>
              <b>{t('Установленные факты · DAIL', 'Verified facts · DAIL')}</b>
              <ul>
                {a.facts.map((f) => (
                  <li key={f.id}>{factText(f, data, t, groupNames)}</li>
                ))}
              </ul>
            </>
          )}
          {!!a.plan.length && (
            <>
              <b>{t('Предложенный план', 'Suggested plan')}</b>
              <ol>
                {a.plan.map((s, i) => (
                  <li key={i}>
                    <b>
                      {nameOf(s.kind, t)} {columnOf(data.columns, s.columnId)}
                    </b>
                    <p>{methodOf(s, t)}</p>
                  </li>
                ))}
              </ol>
            </>
          )}
          {groups.map(
            ([label, items]) =>
              items.length > 0 && (
                <div key={label}>
                  <b>{label}</b>
                  <ul>
                    {items.map((item, i) => (
                      <li key={i}>{local(item)}</li>
                    ))}
                  </ul>
                </div>
              ),
          )}
          {!!run.auditId && (
            <button
              className="link"
              onClick={() =>
                navigate('project/' + library.id + '/' + data.id + '/quality/' + run.auditId)
              }
            >
              {t('Открыть проверку', 'Open audit')} ↗
            </button>
          )}
          {run.decision ? (
            <p>
              {run.decision === 'accepted'
                ? t('Предложение принято', 'Suggestion accepted')
                : t('Предложение отклонено', 'Suggestion declined')}
            </p>
          ) : (
            onDecision &&
            !run.stale &&
            !a.clarification && (
              <div className="ai-row">
                <small>{t('Требуется твоё решение', 'Your decision is needed')}</small>
                <button type="button" className="outline" onClick={() => onDecision(true)}>
                  {a.plan.length
                    ? t('Принять план без запуска', 'Accept plan without running')
                    : t('Принять рекомендацию', 'Accept suggestion')}
                </button>
                <button type="button" onClick={() => onDecision(false)}>
                  {t('Отклонить', 'Decline')}
                </button>
              </div>
            )
          )}
        </>
      )}
      <Limits info={run.info} />
    </article>
  )
}

export function Insights({
  data,
  taskId,
  revision,
}: {
  data: Dataset
  taskId: string
  revision: number
}) {
  const log = useLog(data, taskId)
  const { t } = useDail()
  const item = log.value?.runs.findLast(
    (r) => !r.stale && r.state === 'done' && r.purpose === 'explain' && r.decision !== 'rejected',
  )
  useEffect(() => {
    log.refresh()
  }, [revision, log.refresh])
  return item ? (
    <div className="ai-insights">
      <b>{t('Интерпретация Codex', 'Codex interpretation')}</b>
      <Message data={data} run={item} />
    </div>
  ) : null
}

function Conversation({
  data,
  scope,
  close,
  draft,
}: {
  data: Dataset
  scope: Scope
  close: () => void
  draft: { key: string; text: string }
}) {
  const { library, t, state } = useDail()
  const table = 'project/' + library.id + '/' + data.id
  const root = baseFor(library.id!, data)
  const studies = root + '/investigations'
  const config = useConfig()
  const tasks = useResource<TaskSummary[]>(studies, (s) => get(studies, s))
  const [task, select] = useState(scope.taskId ?? previous(data))
  const draftKey = JSON.stringify([root, scope, task])
  const [question, edit] = useState(() =>
    draft.key === draftKey ? draft.text : (scope.question ?? ''),
  )
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    draft.key = draftKey
    draft.text = question
  }, [draftKey, question, draft])
  const [purpose, choose] = useState<'plan' | 'explain'>(
    scope.purpose ?? (scope.section === 'table' ? 'plan' : 'explain'),
  )
  const [research, advanced] = useState(scope.section !== 'table')
  const [form, show] = useState(false)
  const [busy, work] = useState(false)
  const [error, warn] = useState<Issue>()
  const [cached, cache] = useState(false)
  const [column, pick] = useState(scope.columnId ?? '')
  const selected = tasks.value?.find((v) => v.id === task)
  const log = useLog(data, task)
  const latest = log.value?.runs.at(-1)
  const full = log.value && log.value.used >= log.value.limit
  const active = running(latest)
  const enabled = config.value?.enabled
  const section = {
    table: t('Таблица', 'Table'),
    study: t('Пошаговая проверка', 'Step-by-step check'),
    quality: t('Качество данных', 'Data quality'),
    finding: t('Проблема', 'Finding'),
    preparation: t('Подготовка', 'Preparation'),
    comparison: t('Сравнение версий', 'Version comparison'),
    dictionary: t('Словарь', 'Dictionary'),
  }[scope.section]
  const prompts = scope.missing
    ? [
        t('Насколько существенны пропуски?', 'How important are the missing values?'),
        t('Как исследовать причины пропусков?', 'How can I investigate the causes?'),
        t('Какие способы обработки подходят?', 'How should I handle them?'),
        t(
          'Как изменится результат после удаления записей?',
          'What would change if we removed those records?',
        ),
      ]
    : scope.section === 'table'
      ? [
          t('Как проверить качество данных?', 'How do I check data quality?'),
          t('Как сравнить группы по числу записей?', 'How can I compare group sizes?'),
        ]
      : scope.section === 'preparation'
        ? [
            t(
              'Что проверить перед изменением данных?',
              'What should I check before changing the data?',
            ),
            t('Чем опасно объединение категорий?', 'What risks come with merging categories?'),
          ]
        : scope.section === 'comparison'
          ? [
              t('Как изменения влияют на вывод?', 'How do the changes affect my conclusion?'),
              t('Что проверить в новой версии?', 'What should I check in the new version?'),
            ]
          : [
              t('Объяснить результат', 'Explain the result'),
              t('Почему это могло произойти?', 'What might explain this?'),
              t('Как это влияет на анализ?', 'How does this affect the analysis?'),
              t('Предложить дополнительную проверку', 'Suggest another check'),
              t('Предложить способ обработки', 'Suggest how to handle this'),
            ]
  function change(id: string) {
    select(id)
    store(data, id)
    show(false)
    warn(undefined)
    cache(false)
  }
  async function request(fn: () => Promise<void>) {
    if (busy) return
    work(true)
    warn(undefined)
    try {
      await fn()
    } catch (e) {
      warn(problem(e))
    } finally {
      work(false)
    }
  }
  async function ensure() {
    if (task) return task
    const next = await post<Task>(studies, {
      question,
      mode: 'research',
      columnId: column || null,
      epoch: data.epoch,
    })
    change(next.id)
    tasks.refresh()
    return next.id
  }
  function local() {
    void request(async () => {
      const id = await ensure()
      close()
      navigate(table + '/study/' + id + '/' + data.versionId)
    })
  }
  function send(body: SendBody) {
    void request(async () => {
      const result = await post<{ id: string; cached: boolean }>(root + '/agent-runs', body)
      show(false)
      edit('')
      cache(result.cached)
      window.dispatchEvent(new Event('dail:log'))
    })
  }
  const title = scope.detail ?? section
  function report() {
    if (busy || !question.trim()) return
    preferAssistant(true)
    close()
    openAnalysis(table, question)
  }
  return (
    <div className="ai-body">
      <div className="ai-place">
        <b>
          {data.name} · {data.version}
        </b>
        <span>
          {section}
          {title !== section && ' · ' + title}
          {scope.beforeId && ' · V' + scope.beforeId + ' → V' + scope.afterId}
        </span>
        {column && (
          <span>
            {t('Столбец', 'Column')} · {columnOf(data.columns, column)}
          </span>
        )}
      </div>
      {!research && (
        <>
          <label>
            {t('Вопрос помощнику', 'Question for the assistant')}
            <textarea
              ref={input}
              rows={4}
              maxLength={2000}
              placeholder={t(
                'Например, что означает одна строка?',
                'For example, what does one row represent?',
              )}
              value={question}
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  report()
                }
              }}
            />
          </label>
          <button
            type="button"
            className="primary"
            disabled={!question.trim() || busy}
            onClick={report}
          >
            {t('Получить отчёт', 'Get report')} <Icon>→</Icon>
          </button>
          <small>
            {t(
              'Я подберу проверки и объясню результаты. Ты увидишь, какие данные получит Codex.',
              'I’ll select checks and explain the results. You can review what data Codex will receive.',
            )}
          </small>
          <div className="ai-prompts">
            {[t('Что означает одна строка?', 'What does one row represent?'), ...prompts].map(
              (item) => (
                <button type="button" key={item} onClick={() => edit(item)}>
                  {item}
                </button>
              ),
            )}
          </div>
          <button
            type="button"
            className="link"
            onClick={() => {
              close()
              navigate(table + '/dictionary')
            }}
          >
            {t('Открыть словарь данных', 'Open data dictionary')} <Icon>→</Icon>
          </button>
        </>
      )}
      {scope.section === 'table' && (
        <button
          type="button"
          disabled={busy || active || form}
          className="outline"
          aria-expanded={research}
          onClick={() => advanced(!research)}
        >
          {research
            ? t('К вопросу по таблице', 'Back to table question')
            : t('Планы и история проверок', 'Plans and check history')}
        </button>
      )}
      {research && (
        <>
          <div className="ai-row ai-task">
            <label className="ai-select">
              {t('Задача', 'Task')}
              <select
                value={task}
                disabled={busy || active || form}
                onChange={(e) => {
                  change(e.target.value)
                  edit('')
                }}
              >
                <option value="">{t('Новая задача', 'New task')}</option>
                {tasks.value?.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.question || when(v.updatedAt, state.lang)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="link"
              disabled={busy || active || form}
              onClick={() => {
                change('')
                edit('')
              }}
            >
              {t('Новая задача', 'New task')} ＋
            </button>
          </div>
          {selected && (
            <button type="button" className="link" onClick={local}>
              {t('Открыть пошаговую проверку', 'Open step-by-step check')} ↗
            </button>
          )}
          {tasks.error && <Notice error={tasks.error} retry={tasks.refresh} />}
          {log.error && <Notice error={log.error} retry={log.refresh} />}
          <Consent config={config} />
          {enabled && (
            <div className="ai-budget">
              <span>{t('Запросы к ИИ в этой задаче', 'AI calls for this task')}</span>
              <b>
                {log.value?.used ?? 0} / {log.value?.limit ?? 2}
              </b>
            </div>
          )}
          {error && <Notice error={error} />}
          {log.value?.runs.map((r) => (
            <Message
              key={r.id}
              run={r}
              data={data}
              onClarify={
                r === latest && !r.stale && !active && !busy && !form && !question && !full
                  ? () => {
                      choose(r.purpose === 'explain' ? 'explain' : 'plan')
                      edit(r.question + '\n')
                      input.current?.focus()
                    }
                  : undefined
              }
              onDecision={(accept) =>
                void request(async () => {
                  await post(root + '/agent-runs/' + r.id + '/decision', { accept })
                  window.dispatchEvent(new Event('dail:study'))
                  window.dispatchEvent(new Event('dail:log'))
                  if (accept && r.reply?.plan.length) localAfterDecision()
                })
              }
            />
          ))}
          {cached && (
            <p role="status">
              {t(
                'Использован сохранённый ответ. Новый запрос не понадобился.',
                'Reused saved answer. No new call was needed.',
              )}
            </p>
          )}
          {active && latest ? (
            <button
              type="button"
              className="outline"
              onClick={() =>
                void request(async () => {
                  await post(root + '/agent-runs/' + latest.id + '/stop', {})
                  log.refresh()
                })
              }
            >
              {t('Остановить запрос', 'Stop request')}
            </button>
          ) : (
            <>
              {full && enabled && (
                <div className="ai-check">
                  <b>{t('Лимит запросов для этой задачи исчерпан', 'Task request limit reached')}</b>
                  <p>
                    {t(
                      'Можно продолжить вручную или закрыть помощника.',
                      'Continue manually or close the assistant.',
                    )}
                  </p>
                  <button
                    className="outline"
                    disabled={busy}
                    onClick={() =>
                      void request(async () => {
                        await post(studies + '/' + task + '/extend', {})
                        log.refresh()
                      })
                    }
                  >
                    {t('Разрешить ещё одно обращение', 'Allow one more call')}
                  </button>
                </div>
              )}
              {form && enabled && !full ? (
                <ContextForm
                  data={data}
                  taskId={task}
                  question={question}
                  onQuestion={edit}
                  purpose={purpose}
                  section={scope.section}
                  columnId={column || undefined}
                  auditId={scope.auditId}
                  findingId={scope.findingId}
                  beforeId={scope.beforeId}
                  afterId={scope.afterId}
                  onCancel={() => show(false)}
                  onSend={send}
                  busy={busy}
                />
              ) : (
                <>
                  <div className="ai-prompts">
                    {prompts.map((item) => (
                      <button type="button" key={item} onClick={() => edit(item)}>
                        {item}
                      </button>
                    ))}
                  </div>
                  <label>
                    {t('Столбец для вопроса', 'Question column')}
                    <select value={column} onChange={(e) => pick(e.target.value)}>
                      <option value="">{t('Вся таблица', 'Whole table')}</option>
                      {data.columns.map((name, i) => (
                        <option key={i} value={'c' + i}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Dictionary data={data} columnId={column || undefined} />
                  <label>
                    {t('Вопрос помощнику', 'Question for the assistant')}
                    <textarea
                      ref={input}
                      maxLength={2000}
                      value={question}
                      rows={3}
                      onChange={(e) => edit(e.target.value)}
                      placeholder={t('Что хочешь выяснить?', 'What would you like to find out?')}
                    />
                  </label>
                  {enabled && (
                    <div className="ai-row">
                      <button
                        type="button"
                        aria-pressed={purpose === 'plan'}
                        onClick={() => choose('plan')}
                      >
                        {t('Составить план', 'Build a plan')}
                      </button>
                      <button
                        type="button"
                        aria-pressed={purpose === 'explain'}
                        onClick={() => choose('explain')}
                      >
                        {t('Объяснить результат', 'Explain results')}
                      </button>
                    </div>
                  )}
                  <div className="ai-row ai-actions">
                    <button
                      type="button"
                      className="outline"
                      disabled={busy}
                      onClick={() => {
                        close()
                        openAnalysis(table, question)
                      }}
                    >
                      {t('Перейти к анализу', 'Open analysis')} →
                    </button>
                    <button className="outline" type="button" disabled={busy} onClick={local}>
                      {task
                        ? t('К этапам', 'View steps')
                        : t('Создать план проверки', 'Create check plan')}
                    </button>
                    {enabled && (
                      <button
                        className="primary"
                        type="button"
                        disabled={busy || !question.trim() || !!full}
                        onClick={() =>
                          void request(async () => {
                            await ensure()
                            show(true)
                          })
                        }
                      >
                        {t('Что увидит помощник', 'What the assistant will see')} →
                      </button>
                    )}
                  </div>
                  {!enabled && (
                    <small>
                      {t(
                        'В «Анализе» можно выбрать «Ручной расчёт» или «Пошаговую проверку». Оба режима работают без ИИ.',
                        'Open Analysis and choose Manual calculation or Step-by-step check. Both work without AI.',
                      )}
                    </small>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
  function localAfterDecision() {
    close()
    navigate(table + '/study/' + task)
  }
}
