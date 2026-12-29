import { useState } from 'react'
import { useDail } from '../ui.tsx'
import { Tabs } from '../analysis/Workspace.tsx'
import { DictionaryAgent } from '../analysis/DictionaryAgent.tsx'
import { Findings } from '../analysis/Findings.tsx'
import type { Result } from '../analysis/types.ts'
import type { Grain, GrainField } from '../analysis/grain.ts'
import { get, problem, type Dataset, type Issue, type Overview } from '../projects/api.ts'
import { navigate } from '../projects/library.ts'
import { Back, Loading, Notice, tableLabels } from '../projects/shared.tsx'
import { label } from '../quality/words.ts'
import { DictionaryEditor, useEntries, type Entries, type Field } from './Context.tsx'
import './dictionary.css'

type Props = { project: Overview; data: Dataset }

export function DictionaryPage({ data, project }: Props) {
  const { t } = useDail()
  const scope = 'project/' + project.id
  const table = scope + '/' + data.id
  const tableName = tableLabels(project.datasets)
  return (
    <>
      <Back onClick={() => navigate(scope)}>
        {t('Обзор проекта', 'Project overview') + ' · ' + project.name}
      </Back>
      <div className="project-head qa-head">
        <div>
          <span className="minor">
            {t('Рабочая версия', 'Working version')} · {data.version}
          </span>
          <h1>{t('Словарь данных', 'Data dictionary')}</h1>
        </div>
        {project.datasets.length > 1 ? (
          <label>
            {t('Таблица', 'Table')}
            <select
              value={data.id}
              onChange={(e) => navigate(scope + '/' + e.target.value + '/dictionary')}
            >
              {project.datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {tableName(d)} · {d.version}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <b>{data.name}</b>
        )}
      </div>
      <Tabs table={table} active="dictionary" />
      <Workspace key={table + '/' + data.versionId} data={data} />
    </>
  )
}

function Workspace({ data }: { data: Dataset }) {
  const { t } = useDail()
  const { value, path, error, refresh } = useEntries(data)
  const [result, setResult] = useState<Result>()
  const grain = result?.grain
  return (
    <>
      <section className="paper dp-panel">
        <h2>{t('Что означает одна строка?', 'What does one row represent?')}</h2>
        {!grain && (
          <p>
            {t(
              'Проверь, что отличает одну запись от другой, и получи описания столбцов. Ты решаешь, какие из них сохранить.',
              'Check what distinguishes one record from another and get column descriptions. Choose which ones to save.',
            )}
          </p>
        )}
        <DictionaryAgent data={data} onResult={setResult} />
        {result && <Findings data={data} result={result} />}
        {grain && <GrainReport grain={grain} data={data} interpreted={!!result?.insight?.answer} />}
      </section>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : value ? (
        <FieldList data={data} path={path} entries={value} grain={grain} />
      ) : (
        <Loading />
      )}
    </>
  )
}

export function GrainReport({
  data,
  grain,
  interpreted,
}: {
  data: Dataset
  grain: Grain
  interpreted: boolean
}) {
  const {
    t,
    state: { lang },
  } = useDail()
  const { ai, keys, pairs, rows, columns, missing, filledPct } = grain
  const names = (ids: string[]) => ids.map((id) => '«' + data.columns[Number(id.slice(1))] + '»')
  const evidence = ai?.evidence ?? grain.evidence
  const n = (value: number) => value.toLocaleString(lang)
  const pct = (value: number) => value.toLocaleString(lang, { maximumFractionDigits: 2 })
  // A rounding boundary must not hide missing values in a very large file.
  const share =
    filledPct == null
      ? '—'
      : (filledPct > 99.99 && missing
          ? '> ' + pct(99.99)
          : filledPct > 0 && filledPct < 0.01
            ? '< ' + pct(0.01)
            : pct(filledPct)) + '%'
  return (
    <section className="dp-grain">
      {!interpreted && (
        <div role="status" className="dp-conclusion">
          <span className="minor">
            {ai ? t('Предположение ИИ', 'AI hypothesis') : t('Предположение DAIL', 'DAIL hypothesis')}
          </span>
          <p lang={ai?.language ?? lang}>{ai?.hypothesis ?? grain.hypothesis[lang]}</p>
          {ai?.limitation && <p lang={ai.language}>{ai.limitation}</p>}
          {!!evidence.length && (
            <p className="caption">
              {t('Поля, на которых основан вывод', 'Fields behind this interpretation')} ·{' '}
              {names(evidence).join(', ')}
            </p>
          )}
        </div>
      )}
      <dl className="dp-metrics">
        <div>
          <dt>{t('Строк', 'Rows')}</dt>
          <dd>{n(rows)}</dd>
        </div>
        <div>
          <dt>{t('Столбцов', 'Columns')}</dt>
          <dd>{n(columns)}</dd>
        </div>
        <div>
          <dt>{t('Пустых ячеек', 'Empty cells')}</dt>
          <dd>{n(missing)}</dd>
        </div>
        <div>
          <dt>{t('Заполнено', 'Filled')}</dt>
          <dd>{share}</dd>
        </div>
      </dl>
      {rows > 1 && (
        <p>
          {keys.length ? (
            <>
              {t(
                'Каждую строку в этой версии отличает',
                'Each row in this version is distinguished by',
              )}{' '}
              <b>{names(keys[0]!).join(' + ')}</b>.{' '}
              {t(
                'Это ещё не подтверждает смысл строки.',
                'This alone does not establish what a row means.',
              )}
            </>
          ) : (
            t(
              'В каждом проверенном поле или сочетании есть пропуски либо повторы.',
              'No tested field or combination was both complete and unique.',
            )
          )}
        </p>
      )}
      <details>
        <summary>{t('Как проверили строки', 'How rows were checked')}</summary>
        <p>
          {t(
            'DAIL проверил все строки. Пустыми считает ячейки без значения или только с пробелами. При сравнении заполненных ячеек учитывает регистр и пробелы.',
            'DAIL checked all rows. Empty and whitespace-only cells count as missing. Other values are compared exactly, including case and spaces.',
          )}
        </p>
        {keys.length > 0 && (
          <p>
            {t('Без пропусков и повторов', 'Complete and unique')} ·{' '}
            {keys.map((ids) => names(ids).join(' + ')).join(', ')}
          </p>
        )}
        {pairs.map((pair) => (
          <p key={pair.columns.join('+')}>
            {names(pair.columns).join(' + ')} · {t('разных сочетаний', 'distinct pairs')}{' '}
            {n(pair.distinct)} {t('из', 'of')} {n(rows)}
          </p>
        ))}
        {ai && (
          <p>
            {t('Локальное предположение', 'Local hypothesis')} · {grain.hypothesis[lang]}
          </p>
        )}
      </details>
    </section>
  )
}

type ListProps = { data: Dataset; entries: Entries; path: string; grain?: Grain }

function csvCell(value: string | number) {
  const text = String(value)
  // Keep user-authored headers and descriptions literal in spreadsheets.
  return '"' + (/^\s*[=+@\-]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
}

function FieldList({ data, entries, path, grain }: ListProps) {
  const {
    t,
    state: { lang },
  } = useDail()
  const [search, setSearch] = useState('')
  const [updates, setUpdates] = useState<Record<string, Field>>({})
  const query = search.trim().toLowerCase()
  const matches = (field: Field) => field.name.toLowerCase().includes(query)
  const profiles = new Map(grain?.fields.map((f) => [f.columnId, f]))
  function download() {
    const header = [
      t('Таблица', 'Table'),
      t('Версия', 'Version'),
      t('Столбец', 'Column'),
      t('Тип', 'Type'),
      t('Описание', 'Description'),
      t('Статус', 'Status'),
      t('Пустых', 'Empty'),
      t('Разных значений', 'Distinct values'),
      t('Уникальные ключи с этим полем', 'Unique keys containing this column'),
    ]
    const rows = entries.fields.map((original) => {
      const field = updates[original.columnId] ?? original
      const id = field.columnId
      const profile = profiles.get(id)
      const proposed = grain?.ai?.descriptions[id]
      const saved = field.card.description
      const text = saved || proposed || (profile && !profile.fromCard ? profile.description[lang] : '')
      const status = !text
        ? ''
        : saved
          ? t('Сохранено', 'Saved')
          : proposed
            ? t('Предложение ИИ', 'AI suggestion')
            : t('Предложение DAIL', 'DAIL suggestion')
      const keys = grain?.keys
        .filter((key) => key.includes(id))
        .map((key) => key.map((k) => data.columns[Number(k.slice(1))]).join(' + '))
        .join(' | ')
      return [
        data.name,
        data.version,
        field.name,
        label(field.type, t),
        text,
        status,
        profile?.missing ?? '',
        profile?.distinct ?? '',
        keys ?? '',
      ]
    })
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
    link.download = data.name.replace(/\.csv$/i, '') + '-' + data.version + '-dictionary.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
  return (
    <section className="paper dp-fields">
      <div className="grid-heading">
        <h2>
          {t('Столбцы', 'Columns')}{' '}
          <span>· {entries.fields.filter(matches).length.toLocaleString(lang)}</span>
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
      {!entries.fields.some(matches) && (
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
          <div key={field.columnId} hidden={!matches(field)}>
            <FieldRow
              data={data}
              entries={entries}
              path={path}
              field={updates[field.columnId] ?? field}
              update={(changed) => setUpdates((prev) => ({ ...prev, [changed.columnId]: changed }))}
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

function FieldRow({ data, entries, path, field, profile, ai, update }: RowProps) {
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
}
