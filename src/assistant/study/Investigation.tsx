import { useState } from 'react'
import { Icon, useDail } from '../../ui.tsx'
import { Loading, Notice } from '../../projects/shared.tsx'
import { Ask, Insights } from '../Ask.tsx'
import { openAnalysis, preferAssistant } from '../../analysis/open.ts'
import { Clarify, Editor } from './StudyPlan.tsx'
import { History } from './StudyResults.tsx'
import { nameOf, type Draft, type Mode, type Source, type Task, type Step } from './model.ts'
import { useTask } from './useTask.ts'
import { Quick, Research } from './Views.tsx'

function Modes({
  mode,
  change,
  disabled,
}: {
  mode: Mode
  change: (next: Mode) => void
  disabled: boolean
}) {
  const { t } = useDail()
  return (
    <div className="modes" role="group" aria-label={t('Просмотр проверки', 'Check view')}>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={mode === 'research'}
        onClick={() => change('research')}
      >
        <Icon>☷</Icon>
        {t('Этапы', 'Steps')}
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={mode === 'quick'}
        onClick={() => change('quick')}
      >
        <Icon>ϟ</Icon>
        {t('Сводка', 'Summary')}
      </button>
    </div>
  )
}

function Progress({ task, stop, busy }: { task: Task; stop: () => void; busy: boolean }) {
  const { t } = useDail()
  const current = task.steps.find((s) => s.status === 'running')
  return (
    <div className="is-progress">
      <div role="status" className="is-stack">
        <b>
          {t('Выполняются локальные расчёты', 'Running local calculations')}
          {current && ' · ' + nameOf(current.kind, t)}
        </b>
        <progress
          value={task.progress}
          max={100}
          aria-label={t('Ход расчёта', 'Calculation progress')}
        />
        {task.mode === 'quick' && (
          <div className="actions">
            {task.steps.map((step, i) => (
              <span className="caption" key={step.id}>
                {step.status === 'done' ? '✓' : step.status === 'running' ? '●' : '○'} {i + 1}.{' '}
                {nameOf(step.kind, t)}
              </span>
            ))}
          </div>
        )}
      </div>
      <button className="outline" type="button" onClick={stop} disabled={busy}>
        {t('Остановить', 'Stop')}
      </button>
    </div>
  )
}

export function Investigation(source: Source) {
  const { data, path } = source
  const { t } = useDail()
  const { task, error, refresh, submit, busy } = useTask(path)
  const [editing, edit] = useState(false)
  const [chosen, select] = useState<string>()
  const [archived, view] = useState<Mode>()
  const failure = error && <Notice error={error} retry={refresh} />
  if (!task) return failure || <Loading />
  const mode = task.active ? task.mode : (archived ?? task.mode)
  const selected =
    task.steps.find((s) => s.id === chosen) ??
    task.steps.find((s) => task.active && s.status !== 'done') ??
    task.steps.find((s) => s.run && s.run.id === task.history[0]?.id) ??
    task.steps[0]
  const workspace = { ...source, task }
  const job = { revision: task.revision, epoch: task.epoch }
  const { active, clarification } = task
  function switchView(next: Mode, step?: Step) {
    if (step) select(step.id)
    if (next !== mode) {
      if (active) void submit('/mode', { mode: next })
      else view(next)
    }
  }
  async function save(plan: Draft[], question: string) {
    if (await submit('/plan', { plan, question, ...job }, !!clarification)) {
      edit(false)
      select(undefined)
    }
  }
  function pick(step: Step) {
    select(step.id)
    if (window.innerWidth < 950)
      requestAnimationFrame(() =>
        document.querySelector('.is-stage')?.scrollIntoView({ block: 'start' }),
      )
  }
  return (
    <>
      <header className="is-heading">
        <h2>{task.question || t('Проверка таблицы', 'Table check')}</h2>
        <Modes mode={mode} change={switchView} disabled={busy} />
      </header>
      {failure}
      {!task.active && (
        <p className="notice">
          {t(
            'Открыта история другой версии. Чтобы продолжить расчёты, вернись к этой версии в истории таблицы.',
            'Viewing another version’s history. To resume calculations, select this version in table history.',
          )}
        </p>
      )}
      {task.status === 'running' && (
        <Progress task={task} busy={busy} stop={() => void submit('/stop', {})} />
      )}
      {task.status === 'cancelled' && (
        <p className="notice" role="status">
          {t(
            'Расчёт остановлен. Уже готовые результаты сохранены.',
            'Calculation stopped. Completed results were saved.',
          )}
        </p>
      )}
      {task.status === 'error' && <Notice error={{ code: task.error ?? 'calculation' }} />}
      {editing && task.active && (
        <div hidden={mode !== 'research'}>
          <Editor task={task} save={save} busy={busy} cancel={() => edit(false)} />
        </div>
      )}
      {editing && task.active && mode === 'quick' && (
        <p className="notice">
          {t(
            'Здесь показаны результаты сохранённого плана. Черновик правок остался в «Этапах».',
            'This view uses your saved plan. Return to Steps to continue editing the draft.',
          )}
        </p>
      )}
      {task.active && task.clarification ? (
        <div className="is-stack">
          <div className="actions">
            <button
              type="button"
              className="primary"
              onClick={() => {
                preferAssistant(false)
                openAnalysis(source.table, task.question, 'manual')
              }}
            >
              {t('Перейти к ручному расчёту', 'Open manual calculation')} →
            </button>
          </div>
          <Clarify task={task} save={save} busy={busy} />
          <div className="actions">
            <Ask
              section="study"
              taskId={task.id}
              question={task.question}
              purpose="plan"
              label={t('Предложить план с ИИ', 'Suggest a plan with AI')}
            />
          </div>
        </div>
      ) : mode === 'quick' ? (
        <Quick
          {...workspace}
          switchView={switchView}
          busy={busy}
          answer={() => void submit('/answer', job)}
        />
      ) : editing && task.active ? null : selected ? (
        <Research
          {...workspace}
          selected={selected}
          pick={pick}
          switchView={switchView}
          busy={busy}
          edit={() => edit(true)}
          run={(step) => {
            select(step.id)
            void submit('/steps/' + step.id + '/runs', job)
          }}
        />
      ) : (
        <p className="caption">{t('Сохранённых шагов нет.', 'No steps saved.')}</p>
      )}
      {(!editing || mode === 'quick') && task.active && task.status !== 'stale' && (
        <Insights key={task.history[0]?.id} data={data} taskId={task.id} revision={task.revision} />
      )}
      <History task={task} path={path} />
    </>
  )
}
