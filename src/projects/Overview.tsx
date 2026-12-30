import { useMemo, useState } from 'react'
import { openAnalysis } from '../analysis/open.ts'
import { toolPath } from '../tools/routes.ts'
import { useDail, Icon } from '../ui.tsx'
import { type Overview, dimensions, when, type EventItem, get, bytes, number, describe } from './api.ts'
import { ImportDrafts } from './import/ImportDrafts.tsx'
import { navigate, useResource } from './library.ts'
import { type Operation, ManageDialog } from './Management.tsx'
import { tableLabels, Back, Notice, Loading } from './shared.tsx'

export function SummaryView({ project, reload }: { project: Overview; reload: () => void }) {
  const { state, t } = useDail()
  const { lang } = state
  const [dialog, open] = useState<Operation>()
  const label = useMemo(() => tableLabels(project.datasets), [project.datasets])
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
        {!!project.datasets.length && (
          <button className="outline" onClick={() => navigate(toolPath(project.id))}>
            <Icon>◈</Icon>
            {t('Инструменты аналитика', 'Analyst tools')}
          </button>
        )}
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
  const byId = useMemo(() => new Map(project.datasets.map((d) => [d.id, d])), [project.datasets])
  const label = useMemo(() => tableLabels(project.datasets), [project.datasets])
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
