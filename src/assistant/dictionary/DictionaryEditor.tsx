import { useEffect, useState } from 'react'
import { useDail } from '../../ui.tsx'
import { post, problem, type Dataset, type Issue } from '../../projects/api.ts'
import { Loading, Notice } from '../../projects/shared.tsx'
import { useEntries } from './useEntries.ts'
import type { Card, Field, Entries } from './model.ts'
import { Meaning, Properties } from './FieldDetails.tsx'

type DictProps = { data: Dataset; columnId?: string | null }

export function Dictionary(props: DictProps) {
  const { t } = useDail()
  const [open, toggle] = useState(false)
  const { data, columnId } = props
  const { value, error, refresh, path } = useEntries(data, open)
  return (
    <details className="dict-card" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>{t('Словарь данных', 'Data dictionary')}</summary>
      {open &&
        (error ? (
          <Notice error={error} retry={refresh} />
        ) : value ? (
          <DictionaryEditor
            key={path + '/' + columnId}
            path={path}
            entries={value}
            data={data}
            columnId={columnId}
            refresh={refresh}
          />
        ) : (
          <Loading />
        ))}
    </details>
  )
}

type SingleField = {
  suggestion?: { text: string; semantic: Card['semantic']; ai: boolean }
  onSaved: (field: Field) => void
  onDraft: (description?: string) => void
}

export function DictionaryEditor({
  data,
  entries,
  path,
  columnId,
  refresh,
  single,
}: DictProps & { entries: Entries; path: string; refresh: () => void; single?: SingleField }) {
  const { t } = useDail()
  const [current, select] = useState(columnId)
  const [fields, setFields] = useState(entries.fields)
  const field = fields.find((f) => f.columnId === current) ?? fields[0]!
  const suggestion = single?.suggestion
  // Only an untouched entry can start with a suggestion. Never replace a draft on a rerun.
  const [drafts, draft] = useState<Record<string, Card | undefined>>(() =>
    suggestion && !field.revision
      ? {
          [field.columnId]: {
            ...field.card,
            description: suggestion.text,
            semantic: suggestion.semantic,
            share: false,
          },
        }
      : {},
  )
  const [saved, mark] = useState<string>()
  const [busy, working] = useState(false)
  const [error, fail] = useState<Issue>()
  const id = field.columnId
  const card = drafts[id] ?? field.card
  const onDraft = single?.onDraft
  useEffect(() => onDraft?.(drafts[id]?.description), [drafts, id, onDraft])
  const edit = (values: Partial<Card>) => {
    mark(undefined)
    draft({ ...drafts, [id]: { ...card, ...values } })
  }
  async function save() {
    working(true)
    fail(undefined)
    try {
      const result = await post<{ revision: number }>(path, {
        columnId: id,
        revision: field.revision,
        epoch: entries.epoch,
        card,
      })
      const updated = { ...field, revision: result.revision, card }
      setFields(fields.map((f) => (f.columnId === id ? updated : f)))
      single?.onSaved(updated)
      draft({ ...drafts, [id]: undefined })
      mark(id)
      window.dispatchEvent(new CustomEvent('dail-dictionary-updated', { detail: path }))
    } catch (e) {
      fail(problem(e))
    } finally {
      working(false)
    }
  }

  const details = { field, card, busy, edit }
  const properties = <Properties {...details} entries={entries} data={data} />
  return (
    <div className="dict-stack">
      {!single && (
        <>
          <p className="dict-note">
            {t(
              'Опиши только нужные столбцы. Словарь общий для всех версий этой таблицы, включая переименованные поля.',
              'Describe only the fields you need. This dictionary follows the same columns across versions and renames.',
            )}
          </p>
          <label>
            {t('Столбец словаря', 'Dictionary field')}
            <select value={id} disabled={busy} onChange={(e) => select(e.target.value)}>
              {fields.map((f) => (
                <option key={f.columnId} value={f.columnId}>
                  {f.name}
                  {f.card.label ? ' · ' + f.card.label : ''} · {f.alias}
                  {drafts[f.columnId] ? ' *' : ''}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <Meaning {...details} suggestion={suggestion} />
      {single ? (
        <details className="dp-properties">
          <summary>{t('Название, единица измерения и роль', 'Name, unit and role')}</summary>
          <div className="dict-stack">{properties}</div>
        </details>
      ) : (
        properties
      )}
      <label className="dict-check">
        <input
          type="checkbox"
          checked={card.share && !field.sensitive}
          disabled={busy || field.sensitive}
          onChange={(e) => edit({ share: e.target.checked })}
        />
        {t('Разрешить описание для помощника', 'Allow description for the assistant')}
      </label>
      <p className="dict-note">
        {field.sensitive
          ? t(
              'DAIL распознал чувствительный заголовок. Описание останется здесь.',
              'DAIL recognised a sensitive header. Its description stays local.',
            )
          : t(
              'Можно передать описание, тип, единицу и роль поля. Перед отправкой проверь текст.',
              'You can include the semantic type, description, unit and role in a request with meanings. Review the text before sending.',
            )}
      </p>
      {error?.code === 'dictionary_changed' ? (
        <p className="dict-caution" role="alert">
          {t(
            'Словарь изменён в другой вкладке. Скопируй правки и обнови карточку.',
            'The dictionary changed in another tab. Copy your edits before reloading.',
          )}
          <button type="button" className="link" onClick={refresh}>
            {t('Обновить карточку', 'Reload entry')}
          </button>
        </p>
      ) : (
        error && <Notice error={error} />
      )}
      <div className="dict-line">
        <button
          type="button"
          className="outline"
          disabled={!drafts[id] || busy}
          onClick={() => void save()}
        >
          {busy ? t('Сохраняю…', 'Saving…') : t('Сохранить в словаре', 'Save to dictionary')}
        </button>
        {saved === id && <span role="status">{t('Сохранено на компьютере', 'Saved locally')}</span>}
        {drafts[id] && (
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => draft({ ...drafts, [id]: undefined })}
          >
            {t('Сбросить правки', 'Discard changes')}
          </button>
        )}
      </div>
      {!single && Object.values(drafts).some(Boolean) && (
        <p className="dict-note">
          {t(
            'Несохранённые поля отмечены звёздочкой. Сохрани их перед закрытием.',
            'Unsaved fields have a star. Save them before closing.',
          )}
        </p>
      )}
    </div>
  )
}
