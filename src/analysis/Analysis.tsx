import { useState, useRef, useEffect } from 'react'
import { useDail } from '../ui.tsx'
import { get, post, problem, when, type Dataset, type Overview, type Issue } from '../projects/api.ts'
import { navigate, useResource } from '../projects/library.ts'
import { Back, Loading, Notice } from '../projects/shared.tsx'
import { baseFor } from '../assistant/Ask.tsx'
import { useEntries, Dictionary } from '../assistant/Context.tsx'
import { Builder, describe, starters } from './fields.tsx'
import { Answer } from './Answer.tsx'
import { Advisor } from './Advisor.tsx'
import { blankSpec, type Draft, type Spec } from './types.ts'
import { requestId, takeText } from './open.ts'
import './analysis.css'

type Item = { id: string; question: string; time: string; ready: number }
type Props = { data: Dataset; project: Overview; questionId?: string }

export function Tabs({ table, active }: { table: string; active: 'table' | 'analysis' }) {
  const { t } = useDail()
  const areas = [
    ['table', t('Таблица', 'Table')],
    ['quality', t('Качество данных', 'Data quality')],
    ['prepare', t('Подготовка', 'Preparation')],
    ['analysis', t('Анализ', 'Analysis')],
    ['study', t('Исследования', 'Investigations')],
  ]
  return (
    <nav className="qa-tabs" aria-label={t('Работа с таблицей', 'Table workspace')}>
      {areas.map(([id, label]) => (
        <button
          type="button"
          key={id}
          aria-current={active === id ? 'page' : undefined}
          onClick={() => navigate(table + (id === 'table' ? '' : '/' + id))}
        >
          {id === 'analysis' && (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M2 14V8m6 6V2m6 12V5"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </svg>
          )}
          {label}
        </button>
      ))}
    </nav>
  )
}

export function Analysis({ data, project, questionId }: Props) {
  const { t, state, library } = useDail()
  const table = 'project/' + project.id + '/' + data.id
  const path = baseFor(project.id, data) + '/questions'
  const history = useResource<Item[]>(path, (s) => get(path, s), true)
  const fields = useEntries(data)
  const version = library.path.split('/')[5]
  const mismatch = !!version && version !== String(data.versionId)
  const questionPath = questionId && !mismatch ? path + '/' + questionId : ''
  const saved = useResource<Draft>(questionPath, (s) => get(questionPath, s))
  const [fresh, set] = useState<Draft>()
  const entry = fresh ?? saved.value
  const [text, write] = useState('')
  const [pending, wait] = useState('')
  const [error, warn] = useState<Issue>()
  const [params, change] = useState<Spec>()
  const [dismissed, dismiss] = useState(false)
  const [follow, tie] = useState(true)
  const box = useRef<HTMLTextAreaElement>(null)
  const editor = useRef<HTMLDivElement>(null)
  const busy = !!pending
  const loaded = entry?.result
  const spec =
    params ?? (!dismissed && entry && !loaded && entry.source !== 'ai' ? entry.spec : undefined)
  const previous = history.value?.find((h) => h.id === entry?.previousId)
  const route = table + '/analysis'
  const link = (key: string) => route + '/' + key + '/' + data.versionId
  useEffect(() => {
    const draft = takeText(table)
    if (draft && !questionId) write(draft)
  }, [table, questionId])
  function choose(s: Spec) {
    change(s)
    requestAnimationFrame(() => editor.current?.scrollIntoView({ block: 'nearest' }))
  }
  async function ask(mode: 'auto' | 'manual' | 'ai') {
    if (busy || (!text.trim() && mode !== 'manual')) return
    const id = requestId()
    wait(id)
    warn(undefined)
    try {
      const run = mode === 'manual' && entry && !entry.result
      const title = mode === 'manual' && spec ? describe(data, spec, t) : text.trim()
      const body = {
        requestId: id,
        epoch: data.epoch,
        ...(mode === 'manual' ? { spec } : {}),
        ...(!run ? { mode, question: title, previousId: loaded && follow ? entry.id : null } : {}),
      }
      const answer = await post<Draft>(run ? path + '/' + entry.id + '/run' : path, body)
      if (location.hash !== '#' + library.path) return
      if (run) {
        set(answer)
        change(undefined)
        write('')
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
    write(q)
    box.current?.focus()
  }
  const hints =
    loaded && follow
      ? [
          ...(entry.spec.measure && entry.spec.metric !== 'distinct'
            ? [t('А теперь среднее', 'Now average')]
            : []),
          ...((fields.value?.fields ?? []).some((f) => f.suggestedRole === 'time')
            ? [t('А теперь по месяцам', 'Now by month')]
            : []),
          ...(fields.value?.fields ?? [])
            .filter(
              (f) => !f.sensitive && f.columnId !== entry.spec.group && f.suggestedRole === 'dimension',
            )
            .slice(0, 2)
            .map((f) => t('А теперь по «' + f.name + '»', 'Now by «' + f.name + '»')),
        ]
      : []
  const examples = hints.length ? hints : starters(fields.value?.fields ?? [], t)
  const workspace = (
    <div className="qa-work">
      {entry && (
        <article className="paper qa-card">
          <div className="qa-actions">
            <span className="minor">
              {data.version} · {loaded ? t('Результат', 'Result') : t('Вопрос', 'Question')}
            </span>
            <span className="qa-fill" />
            <span className="caption">{when(entry.time, state.lang)}</span>
          </div>
          {previous && (
            <button
              type="button"
              className="link qa-parent"
              onClick={() => navigate(link(previous.id))}
            >
              ← {previous.question}
            </button>
          )}
          <h2>{entry.question}</h2>
          {!loaded && /^\s*(почему|из-за чего|why\b)/i.test(entry.question) && (
            <p>
              {t(
                'Для начала сравни показатель по периодам или группам. Разница подскажет, где искать причину, но сама по себе её не докажет.',
                'Compare periods or groups first. Differences suggest where to look but do not establish the cause.',
              )}
            </p>
          )}
          {loaded && (
            <>
              <Answer data={data} entry={{ ...entry, result: loaded }} path={path} />
              <div className="qa-actions">
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => choose(entry.spec)}
                >
                  {t('Изменить расчёт', 'Adjust calculation')}
                </button>
                <button type="button" className="link" onClick={() => box.current?.focus()}>
                  {t('Уточнить вопрос', 'Ask a follow-up')} ↓
                </button>
              </div>
            </>
          )}
          {!loaded && entry.source === 'ai' && (
            <p>
              {t(
                'ИИ предложит, что посчитать. Проверь параметры перед запуском. Значения для отбора укажи на компьютере.',
                'AI can suggest a calculation. Review it and enter filter values locally before running.',
              )}
            </p>
          )}
          <Advisor
            key={entry.id + String(!!loaded)}
            data={data}
            entry={entry}
            edit={choose}
            initial={!loaded && entry.source === 'ai'}
          />
        </article>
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
        {loaded && (
          <label className="check">
            <input type="checkbox" checked={follow} onChange={(e) => tie(e.target.checked)} />
            {t(
              'Учитывать прошлый расчёт в уточнениях «А теперь…»',
              'Use this calculation for follow-ups starting with “Now…”',
            )}
          </label>
        )}
        <textarea
          ref={box}
          aria-label={t('Вопрос по таблице', 'Question about the table')}
          maxLength={2000}
          rows={3}
          value={text}
          disabled={busy}
          onChange={(e) => write(e.target.value)}
          placeholder={examples[0] ?? t('Введи вопрос', 'Ask a question')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void ask('auto')
            }
          }}
        />
        <div className="qa-actions">
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => choose(entry?.spec ?? blankSpec)}
          >
            {t('Выбрать параметры', 'Choose settings')}
          </button>
          <span className="qa-fill" />
          <button
            type="button"
            className="ai-ask"
            disabled={busy || !text.trim()}
            onClick={() => void ask('ai')}
          >
            ✧ {t('Спросить ИИ', 'Ask AI')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !text.trim()}
            onClick={() => void ask('auto')}
          >
            {t('Получить ответ', 'Get answer')} →
          </button>
        </div>
        <p className="caption">
          {t(
            'Enter запускает расчёт на компьютере. Для отправки вопроса в ИИ нужно отдельное подтверждение.',
            'Enter runs a local calculation. AI requests need separate confirmation.',
          )}
        </p>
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
            <button
              type="button"
              key={i}
              onClick={() => suggest((text.trim() + ' «' + f + '» ').trimStart())}
            >
              {f}
            </button>
          ))}
        </div>
      </details>
      <Dictionary data={data} />
    </div>
  )
  return (
    <>
      <Back onClick={() => navigate('project/' + project.id)}>
        {t('Обзор проекта', 'Project overview') + ' · ' + project.name}
      </Back>
      <div className="project-head qa-head">
        <div>
          <span className="minor">
            {t('Рабочая версия', 'Working version')} · {data.version} ·{' '}
            {data.rows.toLocaleString(state.lang)} {t('зап.', 'records')}
          </span>
          <h1>{t('Анализ данных', 'Data analysis')}</h1>
        </div>
        {project.datasets.length > 1 ? (
          <label>
            {t('Таблица для анализа', 'Table to analyze')}
            <select
              value={data.id}
              disabled={busy}
              onChange={(e) => navigate('project/' + project.id + '/' + e.target.value + '/analysis')}
            >
              {project.datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.version}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <b>{data.name}</b>
        )}
      </div>
      <Tabs table={table} active="analysis" />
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
        <aside className="qa-history">
          <div className="qa-actions">
            <b>
              {t('История вопросов', 'Questions')} · {data.version}
            </b>
            {entry && (
              <button type="button" className="link" disabled={busy} onClick={() => navigate(route)}>
                ＋ {t('Новый вопрос', 'New question')}
              </button>
            )}
          </div>
          {history.error && <Notice error={history.error} retry={history.refresh} />}
          {history.value?.length === 0 ? (
            <p className="caption">
              {t(
                'Здесь сохранятся вопросы и ответы по этой версии.',
                'Questions and answers for this version will appear here.',
              )}
            </p>
          ) : (
            <div className="qa-list">
              {history.value?.map((h) => (
                <button
                  type="button"
                  key={h.id}
                  aria-current={entry?.id === h.id ? 'page' : undefined}
                  disabled={busy}
                  onClick={() => navigate(link(h.id))}
                >
                  {h.question}
                  <small>
                    {h.ready ? '' : t('Черновик · ', 'Draft · ')}
                    {when(h.time, state.lang)}
                  </small>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
    </>
  )
}
