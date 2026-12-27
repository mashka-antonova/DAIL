import { useState } from 'react'
import type { T } from '../core/demo.ts'
import { Icon, useDail } from '../ui.tsx'
import {
  action,
  columnOf,
  methodOf,
  nameOf,
  stateOf,
  type Action,
  type Draft,
  type Kind,
  type Step,
  type Task,
} from './studies.ts'

type Save = (plan: Draft[], question: string) => void

export function ColumnChoice({
  columns,
  value,
  select,
  optional = false,
}: {
  columns: string[]
  value: string | null
  select: (next: string) => void
  optional?: boolean
}) {
  const { t } = useDail()
  return (
    <label>
      {optional
        ? t('Столбец для сравнения · по желанию', 'Column to compare · optional')
        : t('Столбец', 'Column')}
      <select value={value ?? ''} required={!optional} onChange={(e) => select(e.target.value)}>
        <option value="" disabled={!optional}>
          {optional
            ? t('Определить по вопросу', 'Use the question')
            : t('Выбери столбец', 'Select a column')}
        </option>
        {columns.map((name, i) => (
          <option key={i} value={'c' + i}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}

export function Question({
  value,
  update,
  required = false,
}: {
  value: string
  update: (s: string) => void
  required?: boolean
}) {
  const { t } = useDail()
  return (
    <label>
      {t('Вопрос или цель', 'Question or goal')}
      <textarea
        maxLength={4000}
        rows={2}
        value={value}
        required={required}
        onChange={(e) => update(e.target.value)}
        placeholder={t(
          'Например, в каких столбцах есть пропуски?',
          'For example, which columns have missing values?',
        )}
      />
    </label>
  )
}

function Trim({ checked, change }: { checked: boolean; change: (v: boolean) => void }) {
  const { t } = useDail()
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />
      {t(
        'Убрать пробелы по краям только для расчёта',
        'Trim outer whitespace for this calculation only',
      )}
    </label>
  )
}

export function Clarify({ task, save, busy }: { task: Task; save: Save; busy: boolean }) {
  const { t } = useDail()
  const [kind, pick] = useState<Kind>(
    task.clarification === 'unsupported'
      ? 'audit'
      : /пробел|trim|whitespace/i.test(task.question)
        ? 'preview'
        : 'counts',
  )
  const [column, select] = useState('')
  const [trim, change] = useState(false)
  const { clarification } = task
  if (!clarification) return null
  const prompt = {
    metric: t('Как будем сравнивать?', 'How should we compare?'),
    column: t('Какой столбец исследуем?', 'Which column should we examine?'),
    unsupported: t('Выбери доступный расчёт', 'Choose an available calculation'),
  }[clarification]
  return (
    <form
      className="paper is-clarify"
      onSubmit={(e) => {
        e.preventDefault()
        save(
          [
            action('schema'),
            {
              ...action(kind, kind !== 'audit' ? column : null),
              trim: kind === 'preview' || (kind === 'counts' && trim),
            },
          ],
          task.question,
        )
      }}
    >
      <p className="minor">{stateOf('clarification', t)}</p>
      <h2>{prompt}</h2>
      <p>
        {clarification === 'metric'
          ? t(
              'Успех может зависеть от количества, доли или суммы. Здесь можно сравнить группы по числу записей. Это не доказывает, что в группе больше уникальных операций.',
              'Success may depend on counts, rates or amounts. You can compare groups by record count here. This does not establish how many distinct transactions occurred.',
            )
          : clarification === 'unsupported'
            ? t(
                'Для этого вопроса нет однозначного локального расчёта. Можно отдельно изучить качество данных или частоты. Исходный вопрос сохранится.',
                'No clear local calculation matches this question. You can explore data quality or category frequencies instead. Your question will be saved.',
              )
            : t(
                'Выбери один столбец для расчёта. Исходная таблица сохранится без изменений.',
                'Choose a column to calculate. Your source table will stay intact.',
              )}
      </p>
      <div className="is-fields">
        <label>
          {t('Что посчитать', 'What to calculate')}
          <select value={kind} onChange={(e) => pick(e.target.value as Kind)}>
            <option value="counts">{t('Число записей по группам', 'Record count by group')}</option>
            <option value="audit">{t('Показатели качества данных', 'Data quality metrics')}</option>
            <option value="preview">
              {t('Изменения без крайних пробелов', 'Changes after trimming')}
            </option>
          </select>
        </label>
        {kind !== 'audit' && <ColumnChoice columns={task.columns} value={column} select={select} />}
      </div>
      {kind === 'counts' && <Trim checked={trim} change={change} />}
      <div className="actions">
        <button type="submit" className="primary" disabled={busy || (kind !== 'audit' && !column)}>
          {task.mode === 'quick'
            ? t('Получить ответ', 'Get answer')
            : t('Составить план', 'Build a plan')}
          <Icon>→</Icon>
        </button>
      </div>
    </form>
  )
}

function sameMethod(a: Action, b: Action) {
  return a.kind === b.kind && a.columnId === b.columnId && a.trim === b.trim
}

// The server checks these constraints again before accepting a new revision.
function check(plan: Draft[]) {
  for (const [i, step] of plan.entries()) {
    if ((step.kind === 'schema') !== (i === 0)) return 'schema'
    const earlier = plan.slice(0, i).filter((other) => sameMethod(step, other))
    if (earlier.some((other) => step.deduplicate === other.deduplicate)) return 'duplicate'
    if (step.deduplicate && !earlier.length) return 'baseline'
  }
}

function message(code: NonNullable<ReturnType<typeof check>>, t: T) {
  return {
    schema: t('Сначала нужна структура таблицы.', 'Table structure must come first.'),
    duplicate: t('Этап с этими параметрами уже есть.', 'A step with these settings already exists.'),
    baseline: t(
      'Для проверки без повторов сначала нужен расчёт по тому же столбцу и методу со всеми записями.',
      'The repeat check needs a prior calculation with the same column and method using all records.',
    ),
  }[code]
}

function toDraft({ id, kind, columnId, trim, deduplicate }: Step): Draft {
  return { id, kind, columnId, trim, deduplicate }
}

export function Editor({
  task,
  save,
  cancel,
  busy,
}: {
  task: Task
  save: Save
  cancel: () => void
  busy: boolean
}) {
  const { t } = useDail()
  const [question, update] = useState(task.question)
  const [plan, edit] = useState<Draft[]>(() =>
    task.steps.length ? task.steps.map(toDraft) : [action('schema')],
  )
  const [kind, pick] = useState<Kind>('counts')
  const [column, select] = useState('')
  const [trim, change] = useState(false)
  const [note, warn] = useState<ReturnType<typeof check>>()
  const [revision] = useState(task.revision)
  const conflict = revision !== task.revision
  const add = (step: Action) => replace([...plan, step])
  function replace(next: Draft[]) {
    const reason = check(next)
    warn(reason)
    if (!reason) edit(next)
  }
  function move(i: number, by: number) {
    const next = plan.slice()
    next.splice(i + by, 0, ...next.splice(i, 1))
    replace(next)
  }
  // An optional repeat check always follows the same column and trim rule as its baseline.
  function revise(i: number, patch: Partial<Action>) {
    const current = plan[i]!
    replace(
      plan.map((item, index) =>
        i === index || (item.deduplicate && sameMethod(current, item)) ? { ...item, ...patch } : item,
      ),
    )
  }
  return (
    <section className="paper is-editor">
      <div className="inline">
        <h2>{t('Изменить план', 'Edit plan')}</h2>
        <span className="caption">
          {t('Редакция', 'Revision')} {revision}
        </span>
      </div>
      <Question value={question} update={update} />
      <p className="caption">
        {t(
          'Структура таблицы нужна остальным этапам. Проверка без повторов зависит от основного сравнения. Старые протоколы сохранятся в истории.',
          'All steps need the table structure. Checking without repeats requires the baseline comparison. Existing reports stay in history.',
        )}
      </p>
      <ol className="is-draft">
        {plan.map((step, i) => {
          const label = step.deduplicate ? t('Без повторов', 'Without repeats') : nameOf(step.kind, t)
          const editColumn = step.columnId && !step.deduplicate
          const alternate =
            step.kind === 'counts' &&
            !step.deduplicate &&
            !plan.some((other) => sameMethod(step, other) && other.deduplicate)
          return (
            <li key={step.id ?? i}>
              <div className="inline">
                <h3>
                  {i + 1}. {label}
                </h3>
                {!!i && (
                  <div className="is-controls">
                    <button
                      aria-label={t('Выше', 'Move up') + ' · ' + (i + 1)}
                      disabled={busy || i < 2}
                      onClick={() => move(i, -1)}
                    >
                      ↑
                    </button>
                    <button
                      aria-label={t('Ниже', 'Move down') + ' · ' + (i + 1)}
                      disabled={busy || i === plan.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      ↓
                    </button>
                    <button
                      aria-label={t('Убрать этап', 'Remove step') + ' · ' + (i + 1)}
                      disabled={busy}
                      onClick={() => replace(plan.filter((_, n) => n !== i))}
                    >
                      {t('Убрать', 'Remove')}
                    </button>
                  </div>
                )}
              </div>
              {editColumn ? (
                <div className="is-fields">
                  <ColumnChoice
                    columns={task.columns}
                    value={step.columnId}
                    select={(columnId) => revise(i, { columnId })}
                  />
                  {step.kind === 'counts' && (
                    <Trim checked={step.trim} change={(v) => revise(i, { trim: v })} />
                  )}
                </div>
              ) : (
                <p className="caption">
                  {step.columnId && columnOf(task.columns, step.columnId) + ' · '}
                  {methodOf(step, t)}
                </p>
              )}
              {alternate && (
                <button
                  className="link"
                  disabled={busy || plan.length >= 20}
                  onClick={() =>
                    add({ ...action('counts', step.columnId), trim: step.trim, deduplicate: true })
                  }
                >
                  <Icon>＋</Icon>
                  {t('Сравнить без повторов', 'Compare without repeats')}
                </button>
              )}
            </li>
          )
        })}
      </ol>
      <form
        className="is-stack"
        onSubmit={(e) => {
          e.preventDefault()
          const next = action(kind, kind === 'audit' ? null : column)
          if (kind === 'counts') next.trim = trim
          add(next)
        }}
      >
        <div className="is-fields">
          <label>
            {t('Новый этап', 'New step')}
            <select value={kind} onChange={(e) => pick(e.target.value as Kind)}>
              {(['counts', 'audit', 'preview'] as const).map((value) => (
                <option key={value} value={value}>
                  {nameOf(value, t)}
                </option>
              ))}
            </select>
          </label>
          {kind !== 'audit' && <ColumnChoice columns={task.columns} value={column} select={select} />}
        </div>
        {kind === 'counts' && <Trim checked={trim} change={change} />}
        <div className="actions">
          <button
            type="submit"
            className="outline"
            disabled={busy || plan.length >= 20 || (kind !== 'audit' && !column)}
          >
            <Icon>＋</Icon>
            {t('Добавить этап', 'Add step')}
          </button>
          {plan.length >= 20 && (
            <span className="caption">
              {t('В плане может быть до 20 этапов.', 'A plan supports up to 20 steps.')}
            </span>
          )}
        </div>
      </form>
      {note && (
        <p role="alert" className="notice">
          {message(note, t)}
        </p>
      )}
      {conflict && (
        <p className="notice" role="alert">
          {t(
            'Уже сохранена другая редакция. Проверь свои правки и закрой этот черновик, чтобы открыть новый план.',
            'A newer revision has been saved. Review your edits, then cancel this draft to see the current plan.',
          )}
        </p>
      )}
      <div className="actions">
        <button
          className="primary"
          disabled={busy || conflict || task.status === 'running'}
          onClick={() => save(plan, question)}
        >
          {t('Сохранить план', 'Save plan')}
        </button>
        <button className="link" disabled={busy} onClick={cancel}>
          {t('Отмена', 'Cancel')}
        </button>
      </div>
    </section>
  )
}
