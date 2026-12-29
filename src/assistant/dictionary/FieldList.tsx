import { memo, useCallback, useMemo, useState } from 'react'
import { useDail } from '../../ui.tsx'
import type { Grain, GrainField } from '../../analysis/grain.ts'
import { get, problem, type Dataset, type Issue } from '../../projects/api.ts'
import { Notice } from '../../projects/shared.tsx'
import { label } from '../../quality/words.ts'
import type { Entries, Field } from './model.ts'
import { DictionaryEditor } from './DictionaryEditor.tsx'
import { downloadDictionary } from './export.ts'

type ListProps = { data: Dataset; entries: Entries; path: string; grain?: Grain }

export function FieldList({ data, entries, path, grain }: ListProps) {
  const {
    t,
    state: { lang },
  } = useDail()
  const [search, setSearch] = useState('')
  const [updates, setUpdates] = useState<Record<string, Field>>({})
  const query = search.trim().toLowerCase()
  const profiles = useMemo(() => new Map(grain?.fields.map((f) => [f.columnId, f])), [grain?.fields])
  const update = useCallback(
    (changed: Field) => setUpdates((prev) => ({ ...prev, [changed.columnId]: changed })),
    [],
  )
  const matches = useMemo(
    () => new Set(entries.fields.filter((f) => f.name.toLowerCase().includes(query))),
    [entries.fields, query],
  )

  function download() {
    const fields = entries.fields.map((field) => updates[field.columnId] ?? field)
    downloadDictionary({ data, fields, profiles, grain, t, lang })
  }
  return (
    <section className="paper dp-fields">
      <div className="grid-heading">
        <h2>
          {t('Столбцы', 'Columns')} <span>· {matches.size.toLocaleString(lang)}</span>
        </h2>
        <button type="button" className="outline" onClick={download}>
          {t('Скачать словарь CSV', 'Download dictionary CSV')}
        </button>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={t('Поиск по названию столбца', 'Search by column name')}
          placeholder={t('Найти столбец', 'Find a column')}
        />
      </div>
      <p className="caption">
        {t(
          'Описания общие для всех версий. В CSV войдут все столбцы с сохранёнными описаниями или предложениями. Черновики останутся здесь.',
          'Saved descriptions apply to all versions. CSV includes all fields with saved descriptions or suggestions. Draft edits stay here.',
        )}
      </p>
      {!matches.size && (
        <p role="status">{t('Нет столбца с таким названием.', 'No matching column.')}</p>
      )}
      <div className="dp-list" data-profile={!!grain}>
        <div className="dp-line dp-caption" aria-hidden="true">
          <span>{t('Столбец', 'Column')}</span>
          <span>{t('Описание', 'Description')}</span>
          {grain && (
            <>
              <span>{t('Пустых', 'Empty')}</span>
              <span>{t('Разных значений', 'Distinct values')}</span>
            </>
          )}
        </div>
        {entries.fields.map((field) => (
          <div key={field.columnId} hidden={!matches.has(field)}>
            <FieldRow
              data={data}
              entries={entries}
              path={path}
              field={updates[field.columnId] ?? field}
              update={update}
              profile={profiles.get(field.columnId)}
              ai={grain?.ai}
            />
          </div>
        ))}
      </div>
    </section>
  )
}

type RowProps = Omit<ListProps, 'grain'> & {
  field: Field
  profile?: GrainField
  ai?: Grain['ai']
  update: (f: Field) => void
}

// Hidden rows remain mounted so filtering never discards unsaved drafts.
const FieldRow = memo(function FieldRow({ data, entries, path, field, profile, ai, update }: RowProps) {
  const {
    t,
    state: { lang },
  } = useDail()
  const [expanded, toggle] = useState<boolean>()
  const [draft, setDraft] = useState<string>()
  const dirty = draft !== undefined
  const [error, show] = useState<Issue>()
  const id = field.columnId
  const proposed = ai?.descriptions[id]
  const text = proposed || (!profile?.fromCard && profile?.description[lang])
  const suggestion = text && profile ? { text, semantic: profile.semantic, ai: !!proposed } : undefined
  const saved = field.card.description
  // Conflicts only reset this field. Other open rows keep their unsaved text.
  async function reload() {
    try {
      const current = await get<Entries>(path)
      const refreshed = current.fields.find((f) => f.columnId === id)
      if (!refreshed || current.epoch !== entries.epoch) return show({ code: 'version_changed' })
      update(refreshed)
      setDraft(undefined)
      toggle(undefined)
      show(undefined)
    } catch (e) {
      show(problem(e))
    }
  }
  return (
    <article data-column={id} className="dp-entry">
      <div className="dp-line">
        <div>
          <h3>{field.name}</h3>
          <small>
            {label(field.type, t)}
            {field.card.label && ' · ' + field.card.label}
          </small>
        </div>
        <div>
          <p lang={!dirty && !saved && proposed ? ai?.language : lang}>
            {(draft ?? (saved || text)) || '—'}
          </p>
          {dirty ? (
            <small className="dp-tag">{t('Черновик', 'Draft')}</small>
          ) : saved ? (
            <small>{t('Сохранено', 'Saved')}</small>
          ) : (
            text && (
              <small className="dp-tag">
                {proposed
                  ? t('Предложение ИИ', 'AI suggestion')
                  : t('Предложение DAIL', 'DAIL suggestion')}
              </small>
            )
          )}
        </div>
        {profile && (
          <>
            <span className="dp-number dp-missing">
              <small>{t('Пустых', 'Empty')}</small> <b>{profile.missing.toLocaleString(lang)}</b>
            </span>
            <span className="dp-number dp-distinct">
              <small>{t('Разных значений', 'Distinct values')}</small>{' '}
              <b>{profile.distinct.toLocaleString(lang)}</b>
            </span>
          </>
        )}
        <button
          type="button"
          className="link"
          aria-expanded={!!expanded}
          aria-label={t('Карточка столбца ', 'Column entry ') + field.name}
          onClick={() => toggle(!expanded)}
        >
          {expanded
            ? t('Свернуть', 'Collapse')
            : field.revision || dirty
              ? t('Изменить', 'Edit')
              : suggestion
                ? t('Проверить', 'Review')
                : t('Описать', 'Describe')}
        </button>
      </div>
      {expanded !== undefined && (
        <div className="dp-editor" hidden={!expanded}>
          <DictionaryEditor
            data={data}
            entries={{ ...entries, fields: [field] }}
            path={path}
            refresh={() => void reload()}
            single={{ suggestion, onSaved: update, onDraft: setDraft }}
          />
          {error && <Notice error={error} />}
        </div>
      )}
    </article>
  )
})
