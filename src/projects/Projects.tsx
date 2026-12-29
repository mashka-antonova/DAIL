import { useState, type FormEvent } from 'react'
import { Artwork } from '../Artwork.tsx'
import { Icon, useDail } from '../ui.tsx'
import {
  bytes,
  describe,
  dimensions,
  get,
  number,
  pageSize,
  post,
  problem,
  recordPath,
  separator,
  when,
  type Dataset,
  type DataPage,
  type EventItem,
  type Issue,
  type Overview,
  type Summary,
} from './api.ts'
import { navigate, useResource } from './library.ts'
import { Back, Grid, Loading, Notice, ProjectForm, tableLabels, useCurrentScreen } from './shared.tsx'
import { ImportCsv } from './ImportCsv.tsx'
import { ImportDrafts } from './ImportDrafts.tsx'
import { RefreshTable } from './RefreshTable.tsx'
import { ManageDialog, type Operation } from './Management.tsx'
import { Quality } from '../quality/Quality.tsx'
import { Preparation } from '../versions/Preparation.tsx'
import { Compare } from '../versions/Compare.tsx'
import { VersionTools } from '../versions/VersionTools.tsx'
import { AssistantHost, Ask } from '../assistant/Ask.tsx'
import { DictionaryPage } from '../assistant/DictionaryPage.tsx'
import { Study } from '../assistant/Study.tsx'
import { Analysis } from '../analysis/Analysis.tsx'
import { Tabs } from '../analysis/Workspace.tsx'
import { openAnalysis } from '../analysis/open.ts'

export function NewProjectLink() {
  const { t } = useDail()
  return (
    <button className="outline new-project" onClick={() => navigate('new')}>
      <Icon>＋</Icon>
      {t('Новый проект', 'New project')}
    </button>
  )
}

function ProjectItem({ entry, index }: { entry: Summary; index: number }) {
  const { state, t } = useDail()
  return (
    <button className="entry" onClick={() => navigate('project/' + entry.id)}>
      <Artwork kind="thumb" dark={state.dark} pattern={index % 2 ? 'rings' : 'wave'} />
      <span>
        <span className="bold">{entry.name}</span>
        <span className="sub">
          {t('Таблиц', 'Tables')} · {entry.tableCount}
          {entry.description ? ' · ' + entry.description : ''}
        </span>
      </span>
      <time dateTime={entry.updatedAt}>{when(entry.updatedAt, state.lang)}</time>
      <Icon>↗</Icon>
    </button>
  )
}

export function Recent({ all = false }: { all?: boolean }) {
  const { library, t } = useDail()
  const { value, error, refresh } = library.items
  if (error) return <Notice error={error} retry={refresh} />
  if (!value) return <Loading />
  if (all && value.length === 0)
    return (
      <div className="empty-project">
        <h3>{t('Здесь будут твои проекты', 'Your projects will appear here')}</h3>
        <p>
          {t(
            'Можно создать пустой проект или начать с CSV и дать проекту имя перед сохранением.',
            'Create an empty project or start with a CSV and name the project before saving.',
          )}
        </p>
        <button className="outline" type="button" onClick={() => navigate('import')}>
          <Icon>＋</Icon>
          {t('Добавить данные', 'Add data')}
        </button>
      </div>
    )
  return (
    <>
      {value.slice(0, all ? undefined : 3).map((entry, index) => (
        <ProjectItem entry={entry} index={index} key={entry.id} />
      ))}
    </>
  )
}

function CreateProject() {
  const { t, library } = useDail()
  const currentScreen = useCurrentScreen()
  const [fields, setFields] = useState({ name: '', description: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<Issue>()
  async function create(e: FormEvent) {
    e.preventDefault()
    if (saving || !fields.name.trim()) return
    setSaving(true)
    setError(undefined)
    try {
      const project = await post<{ projectId: string }>('/projects', fields)
      library.items.refresh()
      if (currentScreen()) navigate('project/' + project.projectId)
    } catch (err) {
      setError(problem(err))
      setSaving(false)
    }
  }
  return (
    <>
      <Back disabled={saving} onClick={() => navigate('projects')}>
        {t('Проекты', 'Projects')}
      </Back>
      <h1>{t('Новый проект', 'New project')}</h1>
      <form className="paper create-project" onSubmit={create}>
        <p>
          {t(
            'После создания проекта добавь один или несколько CSV.',
            'Once the project is saved you can add one or more CSV files.',
          )}
        </p>
        <ProjectForm value={fields} onChange={setFields} disabled={saving} />
        {error && <Notice error={error} />}
        <div className="actions">
          <button className="primary" disabled={saving || !fields.name.trim()}>
            {saving ? t('Сохраняю…', 'Saving…') : t('Создать проект', 'Create project')} <Icon>→</Icon>
          </button>
          <button type="button" disabled={saving} onClick={() => navigate('projects')}>
            {t('Отмена', 'Cancel')}
          </button>
        </div>
      </form>
    </>
  )
}

function SummaryView({ project, reload }: { project: Overview; reload: () => void }) {
  const { state, t } = useDail()
  const { lang } = state
  const [dialog, open] = useState<Operation>()
  const label = tableLabels(project.datasets)
  return (
    <>
      <Back onClick={() => navigate('projects')}>{t('Все проекты', 'All projects')}</Back>
      <div className="project-head">
        <div>
          <p className="minor">{t('Обзор проекта', 'Project overview')}</p>
          <h1>{project.name}</h1>
          <div className="pm-controls">
            <button type="button" className="link" onClick={() => open({ kind: 'rename', project })}>
              {t('Переименовать', 'Rename')}
            </button>
            <button
              type="button"
              className="pm-remove"
              onClick={() => open({ kind: 'project', project })}
            >
              {t('Удалить проект', 'Delete project')}
            </button>
          </div>
        </div>
        <button className="primary" onClick={() => navigate('import/' + project.id)}>
          <Icon>＋</Icon>
          {t('Добавить данные', 'Add data')}
        </button>
      </div>
      {project.description && <p className="project-description">{project.description}</p>}
      <ImportDrafts scope={project.id} />
      <section className="paper dataset-list">
        <h2>
          {t('Таблицы', 'Tables')} <span>· {project.datasets.length}</span>
        </h2>
        {!project.datasets.length && (
          <p className="caption">
            {t(
              'Файлов пока нет. Нажми «Добавить данные», чтобы выбрать CSV.',
              'No tables yet. Choose Add data to select a CSV.',
            )}
          </p>
        )}
        {project.datasets.map((d) => (
          <div className="qa-overview" key={d.id}>
            <button
              className="dataset-entry"
              onClick={() => navigate('project/' + project.id + '/' + d.id)}
            >
              <span className="file-mark">
                <Icon>▦</Icon>
              </span>
              <span>
                <b>{label(d)}</b>
                <span className="sub">
                  {d.version} · {dimensions(d, lang)}
                </span>
                {d.fileName !== d.name && <span className="sub">{d.fileName}</span>}
              </span>
              <span className="caption">{when(d.versionCreatedAt, lang)}</span>
              <Icon>↗</Icon>
            </button>
            <button
              type="button"
              className="outline"
              aria-label={t('Анализ таблицы ', 'Analyze table ') + label(d)}
              onClick={() => openAnalysis('project/' + project.id + '/' + d.id)}
            >
              {t('Анализ', 'Analysis')} →
            </button>
            <div className="pm-controls pm-table">
              <button
                type="button"
                className="link"
                aria-label={t('Обновить таблицу ', 'Update table ') + label(d)}
                onClick={() => navigate('project/' + project.id + '/' + d.id + '/refresh')}
              >
                {t('Обновить таблицу', 'Update table')}
              </button>
              <button
                type="button"
                className="link"
                aria-label={t('Переименовать таблицу ', 'Rename table ') + label(d)}
                onClick={() => open({ kind: 'renameTable', project, data: d })}
              >
                {t('Переименовать', 'Rename')}
              </button>
              <button
                type="button"
                className="pm-remove"
                aria-label={t('Удалить таблицу ', 'Delete table ') + label(d)}
                onClick={() => open({ kind: 'table', project, data: d })}
              >
                {t('Удалить', 'Delete')}
              </button>
            </div>
          </div>
        ))}
      </section>
      <History project={project} />
      {dialog && <ManageDialog operation={dialog} close={() => open(undefined)} reload={reload} />}
    </>
  )
}

function History({ project }: { project: Overview }) {
  const { state, t } = useDail()
  const action: Record<EventItem['kind'], string> = {
    create: t('Проект создан', 'Project created'),
    import: t('Загрузка', 'Import'),
    refresh: t('Обновление из CSV', 'Updated from CSV'),
    rename_table: t('Таблица переименована', 'Table renamed'),
    propose: t('Составлен план изменений', 'Changes proposed'),
    preview: t('Предпросмотр', 'Preview'),
    apply: t('Применены изменения', 'Changes applied'),
    rollback: t('Возврат к версии', 'Version restored'),
    activate: t('Выбрана версия', 'Version selected'),
    cancel: t('Возврат к редактированию', 'Returned to editing'),
    reject: t('Изменения отклонены', 'Changes rejected'),
    error: t('Действие не выполнено', 'Action failed'),
  }
  const { lang } = state
  const [filter, setFilter] = useState('')
  const [offset, setOffset] = useState(0)
  const limit = 10
  const byId = new Map(project.datasets.map((d) => [d.id, d]))
  const label = tableLabels(project.datasets)
  const query = new URLSearchParams({ offset: String(offset), limit: String(limit) })
  if (filter) query.set('dataset_id', filter)
  const key = '/projects/' + project.id + '/events?' + query
  const { value, error, refresh } = useResource<{ items: EventItem[]; total: number }>(key, (signal) =>
    get(key, signal),
  )
  return (
    <section className="history-list">
      <div className="grid-heading">
        <h2>{t('История загрузок и изменений', 'Import and change history')}</h2>
        {project.datasets.length > 1 && (
          <select
            aria-label={t('История по таблице', 'History by table')}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setOffset(0)
            }}
          >
            <option value="">{t('Все таблицы', 'All tables')}</option>
            {project.datasets.map((d, i) => (
              <option value={d.id} key={d.id}>
                {i + 1}. {d.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : !value ? (
        <Loading />
      ) : (
        <>
          <ol>
            {value.items.map((e) => {
              const dataset = e.datasetId && byId.get(e.datasetId)
              return (
                <li key={e.id} data-kind={e.kind}>
                  <span className="pin" />
                  <span>
                    {dataset ? (
                      <>
                        <b>{label(dataset)}</b> ·{' '}
                        {e.outputVersion && e.inputVersion ? 'V' + e.inputVersion + ' → ' : ''}
                        {e.version}
                        <small>
                          {action[e.kind]}
                          {e.kind !== 'rename_table' && ' · '}
                          {e.source ? (
                            <>
                              {e.source.fileName !== dataset.name && e.source.fileName + ' · '}
                              {dimensions(
                                { rows: e.source.rows, columns: dataset.columns },
                                lang,
                              )} · {bytes(e.source.bytes, lang)}
                            </>
                          ) : e.kind === 'rename_table' ? null : e.status === 'ok' ? (
                            number(e.durationMs, lang) + ' ' + t('мс', 'ms')
                          ) : (
                            describe({ code: e.status }, t)
                          )}
                        </small>
                      </>
                    ) : (
                      t('Проект создан', 'Project created')
                    )}
                  </span>
                  <time dateTime={e.time}>{when(e.time, lang)}</time>
                </li>
              )
            })}
          </ol>
          {value.total > limit && (
            <div className="pager">
              <button
                className="outline"
                type="button"
                disabled={!offset}
                onClick={() => setOffset(offset - limit)}
              >
                {t('Новее', 'Newer')}
              </button>
              <span>
                {offset + 1}–{offset + value.items.length} {t('из', 'of')} {number(value.total, lang)}
              </span>
              <button
                className="outline"
                type="button"
                disabled={offset + limit >= value.total}
                onClick={() => setOffset(offset + limit)}
              >
                {t('Старее', 'Older')}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function TableView({
  project,
  data,
  reload,
}: {
  project: Overview
  data: Dataset
  reload: () => void
}) {
  const { state, t } = useDail()
  const { lang } = state
  const [page, setPage] = useState(1)
  const [input, setInput] = useState('1')
  const [question, write] = useState('')
  const table = 'project/' + project.id + '/' + data.id
  const count = Math.max(1, Math.ceil(data.rows / pageSize))
  const path = recordPath(project.id, data.id)
  const key =
    path +
    '/versions/' +
    data.versionId +
    '/rows?offset=' +
    (page - 1) * pageSize +
    '&limit=' +
    pageSize
  const { value, error, refresh } = useResource<DataPage>(key, (signal) => get(key, signal))
  const go = (n: number) => {
    const target = Math.min(count, Math.max(1, Math.trunc(n) || 1))
    setPage(target)
    setInput(String(target))
  }
  return (
    <>
      <Back onClick={() => navigate('project/' + project.id)}>
        {t('Обзор проекта', 'Project overview') + ' · ' + project.name}
      </Back>
      <div className="project-head">
        <div>
          <p className="minor">
            {data.parentId
              ? t('Рабочая версия', 'Working version')
              : t('Исходные данные', 'Original data')}{' '}
            · {data.version}
            {data.parentId ? ' ← V' + data.parentId : ''}
          </p>
          <h1>{tableLabels(project.datasets)(data)}</h1>
        </div>
        <Ask section="table" question={question} />
      </div>
      <div className="table-details">
        <div className="file-stats">
          <b>
            {t('Записей', 'Records')} · {number(data.rows, lang)}
          </b>
          <b>
            {t('Столбцов', 'Columns')} · {data.columns.length}
          </b>
          <details className="file-format">
            <summary>{t('Формат CSV', 'CSV format')}</summary>
            <span>
              {t('Исходный файл', 'Source file')} · {data.fileName} · {bytes(data.bytes, lang)} ·{' '}
              {data.encoding.toUpperCase()} · {t('Разделитель', 'Delimiter')} ·{' '}
              {separator(data.delimiter, t)}
            </span>
          </details>
        </div>
        {project.datasets.length > 1 && (
          <label className="table-select">
            {t('Таблица', 'Table')}
            <select
              value={data.id}
              onChange={(e) => navigate('project/' + project.id + '/' + e.target.value)}
            >
              {project.datasets.map((item, i) => (
                <option key={item.id} value={item.id}>
                  {i + 1}. {item.name} · {item.version}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <Tabs active="table" table={table} />
      <form
        className="qa-table-question"
        onSubmit={(e) => {
          e.preventDefault()
          openAnalysis(table, question)
        }}
      >
        <input
          aria-label={t('Вопрос по таблице', 'Question about the table')}
          placeholder={t('Задай вопрос по таблице', 'Ask about this table')}
          value={question}
          onChange={(e) => write(e.target.value)}
          maxLength={2000}
        />
        <button type="submit" className="primary">
          {question.trim()
            ? t('Получить ответ', 'Get answer')
            : t('Перейти к анализу', 'Open analysis')}{' '}
          <Icon>→</Icon>
        </button>
      </form>
      <VersionTools project={project} data={data} reload={reload} />
      <div className="paper data-view">
        {error ? (
          <Notice error={error} retry={refresh} />
        ) : value ? (
          <Grid
            key={value.offset}
            columns={value.columns}
            rows={value.rows}
            offset={value.offset}
            label={
              value.total
                ? `${t('Записи', 'Records')} ${number(value.offset + 1, lang)}–${number(value.offset + value.rows.length, lang)} ${t('из', 'of')} ${number(value.total, lang)}`
                : t('Нет записей', 'No records')
            }
          />
        ) : (
          <Loading />
        )}
        {count > 1 && (
          <form
            className="pager"
            onSubmit={(e) => {
              e.preventDefault()
              go(Number(input))
            }}
          >
            <button
              type="button"
              aria-label={t('Предыдущая страница', 'Previous page')}
              className="outline"
              disabled={page <= 1}
              onClick={() => go(page - 1)}
            >
              <Icon>←</Icon>
            </button>
            <div>
              <label>
                {t('Страница', 'Page')}{' '}
                <input
                  type="number"
                  min={1}
                  max={count}
                  required
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                />
              </label>
              <span>
                {t('из', 'of')} {number(count, lang)}
              </span>
            </div>
            <button type="submit" className="link">
              {t('Перейти', 'Go')}
            </button>
            <button
              type="button"
              aria-label={t('Следующая страница', 'Next page')}
              className="outline"
              disabled={page >= count}
              onClick={() => go(page + 1)}
            >
              <Icon>→</Icon>
            </button>
          </form>
        )}
      </div>
    </>
  )
}

function Project({ id, table }: { id: string; table?: string }) {
  const { t, library } = useDail()
  const key = '/projects/' + id
  const { value, error, refresh } = useResource<Overview>(key, (signal) => get(key, signal))
  if (error)
    return (
      <>
        <Back onClick={() => navigate('projects')}>{t('Проекты', 'Projects')}</Back>
        <Notice error={error} retry={refresh} />
      </>
    )
  if (!value) return <Loading />
  const data = value.datasets.find((d) => d.id === table)
  const [, , , section, runId] = library.path.split('/')
  if (data)
    return (
      <AssistantHost data={data} key={data.id + '-' + data.epoch}>
        {section === 'dictionary' ? (
          <DictionaryPage project={value} data={data} />
        ) : section === 'analysis' ? (
          <Analysis project={value} data={data} questionId={runId} />
        ) : section === 'quality' ? (
          <Quality data={data} project={value} />
        ) : section === 'prepare' ? (
          <Preparation data={data} project={value} runId={runId} />
        ) : section === 'compare' ? (
          <Compare data={data} project={value} />
        ) : section === 'refresh' ? (
          <RefreshTable project={value} data={data} />
        ) : section === 'study' ? (
          <Study project={value} data={data} taskId={runId} />
        ) : (
          <TableView project={value} data={data} reload={refresh} />
        )}
      </AssistantHost>
    )
  return <SummaryView project={value} reload={refresh} />
}

export function ProjectArea() {
  const { library, send, t } = useDail()
  const { screen, id, table } = library
  return (
    <section className="library" key={library.path}>
      {screen === 'new' ? (
        <CreateProject />
      ) : screen === 'import' ? (
        <ImportCsv scope={id} />
      ) : screen === 'project' && id ? (
        <Project id={id} table={table} />
      ) : (
        <>
          <Back onClick={() => send({ type: 'page', page: 'home' })}>{t('На главную', 'Home')}</Back>
          <div className="project-head">
            <h1>{t('Проекты', 'Projects')}</h1>
            <NewProjectLink />
          </div>
          <ImportDrafts />
          <div className="project-items">
            <Recent all />
          </div>
        </>
      )}
    </section>
  )
}
