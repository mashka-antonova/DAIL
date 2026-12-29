import { useState } from 'react'
import { Icon, useDail } from '../../ui.tsx'
import { when } from '../../projects/api.ts'
import { Ask } from '../Ask.tsx'
import { StudyResult, Protocol } from './StudyResults.tsx'
import {
  columnOf,
  methodOf,
  nameOf,
  stateOf,
  type Task,
  type Run,
  type Workspace,
  type Step,
  type Mode,
} from './model.ts'

function Steps({ task, selected, pick }: { task: Task; selected?: Step; pick: (step: Step) => void }) {
  const { t } = useDail()
  return (
    <ol className="is-steps">
      {task.steps.map((step, i) => (
        <li key={step.id}>
          <button
            type="button"
            aria-current={selected?.id === step.id ? 'step' : undefined}
            onClick={() => pick(step)}
          >
            <span className="is-index">{step.status === 'done' ? '✓' : i + 1}</span>
            <span>
              <b>{step.deduplicate ? t('Без повторов', 'Without repeats') : nameOf(step.kind, t)}</b>
              {step.columnId && <small>{columnOf(task.columns, step.columnId)}</small>}
              <small>{stateOf(step.status, t)}</small>
            </span>
          </button>
        </li>
      ))}
    </ol>
  )
}

function LocalResult({ task, table, path, run, how }: Workspace & { run: Run; how?: () => void }) {
  const { t, state } = useDail()
  const [show, toggle] = useState(false)
  return (
    <>
      <div className="inline">
        <p className="minor">
          {run.params.deduplicate
            ? t('Дополнительный расчёт', 'Alternative calculation')
            : t('Локальный расчёт', 'Local calculation')}{' '}
          · V{task.versionId}
          {how && run.kind === 'preview' && ' · ' + columnOf(task.columns, run.params.columnId)}
        </p>
        <span className="caption">{when(run.time, state.lang)}</span>
      </div>
      <StudyResult task={task} path={path} run={run} table={table} />
      <div className="actions">
        {how && (
          <button className="link" onClick={how}>
            {t('Как получен ответ', 'How we calculated it')} <Icon>→</Icon>
          </button>
        )}
        <button className="link" onClick={() => toggle(true)}>
          <Icon>▤</Icon>
          {t('Протокол этапа', 'Step report')}
        </button>
        {task.active && (
          <Ask
            section="study"
            taskId={task.id}
            detail={nameOf(run.kind, t)}
            columnId={run.params.columnId}
            auditId={run.kind === 'audit' ? run.result.auditId : undefined}
            question={task.question || t('Объясни результат', 'Explain the result')}
            purpose="explain"
            label={t('Объяснить результат', 'Explain the result')}
          />
        )}
      </div>
      {show && <Protocol task={task} path={path} run={run} close={() => toggle(false)} />}
    </>
  )
}

interface Navigation {
  switchView: (mode: Mode, step?: Step) => void
  busy: boolean
}

export function Quick({
  answer,
  switchView,
  busy,
  ...workspace
}: Workspace & Navigation & { answer: () => void }) {
  const { t } = useDail()
  const { task } = workspace
  const completed = task.steps.filter((step) => (step.status === 'done' || !task.active) && step.run)
  const results = completed.some((step) => step.kind !== 'schema')
    ? completed.filter((step) => step.kind !== 'schema')
    : completed
  const pending = task.steps.some((step) => step.status !== 'done')
  return (
    <div className="is-stack is-quick">
      {pending && task.active && task.status !== 'running' && (
        <section className="paper">
          <h2>
            {task.status === 'stale'
              ? t('Часть результатов устарела', 'Some results are out of date')
              : completed.length
                ? t('Часть результатов готова', 'Some results are ready')
                : t('Для ответа нужно выполнить расчёт', 'A calculation is needed')}
          </h2>
          <p>
            {t(
              'Запустятся только недостающие шаги плана. Если нужен аудит, DAIL проверит таблицу на этом компьютере.',
              'Only the remaining steps will run. If needed, DAIL will audit your table locally.',
            )}
          </p>
          <div className="actions">
            <button className="primary" onClick={answer} disabled={busy}>
              {task.status === 'stale'
                ? t('Обновить расчёт', 'Update calculation')
                : completed.length
                  ? t('Завершить расчёт', 'Finish calculation')
                  : t('Получить ответ', 'Get answer')}{' '}
              <Icon>→</Icon>
            </button>
          </div>
        </section>
      )}
      {results.map((step) => (
        <section key={step.run!.id} className="paper">
          <LocalResult {...workspace} run={step.run!} how={() => switchView('research', step)} />
        </section>
      ))}
      <div className="actions">
        <button
          className={pending ? 'outline' : 'primary'}
          disabled={busy}
          onClick={() => switchView('research', results[0])}
        >
          {t('Открыть этапы', 'View steps')} <Icon>→</Icon>
        </button>
      </div>
    </div>
  )
}

export function Research({
  selected,
  pick,
  edit,
  run,
  switchView,
  busy,
  ...workspace
}: Workspace &
  Navigation & {
    selected: Step
    pick: (step: Step) => void
    edit: () => void
    run: (step: Step) => void
  }) {
  const { t } = useDail()
  const { task } = workspace
  const index = task.steps.indexOf(selected)
  const next = task.steps[index + 1] ?? task.steps.find((step) => step.status !== 'done')
  const needs = task.steps.find((s) => selected.dependsOn.includes(s.id) && s.status !== 'done')
  const available = !busy && task.status !== 'running'
  const complete = (selected.status === 'done' || !task.active) && selected.run
  const heading = selected.deduplicate
    ? t('Сравнение без повторов', 'Comparison without repeats')
    : nameOf(selected.kind, t)
  return (
    <div className="is-research">
      <nav aria-label={t('План проверки', 'Check plan')} className="is-plan">
        <div className="inline">
          <h2>{t('План', 'Plan')}</h2>
          <span className="caption">
            {t('Редакция', 'Revision')} {task.revision}
          </span>
        </div>
        <Steps task={task} selected={selected} pick={pick} />
        {task.active && (
          <div className="is-stack">
            <button className="outline" disabled={!available} onClick={edit}>
              {t('Изменить план', 'Edit plan')}
            </button>
            <Ask
              section="study"
              taskId={task.id}
              columnId={selected.columnId}
              question={task.question}
              purpose="plan"
              label={t('Предложить план с ИИ', 'Suggest a plan with AI')}
            />
          </div>
        )}
      </nav>
      <article className="paper is-stage" key={selected.id} aria-label={heading}>
        <div className="is-stack">
          <div className="progress">
            <span className="minor">
              {t('Этап', 'Step')} {index + 1} / {task.steps.length}
            </span>
            <span className={'status ' + selected.status}>{stateOf(selected.status, t)}</span>
          </div>
          <h2>
            {heading}
            {selected.columnId && <span> · {columnOf(task.columns, selected.columnId)}</span>}
          </h2>
          {!complete && <p>{methodOf(selected, t)}</p>}
        </div>
        {task.active && selected.status === 'stale' && (
          <p className="is-caution">
            {t(
              'Настройки изменились. Прежний протокол доступен в истории.',
              'Settings have changed. The previous report remains available in history.',
            )}
          </p>
        )}
        {complete && <LocalResult {...workspace} key={complete.id} run={complete} />}
        {task.active && (
          <div className="actions">
            {needs ? (
              <button className="primary" onClick={() => pick(needs)}>
                {t('Сначала', 'First')} · {nameOf(needs.kind, t)} <Icon>→</Icon>
              </button>
            ) : !complete ? (
              <button className="primary" disabled={!available} onClick={() => run(selected)}>
                {selected.status === 'running'
                  ? t('Выполняется…', 'Running…')
                  : t('Запустить этап', 'Run step')}{' '}
                <Icon>→</Icon>
              </button>
            ) : next ? (
              <button className="primary" onClick={() => pick(next)}>
                {t('Далее', 'Next')} · {nameOf(next.kind, t)} <Icon>→</Icon>
              </button>
            ) : (
              <button className="primary" disabled={busy} onClick={() => switchView('quick')}>
                {t('Открыть сводку', 'View summary')} <Icon>→</Icon>
              </button>
            )}
            {!complete && (
              <Ask
                section="study"
                detail={heading}
                taskId={task.id}
                columnId={selected.columnId}
                question={t('Как выполнить этот этап?', 'How do I complete this step?') + ' ' + heading}
                purpose="explain"
                label={t('Спросить DAIL', 'Ask DAIL')}
              />
            )}
          </div>
        )}
      </article>
    </div>
  )
}
