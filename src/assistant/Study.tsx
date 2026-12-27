import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Icon, useDail } from '../ui.tsx'
import {
  get,
  post,
  problem,
  recordPath,
  when,
  type Dataset,
  type Overview,
  type Issue,
} from '../projects/api.ts'
import { navigate, useResource } from '../projects/library.ts'
import { Back, Loading, Notice } from '../projects/shared.tsx'
import { Ask, Insights } from './Ask.tsx'
import { Clarify, ColumnChoice, Editor, Question } from './StudyPlan.tsx'
import { StudyResult, History, Protocol } from './StudyResults.tsx'
import {
  columnOf,
  methodOf,
  nameOf,
  stateOf,
  type Draft,
  type Mode,
  type Run,
  type Step,
  type Task,
  type TaskSummary,
} from './studies.ts'
import './study.css'
import { openAnalysis, analytical, fromHome } from '../analysis/open.ts'

type Props = { project: Overview; data: Dataset; taskId?: string }
type Source = { data: Dataset; path: string; table: string }
type Workspace = Source & { task: Task }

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
    <div className="modes" role="group" aria-label={t('Режим', 'Mode')}>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={mode === 'research'}
        onClick={() => change('research')}
      >
        <Icon>☷</Icon>
        {t('Исследование', 'Research')}
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={mode === 'quick'}
        onClick={() => change('quick')}
      >
        <Icon>ϟ</Icon>
        {t('Быстрый ответ', 'Quick answer')}
      </button>
    </div>
  )
}

function Tasks({ data, path, table }: Source) {
  const { t, state } = useDail()
  const list = path + '?all_versions=true'
  const items = useResource<TaskSummary[]>(list, (signal) => get(list, signal))
  const [mode, choose] = useState<Mode>('research')
  const [question, write] = useState('')
  const [column, select] = useState('')
  const [pending, mark] = useState(false)
  const [failed, note] = useState<Issue>()
  const quick = mode === 'quick'
  async function create(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    mark(true)
    note(undefined)
    try {
      if (analytical(question, true) && !column) {
        navigate(
          await fromHome(
            {
              datasetId: data.id,
              projectId: table.split('/')[1]!,
              epoch: data.epoch,
              versionId: data.versionId,
            },
            question,
            quick,
          ),
        )
        return
      }
      const task = await post<Task>(path, {
        question,
        mode,
        columnId: column || null,
        epoch: data.epoch,
      })
      const route = table + '/study/' + task.id + '/' + task.versionId
      if (quick && !task.clarification) {
        try {
          await post(path + '/' + task.id + '/answer', { revision: task.revision, epoch: task.epoch })
        } catch (e) {
          // Keep the new task accessible even if its first calculation was declined.
          note(problem(e))
          items.refresh()
          return
        }
      }
      navigate(route)
    } catch (e) {
      note(problem(e))
    } finally {
      mark(false)
    }
  }
  return (
    <>
      <div className="project-head">
        <div>
          <p className="minor">
            {data.name} · {data.version}
          </p>
          <h1>{t('Исследования', 'Investigations')}</h1>
        </div>
      </div>
      <form className="paper is-new" onSubmit={create}>
        <Modes mode={mode} change={choose} disabled={pending} />
        <Question value={question} update={write} required={quick} />
        <div className="is-examples">
          <button
            type="button"
            onClick={() => write(t('Как проверить качество данных?', 'How do I check data quality?'))}
          >
            {t('Проверить качество', 'Check quality')}
          </button>
          <button
            type="button"
            onClick={() =>
              write(t('Какие значения встречаются чаще?', 'Which values are most common?'))
            }
          >
            {t('Сравнить группы', 'Compare groups')}
          </button>
        </div>
        <ColumnChoice columns={data.columns} value={column} select={select} optional />
        <p className="caption">
          {quick
            ? t(
                'DAIL выполнит расчёты на этом компьютере и при необходимости запустит аудит. Таблица останется прежней.',
                'DAIL will calculate locally and run a quality check when needed. Your table will stay intact.',
              )
            : t(
                'DAIL предложит план на этом компьютере. Его можно изменить вручную или запросить вариант у ИИ. Каждый этап запускаешь ты.',
                'DAIL will prepare a local plan. Edit it or ask AI to propose one. You control when each step runs.',
              )}
        </p>
        {failed && <Notice error={failed} />}
        <div className="actions">
          <button type="submit" className="primary" disabled={pending || (quick && !question.trim())}>
            {pending
              ? t('Сохраняю задачу…', 'Saving task…')
              : quick
                ? t('Получить ответ', 'Get answer')
                : t('Составить план', 'Build a plan')}
            <Icon>→</Icon>
          </button>
          <span className="caption">{t('Без отправки в Codex', 'No request to Codex')}</span>
        </div>
      </form>
      <section className="is-stack">
        <h2>{t('Задачи этой таблицы', 'Tasks for this table')}</h2>
        {items.error ? (
          <Notice error={items.error} retry={items.refresh} />
        ) : !items.value ? (
          <Loading />
        ) : !items.value.length ? (
          <p className="caption">
            {t(
              'Здесь будут сохранённые планы и результаты.',
              'Your plans and results will appear here.',
            )}
          </p>
        ) : (
          <div className="is-tasks">
            {items.value.map((item) => (
              <button
                key={item.id}
                onClick={() => navigate(table + '/study/' + item.id + '/' + item.versionId)}
              >
                <span>
                  <b>{item.question || t('Без вопроса', 'Untitled task')}</b>
                  <small>
                    V{item.versionId} · {when(item.updatedAt, state.lang)} ·{' '}
                    {item.mode === 'quick'
                      ? t('Быстрый ответ', 'Quick answer')
                      : t('Исследование', 'Research')}
                    {item.versionId !== data.versionId && ' · ' + t('Только чтение', 'Read-only')}
                  </small>
                </span>
                <Icon>↗</Icon>
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  )
}

// Keep the last snapshot on screen while the server is working. Discard outdated
// reads if an explicit user action or the next investigation supersedes them.
function useTask(path: string) {
  const [task, setTask] = useState<Task>()
  const [error, note] = useState<Issue>()
  const [busy, mark] = useState(false)
  const writing = useRef(false)
  const pending = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    if (writing.current) return
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    try {
      const current = await get<Task>(path, controller.signal)
      if (!controller.signal.aborted) {
        setTask(current)
        note(undefined)
      }
    } catch (e) {
      if (!controller.signal.aborted) note(problem(e))
    }
  }, [path])

  useEffect(() => {
    void refresh()
    window.addEventListener('dail:study', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      pending.current?.abort()
      window.removeEventListener('dail:study', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])
  useEffect(() => {
    if (task?.status !== 'running' || error || busy) return
    const id = window.setTimeout(refresh, 550)
    return () => window.clearTimeout(id)
  }, [refresh, task, error, busy])
  async function submit(action: string, body: object, answer = false) {
    if (writing.current || !task?.active) return
    writing.current = true
    pending.current?.abort()
    mark(true)
    note(undefined)
    try {
      const next = await post<Task>(path + action, body)
      setTask(next)
      if (answer && next.mode === 'quick' && !next.clarification) {
        setTask(await post<Task>(path + '/answer', { revision: next.revision, epoch: next.epoch }))
      }
      return true
    } catch (e) {
      note(problem(e))
      return false
    } finally {
      writing.current = false
      mark(false)
    }
  }
  return { task, error, refresh, submit, busy }
}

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

function Quick({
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
          {t('Открыть исследование', 'Open research')} <Icon>→</Icon>
        </button>
      </div>
    </div>
  )
}

function Research({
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
      <nav aria-label={t('План исследования', 'Research plan')} className="is-plan">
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
                {t('Открыть быстрый ответ', 'View quick answer')} <Icon>→</Icon>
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

function Investigation(source: Source) {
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
        <p className="minor">
          {data.name} · V{task.versionId}
        </p>
        <h1>{task.question || t('Исследование таблицы', 'Table investigation')}</h1>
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
            'Здесь показан сохранённый план. Черновик правок остался в «Исследовании».',
            'This view uses your saved plan. Return to Research to continue editing the draft.',
          )}
        </p>
      )}
      {task.active && task.clarification ? (
        <div className="is-stack">
          <div className="actions">
            <button
              type="button"
              className="primary"
              onClick={() => openAnalysis(source.table, task.question)}
            >
              {t('Задать вопрос в «Анализе»', 'Ask in Analysis')} →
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

export function Study({ data, project, taskId }: Props) {
  const { t, library } = useDail()
  const table = 'project/' + project.id + '/' + data.id
  const version = library.path.split('/')[5]
  const valid =
    (!taskId || /^[a-f0-9]{32}$/.test(taskId)) && (!version || /^[1-9]\d{0,8}$/.test(version))
  const base =
    recordPath(project.id, data.id) + '/versions/' + (version || data.versionId) + '/investigations'
  return (
    <div className="is-work">
      <div className="inline">
        <Back onClick={() => navigate(table)}>
          {t('К таблице', 'Back to table') + ' · ' + data.name}
        </Back>
        {taskId && (
          <button className="link" onClick={() => navigate(table + '/study')}>
            <Icon>◷</Icon>
            {t('Все задачи', 'All tasks')}
          </button>
        )}
      </div>
      {!valid ? (
        <Notice error={{ code: 'not_found' }} />
      ) : taskId ? (
        <Investigation key={base + '/' + taskId} data={data} table={table} path={base + '/' + taskId} />
      ) : (
        <Tasks data={data} table={table} path={base} />
      )}
    </div>
  )
}
