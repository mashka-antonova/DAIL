import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Icon, useDail } from '../ui.tsx'
import {
  bytes,
  dimensions,
  discard,
  get,
  importsPath,
  number,
  post,
  prepare,
  problem,
  separator,
  type Issue,
  type Preview,
  type Saved,
  type Settings,
} from './api.ts'
import { navigate, useResource } from './library.ts'
import { Back, Grid, Notice, ProjectForm } from './shared.tsx'
import { attachNewTable } from '../assistant/Start.tsx'

const defaults: Settings = { encoding: 'utf-8', delimiter: 'auto' }

export function ImportCsv({ scope }: { scope?: string }) {
  const { t, state, library, send } = useDail()
  const { lang } = state
  const { value: health } = useResource<{ limits: { bytes: number; rows: number; columns: number } }>(
    '/health',
    (signal) => get('/health', signal),
  )
  const limits = health?.limits
  const projects = library.items.value ?? []
  const [target, setTarget] = useState(scope ?? '')
  const [fields, setFields] = useState({ name: '', description: '' })
  const [file, setFile] = useState<File>()
  const [settings, setSettings] = useState(defaults)
  const [preview, setPreview] = useState<Preview>()
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [oneColumn, confirmColumn] = useState(false)
  const [error, setError] = useState<Issue>()
  const [dragging, setDragging] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  const temporary = useRef<string | null>(null)
  const leave = () => (scope ? navigate('project/' + scope) : send({ type: 'page', page: 'home' }))
  const destination = projects.find((p) => p.id === target)

  function release() {
    request.current?.abort()
    if (temporary.current) void discard(temporary.current)
    temporary.current = null
  }
  useEffect(() => {
    window.addEventListener('pagehide', release)
    return () => {
      window.removeEventListener('pagehide', release)
      release()
    }
  }, [])

  async function inspect(selected: File, format: Settings) {
    release()
    setError(undefined)
    setPreview(undefined)
    confirmColumn(false)
    setSettings(format)
    setFile(selected)
    if (!selected.name.toLowerCase().endsWith('.csv')) {
      setError({ code: 'filename' })
      setReading(false)
      return
    }
    if (limits && selected.size > limits.bytes) {
      setError({ code: 'size_limit', limit: limits.bytes })
      setReading(false)
      return
    }
    const controller = new AbortController()
    request.current = controller
    setReading(true)
    try {
      const data = await prepare(selected, scope, format, controller.signal)
      if (controller.signal.aborted) {
        void discard(data.id)
        return
      }
      temporary.current = data.id
      setPreview(data)
    } catch (reason) {
      if (!controller.signal.aborted) setError(problem(reason))
    } finally {
      if (!controller.signal.aborted) setReading(false)
    }
  }

  function choose(files: FileList | null) {
    if (!files?.length || saving) return
    if (files.length !== 1) {
      release()
      setReading(false)
      setPreview(undefined)
      setFile(undefined)
      setError({ code: 'filename' })
      return
    }
    const selected = files[0]!
    const base = selected.name.replace(/\.csv$/i, '').slice(0, 120)
    setFields((prev) => ({
      ...prev,
      name:
        !prev.name || prev.name === file?.name.replace(/\.csv$/i, '').slice(0, 120) ? base : prev.name,
    }))
    void inspect(selected, defaults)
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    if (!preview || saving || reading) return
    setSaving(true)
    setError(undefined)
    try {
      const result = await post<Saved>(importsPath(scope) + '/' + preview.id + '/confirm', {
        ...(target ? { projectId: target } : fields),
        oneColumn,
      })
      temporary.current = null
      library.items.refresh()
      if (library.path === 'import/question' && location.hash === '#import/question') {
        attachNewTable(result, preview.name)
        return
      }
      if (location.hash.startsWith('#import')) {
        history.replaceState(null, '', '#project/' + result.projectId)
        navigate('project/' + result.projectId + '/' + result.datasetId)
      }
    } catch (reason) {
      const issue = problem(reason)
      if (issue.code === 'expired') setPreview(undefined)
      setError(issue)
      setSaving(false)
    }
  }
  const canSave =
    !!preview &&
    !reading &&
    !saving &&
    (!preview.singleColumn || oneColumn) &&
    (!!target || !!fields.name.trim())
  const chooseButton = () => picker.current?.click()
  return (
    <>
      <Back onClick={leave} disabled={saving}>
        {scope ? t('Обзор проекта', 'Project overview') : t('На главную', 'Home')}
      </Back>
      <div className="project-head">
        <div>
          <p className="minor">{destination?.name ?? t('Новая таблица', 'New table')}</p>
          <h1>{t('Добавить данные', 'Add data')}</h1>
        </div>
        {file && (
          <button className="outline" type="button" disabled={saving} onClick={chooseButton}>
            {t('Выбрать другой CSV', 'Choose another CSV')}
          </button>
        )}
      </div>
      <input
        hidden
        ref={picker}
        type="file"
        accept=".csv,text/csv"
        onChange={(e) => {
          choose(e.target.files)
          e.target.value = ''
        }}
      />
      {!file && (
        <button
          className={'drop-zone' + (dragging ? ' drag' : '')}
          onClick={chooseButton}
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            choose(e.dataTransfer.files)
          }}
        >
          <span className="file-mark">
            <Icon>＋</Icon>
          </span>
          <b>{t('Выбрать CSV', 'Choose CSV')}</b>
          <span>
            {t('Или перетащи сюда файл с заголовками', 'Or drop a file with column headers here')}
          </span>
          {limits && (
            <small>
              {t('До', 'Up to')} {bytes(limits.bytes, lang)} · {number(limits.rows, lang)}{' '}
              {t('записей', 'records')} · {limits.columns} {t('столбцов', 'columns')}
            </small>
          )}
        </button>
      )}
      <p className="caption privacy">
        {t(
          'DAIL сохранит копию на этом компьютере после подтверждения. Исходный файл не изменится.',
          'Confirm to save a local copy. The original file stays unchanged.',
        )}
      </p>
      {file && (
        <div className="paper import-file">
          <div className="file-summary">
            <span className="file-mark">
              <Icon>▦</Icon>
            </span>
            <div>
              <h3>{file.name}</h3>
              <span className="caption">
                {bytes(file.size, lang)}
                {preview && ' · ' + dimensions(preview, lang)}
              </span>
            </div>
          </div>
          <div className="format-options">
            <label>
              {t('Кодировка', 'Encoding')}
              <select
                value={settings.encoding}
                disabled={reading || saving}
                onChange={(e) =>
                  void inspect(file, { ...settings, encoding: e.target.value as Settings['encoding'] })
                }
              >
                <option value="utf-8">UTF-8</option>
                <option value="windows-1251">Windows-1251</option>
              </select>
            </label>
            <label>
              {t('Разделитель', 'Delimiter')}
              <select
                value={settings.delimiter}
                disabled={reading || saving}
                onChange={(e) => void inspect(file, { ...settings, delimiter: e.target.value })}
              >
                <option value="auto">
                  {preview && settings.delimiter === 'auto'
                    ? t('Авто · ', 'Auto · ') + separator(preview.delimiter, t)
                    : t('Автоматически', 'Automatic')}
                </option>
                {[',', ';', '\t'].map((symbol) => (
                  <option key={symbol} value={symbol}>
                    {separator(symbol, t)}
                  </option>
                ))}
              </select>
            </label>
            <p className="caption">
              {t(
                'Если буквы нечитаемы, смени кодировку. Если столбцы слиплись, смени разделитель.',
                'Change encoding for unreadable letters or delimiter for merged columns.',
              )}
            </p>
          </div>
          {reading && (
            <div className="reading" role="status">
              <progress />
              {t('Читаю CSV по частям…', 'Reading CSV in batches…')}
              <button
                className="link"
                onClick={() => {
                  release()
                  setReading(false)
                  setFile(undefined)
                }}
              >
                {t('Отменить', 'Cancel')}
              </button>
            </div>
          )}
        </div>
      )}
      {error && (
        <Notice
          error={error}
          retry={
            file && !preview && error.code !== 'filename'
              ? () => void inspect(file, settings)
              : undefined
          }
        />
      )}
      {preview && (
        <form className="import-form" onSubmit={save}>
          <div className="paper preview">
            <Grid
              columns={preview.columns}
              rows={preview.sample}
              label={t(
                `Предпросмотр · ${preview.sample.length} из ${number(preview.rows, lang)}`,
                `Preview · ${preview.sample.length} of ${number(preview.rows, lang)}`,
              )}
            />
            {preview.singleColumn && (
              <label className="check notice">
                <input
                  type="checkbox"
                  checked={oneColumn}
                  onChange={(e) => confirmColumn(e.target.checked)}
                />
                {t(
                  'Подтверждаю, что в таблице должен быть один столбец.',
                  'I confirm that this table should have just one column.',
                )}
              </label>
            )}
          </div>
          <div className="paper save-area">
            {!scope && (
              <label>
                {t('Куда сохранить', 'Save to')}
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">{t('Новый проект', 'New project')}</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {library.items.error && !scope && (
              <Notice error={library.items.error} retry={library.items.refresh} />
            )}
            {target ? (
              <p>
                {t('В проекте', 'Project')} «{destination?.name}»{' '}
                {t(
                  'появится новая таблица. Остальные таблицы сохранятся.',
                  'will get a new table. Other tables stay intact.',
                )}
              </p>
            ) : (
              <ProjectForm value={fields} onChange={setFields} />
            )}
            <div className="actions">
              <button className="primary" type="submit" disabled={!canSave}>
                {saving ? t('Сохраняю…', 'Saving…') : t('Сохранить таблицу', 'Save table')}
                <Icon>→</Icon>
              </button>
              <button type="button" disabled={saving} onClick={leave}>
                {t('Отмена', 'Cancel')}
              </button>
            </div>
          </div>
        </form>
      )}
    </>
  )
}
