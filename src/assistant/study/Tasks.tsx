import { useEffect, useState } from 'react'
import { Icon, useDail } from '../../ui.tsx'
import { get, post, problem, when, type Issue } from '../../projects/api.ts'
import { navigate, useResource } from '../../projects/library.ts'
import { Loading, Notice, useCurrentScreen } from '../../projects/shared.tsx'
import { takeText } from '../../analysis/open.ts'
import { ColumnChoice, Question } from './StudyPlan.tsx'
import type { Mode, Source, Task, TaskSummary } from './model.ts'

export function Tasks({ data, path, table }: Source) {
  const { t, state } = useDail()
  const list = path + '?all_versions=true'
  const items = useResource<TaskSummary[]>(list, (signal) => get(list, signal))
  const currentScreen = useCurrentScreen()
  const [question, write] = useState('')
  const [column, select] = useState('')
  const [pending, mark] = useState(false)
  const [failed, note] = useState<Issue>()
  useEffect(() => {
    const draft = takeText(table)
    if (draft) write(draft)
  }, [table])
  async function create(mode: Mode) {
    if (pending) return
    mark(true)
    note(undefined)
    try {
      const task = await post<Task>(path, {
        question,
        mode,
        columnId: column || null,
        epoch: data.epoch,
      })
      const route = table + '/study/' + task.id + '/' + task.versionId
      if (!currentScreen()) return
      if (mode === 'quick' && !task.clarification) {
        try {
          await post(path + '/' + task.id + '/answer', { revision: task.revision, epoch: task.epoch })
        } catch (e) {
          // Keep the new task accessible even if its first calculation was declined.
          note(problem(e))
          items.refresh()
          return
        }
      }
      if (currentScreen()) navigate(route)
    } catch (e) {
      note(problem(e))
    } finally {
      mark(false)
    }
  }
  return (
    <>
      <form
        className="paper is-new"
        onSubmit={(e) => {
          e.preventDefault()
          void create('research')
        }}
      >
        <Question value={question} update={write} />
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
          {t(
            'Можно сначала проверить план или сразу выполнить все шаги на компьютере, включая аудит, если он нужен.',
            'Review the plan first or run all steps locally, including a quality check when needed.',
          )}
        </p>
        {failed && <Notice error={failed} />}
        <div className="actions">
          <button type="submit" className="primary" disabled={pending}>
            {pending ? t('Сохраняю задачу…', 'Saving task…') : t('Составить план', 'Build a plan')}
            <Icon>→</Icon>
          </button>
          <button
            type="button"
            className="outline"
            onClick={() => void create('quick')}
            disabled={pending || !question.trim()}
          >
            {t('Рассчитать всё', 'Run all steps')}
          </button>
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
                    {item.mode === 'quick' ? t('Сводка', 'Summary') : t('Этапы', 'Steps')}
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
