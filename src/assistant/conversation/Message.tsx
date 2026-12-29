import { useEffect, useRef } from 'react'
import { useDail } from '../../ui.tsx'
import { when, type Dataset } from '../../projects/api.ts'
import { navigate } from '../../projects/library.ts'
import { Limits, failure, running } from '../Codex.tsx'
import { factText } from '../context/facts.ts'
import { columnOf, methodOf, nameOf } from '../study/model.ts'
import { useLog, type Run } from './useLog.ts'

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
  // useLog already fetches on mount. A saved plan edit can change the
  // interpretation without changing the task ID, so refresh on later revisions.
  const previousRevision = useRef(revision)
  useEffect(() => {
    if (previousRevision.current !== revision) {
      previousRevision.current = revision
      log.refresh()
    }
  }, [revision, log.refresh])
  return item ? (
    <div className="ai-insights">
      <b>{t('Интерпретация Codex', 'Codex interpretation')}</b>
      <Message data={data} run={item} />
    </div>
  ) : null
}
