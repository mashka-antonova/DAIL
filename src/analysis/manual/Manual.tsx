import { useState, useRef, useEffect } from 'react'
import { useDail } from '../../ui.tsx'
import { get, post, problem, type Dataset, type Overview, type Issue } from '../../projects/api.ts'
import { navigate, useResource } from '../../projects/library.ts'
import { Loading, Notice } from '../../projects/shared.tsx'
import { baseFor } from '../../assistant/Ask.tsx'
import { useEntries } from '../../assistant/Context.tsx'
import { blankSpec, type Draft, type Spec } from '../types.ts'
import { requestId, takeText } from '../open.ts'
import { QuestionInput, type QuestionEditor } from '../QuestionInput.tsx'
import { Builder } from './Builder.tsx'
import { describe, isCalculation, questionExamples } from './fields.ts'
import { Question } from './Question.tsx'
import { QuestionHistory, type Item } from './QuestionHistory.tsx'

type Props = { data: Dataset; project: Overview; questionId?: string }

export function Manual({ data, project, questionId }: Props) {
  const { t, library } = useDail()
  const table = 'project/' + project.id + '/' + data.id
  const path = baseFor(project.id, data) + '/questions'
  const history = useResource<Item[]>(path, (s) => get(path, s), true)
  const fields = useEntries(data)
  const version = library.version
  const mismatch = !!version && version !== String(data.versionId)
  const questionPath = questionId && !mismatch ? path + '/' + questionId : ''
  const saved = useResource<Draft>(questionPath, (s) => get(questionPath, s))
  const [fresh, set] = useState<Draft>()
  const entry = fresh ?? saved.value
  const [pending, wait] = useState('')
  const [error, warn] = useState<Issue>()
  const [params, change] = useState<Spec>()
  const [dismissed, dismiss] = useState(false)
  const [follow, tie] = useState(true)
  const box = useRef<QuestionEditor>(null)
  const editor = useRef<HTMLDivElement>(null)
  const busy = !!pending
  const loaded = entry?.result
  const hasCalculation = !!entry && isCalculation(loaded)
  const spec = params ?? (!dismissed && entry && !loaded ? entry.spec : undefined)
  const previous = history.value?.find((h) => h.id === entry?.previousId)
  const route = table + '/analysis'
  const link = (key: string) => route + '/' + key + '/' + data.versionId
  useEffect(() => {
    const draft = takeText(table)
    if (draft && !questionId) {
      box.current?.write(draft)
      void ask('auto', draft)
    }
  }, [table, questionId])
  function choose(s: Spec) {
    change(s)
    requestAnimationFrame(() => editor.current?.scrollIntoView({ block: 'nearest' }))
  }
  async function ask(mode: 'auto' | 'manual', text = '') {
    const question = text.trim()
    if (busy || (!question && mode !== 'manual')) return
    const id = requestId()
    wait(id)
    warn(undefined)
    try {
      const run = mode === 'manual' && entry && !entry.result
      const title = mode === 'manual' && spec ? describe(data, spec, t) : question
      const body = {
        requestId: id,
        epoch: data.epoch,
        ...(mode === 'manual' ? { spec } : {}),
        ...(!run
          ? { mode, question: title, previousId: hasCalculation && follow ? entry.id : null }
          : {}),
      }
      const answer = await post<Draft>(run ? path + '/' + entry.id + '/run' : path, body)
      if (location.hash !== '#' + library.path) return
      if (run) {
        set(answer)
        change(undefined)
        box.current?.write('')
        history.refresh()
        dismiss(false)
        window.dispatchEvent(new Event('dail:log'))
        document.querySelector('.qa-work')?.scrollIntoView({ block: 'start' })
      } else navigate(link(answer.id))
    } catch (e) {
      warn(problem(e))
    } finally {
      wait('')
    }
  }
  const suggest = (q: string) => {
    box.current?.write(q)
    box.current?.focus()
  }
  const examples = questionExamples(
    fields.value?.fields ?? [],
    t,
    hasCalculation && follow ? entry.spec : undefined,
  )
  const workspace = (
    <div className="qa-work">
      {entry && (
        <Question
          entry={entry}
          data={data}
          busy={busy}
          path={path}
          table={table}
          previous={previous}
          link={link}
          choose={choose}
          followUp={() => box.current?.focus()}
        />
      )}
      <div ref={editor}>
        {spec && (
          <Builder
            data={data}
            spec={spec}
            change={change}
            busy={busy}
            reason={loaded ? null : entry?.reason}
            run={() => void ask('manual')}
            cancel={() => {
              change(undefined)
              dismiss(true)
            }}
          />
        )}
      </div>
      {error &&
        (error.code === 'invalid' ? (
          <p className="qa-note" role="alert">
            {t(
              'Проверь поля и условия. Для сравнения чисел введи число, для даты — ДД.ММ.ГГГГ или ГГГГ-ММ-ДД.',
              'Check the fields and filters. Use numbers for comparisons and YYYY-MM-DD or DD.MM.YYYY for dates.',
            )}
          </p>
        ) : (
          <Notice error={error} />
        ))}
      {busy && (
        <div className="qa-actions" role="status">
          {t('Обрабатываю вопрос на компьютере…', 'Processing locally…')}
          <button
            type="button"
            className="outline"
            onClick={() => void post(path + '/' + pending + '/stop', {}).catch((e) => warn(problem(e)))}
          >
            {t('Остановить', 'Stop')}
          </button>
        </div>
      )}
      <section className="paper qa-compose">
        <h2>
          {loaded
            ? t('Что ещё узнать?', 'What else would you like to know?')
            : entry
              ? t('Уточни вопрос', 'Refine your question')
              : t('Что хочешь узнать из данных?', 'What would you like to know?')}
        </h2>
        {hasCalculation && (
          <label className="check">
            <input type="checkbox" checked={follow} onChange={(e) => tie(e.target.checked)} />
            {t(
              'Учитывать прошлый расчёт в уточнениях «А теперь…»',
              'Use this calculation for follow-ups starting with “Now…”',
            )}
          </label>
        )}

        <QuestionInput
          ref={box}
          label={t('Вопрос по таблице', 'Question about the table')}
          rows={3}
          busy={busy}
          submit={(text) => void ask('auto', text)}
          placeholder={examples[0] ?? t('Введи вопрос', 'Ask a question')}
          hint={t(
            'Расчёт на компьютере без отправки в Codex.',
            'Calculate locally without sending to Codex.',
          )}
          action={t('Получить ответ', 'Get answer')}
        />
        <div className="qa-chips">
          {examples.map((q) => (
            <button type="button" key={q} onClick={() => suggest(q)}>
              {q}
            </button>
          ))}
        </div>
      </section>
      <details className="qa-columns">
        <summary>
          {t('Столбцы таблицы', 'Table fields')} · {data.columns.length}
        </summary>
        <div className="qa-chips">
          {data.columns.map((f, i) => (
            <button type="button" key={i} onClick={() => box.current?.insertColumn(f)}>
              {f}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() => choose(entry?.spec ?? blankSpec)}
        >
          {t('Выбрать параметры', 'Choose settings')}
        </button>
      </details>
    </div>
  )
  return (
    <div className="qa-layout">
      {mismatch ? (
        <div>
          <p>
            {t(
              'Сменилась версия таблицы. Для этого ответа верни нужную версию в истории таблицы.',
              'The version changed. Select the original version in table history to see this answer.',
            )}
          </p>
          <button className="outline" onClick={() => navigate(route)}>
            {t('Анализировать текущую версию', 'Analyze current version')}
          </button>
        </div>
      ) : saved.error ? (
        <Notice error={saved.error} retry={saved.refresh} />
      ) : questionId && !entry ? (
        <Loading />
      ) : (
        workspace
      )}
      <QuestionHistory
        history={history}
        data={data}
        entry={entry}
        busy={busy}
        route={route}
        link={link}
      />
    </div>
  )
}
