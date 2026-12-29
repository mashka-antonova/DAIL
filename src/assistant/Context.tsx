import { useEffect, useMemo, useRef, useState } from 'react'
import type { Language } from '../core/demo.ts'
import { useDail } from '../ui.tsx'
import { post, problem, type Dataset, type Issue } from '../projects/api.ts'
import { Loading, Notice } from '../projects/shared.tsx'
import { useEntries } from './dictionary/useEntries.ts'
import { Preview, type Review } from './context/Preview.tsx'
import { ColumnPicker } from './context/ColumnPicker.tsx'
import { fieldSelection, groupLabels, initialGroups, toggle, type Group } from './context/selection.ts'

export { useEntries }
export type { Field } from './dictionary/model.ts'

type Scope = {
  taskId: string
  section: string
  columnId?: string | null
  findingId?: string | null
  auditId?: string | null
  beforeId?: number
  afterId?: number
}
type ContextRequest = Scope & {
  question: string
  lang: Language
  groups: Group[]
  columns: string[]
  withMeaning: boolean
}
export type SendBody = {
  context: ContextRequest
  purpose: 'plan' | 'explain' | 'query'
  token: string
}
type Props = Scope & {
  data: Dataset
  question: string
  onQuestion: (value: string) => void
  purpose: SendBody['purpose']
  onCancel: () => void
  onSend: (request: SendBody) => void
  busy: boolean
}

export function ContextForm({
  data,
  question,
  onQuestion,
  purpose,
  taskId,
  section,
  columnId,
  findingId,
  auditId,
  beforeId,
  afterId,
  onCancel,
  onSend,
  busy,
}: Props) {
  const { t, state } = useDail()
  const { base, path, value, error, refresh } = useEntries(data)
  const [meaning, setMeaning] = useState(false)
  const [groups, setGroups] = useState<Group[]>(() =>
    initialGroups(purpose, section === 'study' && auditId ? 'quality' : section),
  )
  const all = useMemo(() => data.columns.map((_, i) => 'c' + i), [data.columns])
  const [columns, select] = useState<string[]>(() =>
    columnId && all.includes(columnId) ? [columnId] : all,
  )
  const [preview, setPreview] = useState<{ key: string; body: Review }>()
  const [pending, check] = useState(false)
  const [failure, setFailure] = useState<Issue>()
  const outcome = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function changed(e: Event) {
      if ((e as CustomEvent).detail === path) {
        setPreview(undefined)
        refresh()
      }
    }
    window.addEventListener('dail-dictionary-updated', changed)
    return () => window.removeEventListener('dail-dictionary-updated', changed)
  }, [path, refresh])
  const selection = useMemo(
    () => fieldSelection(all, columns, value?.fields),
    [all, columns, value?.fields],
  )
  const context: ContextRequest = {
    question,
    lang: state.lang,
    taskId,
    section,
    columnId,
    findingId,
    auditId,
    beforeId,
    afterId,
    groups,
    columns: selection.ordered,
    withMeaning: meaning,
  }
  const request = { context, purpose }
  const key = JSON.stringify([base, request, value?.fields.map((f) => f.revision)])
  const result = preview?.key === key ? preview.body : undefined
  const { allowed } = selection
  async function review() {
    check(true)
    setFailure(undefined)
    setPreview(undefined)
    try {
      const body = await post<Review>(base + '/agent-preview', request)
      setPreview({ key, body })
    } catch (e) {
      setFailure(problem(e))
    } finally {
      check(false)
      requestAnimationFrame(() => outcome.current?.focus())
    }
  }
  const lock = busy || pending
  const send = () => {
    if (!result || lock || result.blocked || !result.token) return
    setPreview(undefined)
    onSend({ ...request, token: result.token })
  }
  return (
    <section className="dict-review dict-stack">
      <h3>{t('Что увидит помощник', 'What the assistant will see')}</h3>
      <p className="dict-note">
        {purpose === 'query'
          ? t('Задача · подобрать расчёт', 'Task · suggest a calculation')
          : purpose === 'plan'
            ? t('Задача · предложить план', 'Task · propose a plan')
            : t('Задача · объяснить результаты', 'Task · explain the results')}{' '}
        · {state.lang.toUpperCase()}
      </p>
      <label>
        {t('Вопрос для отправки', 'Question to send')}
        <textarea
          rows={3}
          value={question}
          maxLength={2000}
          disabled={lock}
          onChange={(e) => onQuestion(e.target.value)}
        />
      </label>
      <p className="dict-caution">
        {t(
          'Вопрос тоже отправляется. Удали имена, значения из таблицы, названия, номера и секреты. Проверка текста может что-то пропустить.',
          'The question is shared too. Remove names, table values, numbers and secrets. Text screening can miss sensitive information.',
        )}
      </p>
      <label>
        {t('Передача сведений о полях', 'Field information')}
        <select
          value={meaning ? 'meaning' : 'minimal'}
          disabled={lock}
          onChange={(e) => setMeaning(e.target.value === 'meaning')}
        >
          <option value="minimal">{t('Только метки и типы', 'Aliases and types only')}</option>
          <option value="meaning">
            {t('С описаниями из словаря', 'Include dictionary descriptions')}
          </option>
        </select>
      </label>
      <p className="dict-note">
        {t(
          'Вместо названий столбцов ИИ получит метки, например column_01.',
          'AI receives aliases such as column_01 instead of column names.',
        )}
        {meaning &&
          ' ' +
            (allowed.size
              ? t('Описаний разрешено в словаре', 'Descriptions allowed in the dictionary') +
                ' · ' +
                allowed.size
              : t(
                  'Разреши передачу описаний в словаре данных, если они нужны.',
                  'Allow descriptions in the data dictionary to include them.',
                ))}
      </p>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : !value ? (
        <Loading />
      ) : (
        <ColumnPicker
          value={value}
          columns={columns}
          selection={selection}
          all={all}
          select={select}
          lock={lock}
          meaning={meaning}
        />
      )}
      {!columns.length && (
        <p role="status">{t('Выбери хотя бы один столбец.', 'Select at least one column.')}</p>
      )}
      <fieldset>
        <legend>{t('Добавить к вопросу', 'Include with the question')}</legend>
        {(Object.keys(groupLabels) as Group[])
          .filter((k) =>
            section === 'analysis'
              ? k === 'size' || (k === 'answer' && purpose === 'explain')
              : k !== 'answer',
          )
          .map((k) => (
            <label key={k} className="dict-check">
              <input
                type="checkbox"
                checked={groups.includes(k)}
                onChange={() => setGroups(toggle(groups, k))}
                disabled={lock}
              />
              {t(groupLabels[k][0], groupLabels[k][1])}
            </label>
          ))}
      </fieldset>
      {groups.includes('statistics') && (
        <p className="dict-note">
          {t(
            'Среднее, медиана, стандартное отклонение, квартили и межквартильный размах. Крайние значения скрыты.',
            'Mean, median, standard deviation, quartiles and interquartile range. Endpoints are withheld.',
          )}
        </p>
      )}
      <p className="dict-note">
        {t(
          'Строки CSV, заголовки, названия категорий, номера записей и комментарии остаются на компьютере. Сводки не гарантируют полной анонимности.',
          'CSV records, headers, category names, row numbers and comments stay on this computer. Summaries cannot guarantee anonymity.',
        )}
      </p>
      <div ref={outcome} tabIndex={-1} className="dict-stack">
        {failure && <Notice error={failure} />}
        {result && (
          <Preview
            data={data}
            result={result}
            lock={lock}
            onQuestion={onQuestion}
            explainAnswer={section === 'analysis' && purpose === 'explain'}
          />
        )}
      </div>
      <div className="dict-line">
        {result && !result.blocked ? (
          <button className="primary" type="button" disabled={lock || !result.token} onClick={send}>
            {t('Отправить в Codex', 'Send to Codex')}
          </button>
        ) : (
          <button
            className="outline"
            type="button"
            disabled={lock || !question.trim() || !columns.length || !value}
            onClick={() => void review()}
          >
            {pending
              ? t('Проверяю на компьютере…', 'Checking locally…')
              : t('Показать запрос', 'Preview request')}
          </button>
        )}
        <button className="link" type="button" disabled={busy} onClick={onCancel}>
          {t('Отменить отправку', 'Cancel sending')}
        </button>
      </div>
    </section>
  )
}
