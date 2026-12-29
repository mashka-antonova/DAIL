import { current, required, status } from '../core/state.ts'
import { baseSteps } from '../core/demo.ts'
import { goal, rule, advice, stageName, extraName, trimLabel } from '../core/words.ts'
import { Icon, now, useStudy } from '../ui.tsx'
import { Modes, ErrorMessage } from './controls.tsx'
import { statusLabel } from '../app/Navigation.tsx'
import { Answer, Result } from './Results.tsx'

function SourceLine() {
  const { p, t, show } = useStudy()
  const data = current(p, 'data')
  const label = `${p.source.name} · ${p.source.version}`
  return (
    <div className="source-line">
      {t('Источник', 'Source')}
      {data ? (
        <button
          className="link"
          onClick={() =>
            show({
              kind: 'rows',
              title: t('Исходные записи', 'Source records'),
              ids: data.rows.map((r) => r.id),
            })
          }
        >
          {label} · {data.rows.length} × {data.fields.length} <Icon>↗</Icon>
        </button>
      ) : (
        <span>{label}</span>
      )}
    </div>
  )
}

function ExtraLink() {
  const { t, p, send } = useStudy()
  if (!p.plan.includes('extra')) return null
  return (
    <button className="link" onClick={() => send({ type: 'select', step: 'extra' })}>
      {extraName(t)} · {statusLabel(status(p, 'extra'), t)} <Icon>→</Icon>
    </button>
  )
}

function Quick() {
  const { p, send, t } = useStudy()
  const complete = !!current(p, 'conclusion')
  const last = baseSteps.findLast((step) => current(p, step))
  const audit = current(p, 'quality')
  const prep = current(p, 'prepare')
  return (
    <article className="paper quick">
      {complete ? (
        <Answer />
      ) : (
        <>
          <div>
            <h2>
              {last
                ? t('Что уже известно', 'What we know so far')
                : t('Расчёт ещё не запускался', 'No calculations yet')}
            </h2>
            <p className="explain">
              {t(
                'Можно выполнить оставшиеся шаги для ответа. Дополнительная проверка запускается отдельно.',
                'You can run the remaining steps for the answer. The optional check runs separately.',
              )}
            </p>
          </div>
          <div>
            <button className="primary" onClick={() => send({ type: 'finish', time: now() })}>
              {last ? t('Завершить расчёт', 'Finish calculation') : t('Получить ответ', 'Get answer')}
              <Icon>→</Icon>
            </button>
          </div>
          {last && <Result step={last} />}
          {audit && prep && (
            <p className="caption">
              {t('Проверено записей', 'Records checked')} — {audit.total}. {t('Повторов', 'Repeats')} —{' '}
              {audit.repeats.length}. {t('Изменений в расчёте', 'Changes in calculation')} —{' '}
              {prep.changes.length}. {t('Пустых значений channel', 'Empty channel values')} —{' '}
              {prep.emptyAfter}.
            </p>
          )}
        </>
      )}
      <SourceLine />
      <ExtraLink />
      <div className="actions">
        <button
          className={complete ? 'primary' : 'outline'}
          onClick={() => send({ type: 'mode', mode: 'research' })}
        >
          {t('Открыть исследование', 'Open research')} <Icon>→</Icon>
        </button>
        {complete && (
          <button className="link" onClick={() => send({ type: 'select', step: 'compare' })}>
            {t('Как получен ответ', 'How we calculated it')}
          </button>
        )}
        {current(p, 'quality') && (
          <button className="link" onClick={() => send({ type: 'select', step: 'quality' })}>
            {t('К проверке качества', 'View quality check')}
          </button>
        )}
      </div>
    </article>
  )
}

function Methods() {
  const { p, t, send } = useStudy()
  return (
    <div className="methods" role="group" aria-label={t('Правило для channel', 'Channel method')}>
      {(['trim', 'raw'] as const).map((method) => (
        <button
          key={method}
          aria-pressed={p.method === method}
          onClick={() => send({ type: 'method', method, time: now() })}
        >
          {trimLabel(method, t)}
        </button>
      ))}
    </div>
  )
}

function Stage() {
  const { p, t, send, show, state } = useStudy()
  const step = p.selected
  const index = p.plan.indexOf(step)
  const next = p.plan[index + 1]
  const progress = status(p, step)
  const done = progress === 'done'
  const need = required(p, step)
  const runId = p.latest[step]
  return (
    <article className="paper stage">
      <div className="stage-head">
        <div>
          <div className="progress">
            <span className="minor">
              {t('Этап', 'Step')} {index + 1} / {p.plan.length}
            </span>
            <span className={`status ${progress}`}>{statusLabel(progress, t)}</span>
          </div>
          <h2>{step === 'extra' ? extraName(t) : stageName(step, t)}</h2>
        </div>
        {runId && (
          <button className="outline" onClick={() => show({ kind: 'protocol', id: runId })}>
            <Icon>▤</Icon>
            {t('Протокол этапа', 'Step report')}
          </button>
        )}
      </div>
      <div className="task">
        <p>{goal(step, t)}</p>
        <p className="caption">
          <b>{t('Метод', 'Method')}</b> · {rule(step, p.method, t)}
        </p>
      </div>
      {step === 'prepare' && <Methods />}
      {progress === 'stale' && (
        <p className="notice">
          {t(
            'Метод изменился. Предыдущий протокол доступен в истории. Обнови расчёт для нового метода.',
            'Method changed. Previous reports are available in History. Run this step again to update the result.',
          )}
        </p>
      )}
      {done && <Result step={step} />}
      {state.hints && (done || !need) && (
        <div className="advice">
          <span className="pin" />
          <div>
            <b>{t('Рекомендация · Демо', 'Recommendation · Demo')}</b>
            <p>{advice(step, t)}</p>
          </div>
        </div>
      )}
      {need && (
        <p className="notice">
          {t(
            `Сначала выполни этап «${stageName(need, t)}».`,
            `First complete the ${stageName(need, t)} step.`,
          )}
        </p>
      )}
      <div className="actions">
        {need ? (
          <button className="primary" onClick={() => send({ type: 'select', step: need })}>
            {t('Перейти', 'Go to')} · {stageName(need, t)}
            <Icon>→</Icon>
          </button>
        ) : !done ? (
          <button className="primary" onClick={() => send({ type: 'run', time: now() })}>
            {t('Запустить этап', 'Run step')}
            <Icon>→</Icon>
          </button>
        ) : next ? (
          <button className="primary" onClick={() => send({ type: 'select', step: next })}>
            {t('Далее', 'Next')} · {stageName(next, t)}
            <Icon>→</Icon>
          </button>
        ) : (
          <button className="primary" onClick={() => send({ type: 'mode', mode: 'quick' })}>
            {t('Открыть быстрый ответ', 'View quick answer')}
            <Icon>→</Icon>
          </button>
        )}
        {step === 'compare' && !p.plan.includes('extra') && (
          <button className="link" onClick={() => show({ kind: 'plan' })}>
            <Icon>＋</Icon>
            {extraName(t)}
          </button>
        )}
        {step === 'compare' && next === 'extra' && done && (
          <button className="link" onClick={() => send({ type: 'select', step: 'conclusion' })}>
            {t('Перейти к выводам', 'Go to findings')}
          </button>
        )}
        {step === 'conclusion' && done && (
          <button className="link" onClick={() => send({ type: 'select', step: 'quality' })}>
            {t('К проверке качества', 'View quality check')}
          </button>
        )}
      </div>
      <SourceLine />
    </article>
  )
}

export function Study() {
  const { state, p, t, show } = useStudy()
  return (
    <section className="study">
      <header className="study-head">
        <div className="study-meta">
          <span className="minor">{t('Купоны · Демо', 'Coupons · Demo')}</span>
          <button className="link" onClick={() => show({ kind: 'history' })}>
            <Icon>◷</Icon>
            {t('История', 'History')} · {p.runs.length}
          </button>
        </div>
        <h1>{p.request}</h1>
        <Modes />
      </header>
      <ErrorMessage />
      {state.mode === 'quick' ? <Quick /> : <Stage />}
    </section>
  )
}
