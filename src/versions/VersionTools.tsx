import { useState } from 'react'
import { Icon, useDail } from '../ui.tsx'
import {
  apiRoot,
  get,
  number,
  post,
  problem,
  recordPath,
  separator,
  when,
  type Dataset,
  type Issue,
  type Overview,
} from '../projects/api.ts'
import { navigate, useResource } from '../projects/library.ts'
import { Notice } from '../projects/shared.tsx'
import { actionTitle, scopeTitle, type Action } from './actions.ts'

type Entry = {
  versionId: number
  version: string
  parentId: number | null
  createdAt: string
  columns: string[]
  rows: number
  fileName: string
  operation: 'import' | 'prepare' | 'refresh'
  delimiter: string
  changedCells?: number | null
  changedHeaders?: number | null
  actions: Action[]
}
type History = { activeVersionId: number; epoch: number; versions: Entry[] }
type Props = { project: Overview; data: Dataset; reload: () => void }

export function VersionTools({ project, data, reload }: Props) {
  const {
    t,
    state: { lang },
  } = useDail()
  const base = recordPath(project.id, data.id) + '/versions'
  const { value, error, refresh } = useResource<History>(base, (s) => get(base, s))
  const [view, setView] = useState<'history' | 'export'>()
  const [selected, select] = useState(data.versionId)
  const [encoding, encode] = useState('utf-8')
  const [busy, working] = useState(false)
  const [failed, note] = useState<Issue>()
  const changed = value && (value.epoch !== data.epoch || value.activeVersionId !== data.versionId)
  const toggle = (v: typeof view) => {
    setView(view === v ? undefined : v)
    note(undefined)
  }
  async function activate(v: Entry) {
    working(true)
    note(undefined)
    try {
      await post(base + '/' + v.versionId + '/activate', { epoch: data.epoch })
      reload()
    } catch (e) {
      note(problem(e))
    } finally {
      working(false)
    }
  }
  async function download() {
    working(true)
    note(undefined)
    try {
      // Check the codec first. The browser handles the actual file download
      // without collecting the entire CSV in the React application.
      const path = apiRoot + base + '/' + selected + '/export?encoding=' + encoding
      const check = await fetch(path, { method: 'HEAD', cache: 'no-store' })
      if (!check.ok) throw { code: check.status === 422 ? 'export_encoding' : 'storage' }
      const link = document.createElement('a')
      link.href = path
      link.download = (exportSource?.fileName ?? data.fileName).slice(0, -4) + '-V' + selected + '.csv'
      link.click()
    } catch (e) {
      note(problem(e))
    } finally {
      working(false)
    }
  }
  const versions = value?.versions ?? []
  const exportSource = versions.find((v) => v.versionId === selected)
  return (
    <section className="version-tools">
      <div className="vt-line">
        <button
          className="link"
          disabled={busy || changed}
          onClick={() => navigate('project/' + project.id + '/' + data.id + '/refresh')}
        >
          {t('Обновить таблицу', 'Update table')}
        </button>
        <button className="link" aria-expanded={view === 'history'} onClick={() => toggle('history')}>
          {t('История версий', 'Version history')}
          {value && ' · ' + versions.length} <Icon>{view === 'history' ? '▴' : '▾'}</Icon>
        </button>
        {versions.length > 1 && (
          <button
            type="button"
            className="link"
            onClick={() => navigate('tools/' + project.id + '/' + data.id + '/changes')}
          >
            {t('Что изменилось?', 'What changed?')} →
          </button>
        )}
        {versions.length > 1 && (
          <button
            className="link"
            onClick={() => navigate('project/' + project.id + '/' + data.id + '/compare')}
          >
            {t('Сравнить версии', 'Compare versions')} <Icon>↗</Icon>
          </button>
        )}
        <button
          className="link vt-save"
          aria-expanded={view === 'export'}
          onClick={() => toggle('export')}
        >
          {t('Экспорт CSV', 'Export CSV')} <Icon>{view === 'export' ? '▴' : '▾'}</Icon>
        </button>
        <a
          href={apiRoot + recordPath(project.id, data.id) + '/original?version_id=' + data.versionId}
          download={data.fileName}
        >
          {t('Скачать оригинал', 'Download original')} <Icon>↓</Icon>
        </a>
      </div>
      {error && <Notice error={error} retry={refresh} />}
      {failed && <Notice error={failed} />}
      {(changed || failed?.code === 'version_changed') && (
        <div className="vt-line" role="status">
          {t('В другой вкладке изменили таблицу.', 'The table changed in another tab.')}
          <button className="link" onClick={reload}>
            {t('Открыть рабочую версию', 'Open working version')}
          </button>
        </div>
      )}
      {view === 'history' && value && (
        <div className="vt-history">
          <p className="caption">
            {t(
              'Очистка и анализ начнутся с выбранной версии. Остальные сохранятся.',
              'Preparation and analysis use the selected version. All other versions are kept.',
            )}
          </p>
          <ol>
            {versions.map((v) => {
              const parent = versions.find((x) => x.versionId === v.parentId)
              return (
                <li key={v.versionId}>
                  <div>
                    <b>{v.version}</b> {parent && <small>← {parent.version}</small>}
                  </div>
                  <div>
                    {v.operation === 'refresh' ? (
                      <span>
                        {t('Новая выгрузка', 'New upload')} · {v.fileName} · {t('Строк', 'Rows')}{' '}
                        {number(v.rows, lang)}
                      </span>
                    ) : parent ? (
                      <details>
                        <summary>
                          <span>
                            {t('Изменено ячеек', 'Cells changed')} · {number(v.changedCells ?? 0, lang)}
                          </span>{' '}
                          <span>
                            {t('Заголовков', 'Headers')} · {number(v.changedHeaders ?? 0, lang)}
                          </span>
                        </summary>
                        {v.actions.map((a, i) => {
                          const name = parent.columns[Number(a.columnId.slice(1))]
                          return (
                            <p key={i}>
                              {actionTitle(a.kind, t)} · <code>{name}</code>
                              {'scope' in a && <> · {scopeTitle(a.scope, t)}</>}
                              {a.kind === 'fill_missing' && (
                                <>
                                  {' '}
                                  → <code>{a.value}</code>
                                </>
                              )}
                              {a.kind === 'rename_column' && (
                                <>
                                  {' '}
                                  → <code>{a.newName}</code>
                                </>
                              )}
                            </p>
                          )
                        })}
                      </details>
                    ) : (
                      <span>
                        {t('Исходная таблица', 'Original table')} · {v.fileName} · {t('Строк', 'Rows')}{' '}
                        {number(v.rows, lang)}
                      </span>
                    )}
                    <time dateTime={v.createdAt}>{when(v.createdAt, lang)}</time>
                  </div>
                  {v.versionId === data.versionId ? (
                    <strong>{t('Рабочая версия', 'Working version')}</strong>
                  ) : (
                    <button
                      className="outline"
                      disabled={busy || changed}
                      onClick={() => void activate(v)}
                    >
                      {t('Вернуться к', 'Switch to') + ' ' + v.version}
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
      )}
      {view === 'export' && value && (
        <div className="vt-export">
          <div className="vt-line">
            <label>
              {t('Версия для экспорта', 'Version to export')}
              <select
                value={selected}
                disabled={busy}
                onChange={(e) => {
                  select(Number(e.target.value))
                  note(undefined)
                }}
              >
                {versions.map((v) => (
                  <option key={v.versionId} value={v.versionId}>
                    {v.version}
                    {v.parentId ? ' ← V' + v.parentId : ' · ' + t('Исходник', 'Source')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Кодировка CSV', 'CSV encoding')}
              <select
                disabled={busy}
                value={encoding}
                onChange={(e) => {
                  encode(e.target.value)
                  note(undefined)
                }}
              >
                <option value="utf-8">UTF-8</option>
                <option value="windows-1251">Windows-1251</option>
              </select>
            </label>
            <button className="primary" disabled={busy} onClick={() => void download()}>
              {busy
                ? t('Проверяю…', 'Checking…')
                : t('Скачать CSV', 'Download CSV') + ' · V' + selected}{' '}
              <Icon>↓</Icon>
            </button>
          </div>
          <p className="caption">
            {t('Разделитель как в оригинале', 'Original delimiter')} ·{' '}
            {separator(exportSource?.delimiter ?? data.delimiter, t)}.{' '}
            {t(
              'Сохраняются все записи. Чтобы сохранить нули в начале кодов и избежать выполнения формул в Excel, импортируй CSV как текст.',
              'All rows are included. Import CSV as text to keep leading zeros and avoid interpreting formulas in Excel.',
            )}
          </p>
        </div>
      )}
    </section>
  )
}
