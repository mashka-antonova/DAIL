import { useDail } from '../../ui.tsx'
import { when } from '../../projects/api.ts'
import { Notice } from '../../projects/shared.tsx'
import { Consent } from '../Codex.tsx'
import { ContextForm } from '../Context.tsx'
import { columnOf } from '../study/model.ts'
import { TableQuestion, StudyQuestion } from './Composer.tsx'
import { Message } from './Message.tsx'
import { sectionName } from './prompts.ts'
import { useConversation, type Props, type ConversationState } from './useConversation.ts'

function TaskPicker({ chat }: { chat: ConversationState }) {
  const { t, state } = useDail()
  const { task, tasks, changeTask, busy, active, form, selected, local } = chat
  return (
    <>
      <div className="ai-row ai-task">
        <label className="ai-select">
          {t('Задача', 'Task')}
          <select
            value={task}
            disabled={busy || active || form}
            onChange={(e) => changeTask(e.target.value)}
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
          onClick={() => changeTask('')}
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
    </>
  )
}

export function Conversation(props: Props) {
  const { t } = useDail()
  const { data, scope } = props
  const chat = useConversation(props)
  const {
    column,
    research,
    busy,
    active,
    advanced,
    form,
    log,
    config,
    enabled,
    error,
    latest,
    question,
    full,
    choose,
    edit,
    input,
    decide,
    cached,
    stop,
    extend,
    task,
    purpose,
    show,
    send,
  } = chat
  const section = sectionName(scope, t)
  const title = scope.detail ?? section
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
      {!research && <TableQuestion {...props} chat={chat} />}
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
          <TaskPicker chat={chat} />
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
              onDecision={(accept) => decide(r, accept)}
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
            <button type="button" className="outline" onClick={stop}>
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
                  <button className="outline" disabled={busy} onClick={extend}>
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
                <StudyQuestion {...props} chat={chat} />
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
