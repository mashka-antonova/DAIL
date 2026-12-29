import { useEffect, useRef, useState } from 'react'
import { Icon, useDail } from '../ui.tsx'
import {
  dimensions,
  discard,
  number,
  post,
  prepare,
  problem,
  recordPath,
  type Dataset,
  type Issue,
  type Overview,
  type Preview,
  type Settings,
} from './api.ts'
import { CsvFormat } from './CsvFormat.tsx'
import { navigate } from './library.ts'
import { Back, Grid, Notice, tableLabels, useCurrentScreen } from './shared.tsx'

type Check = {
  compatible: boolean
  ambiguous: boolean
  originalHeaders: boolean
  reordered: boolean
  missing: string[]
  extra: string[]
}

function Headers({ check }: { check: Check }) {
  const { t } = useDail()
  if (!check.compatible)
    return (
      <div className="notice" role="alert">
        {check.ambiguous ? (
          t(
            'Столбцы менялись именами. Вернись к V1 для загрузки файла с исходными заголовками.',
            'Column names were exchanged. Switch to V1 to load a file with the original headers.',
          )
        ) : (
          <div>
            <strong>{t('Столбцы не совпадают', 'Columns do not match')}</strong>
            {!!check.missing.length && (
              <p>
                {t('В CSV отсутствуют', 'Missing from CSV')} · {check.missing.join(', ')}
              </p>
            )}
            {!!check.extra.length && (
              <p>
                {t('Новые в CSV', 'New in CSV')} · {check.extra.join(', ')}
              </p>
            )}
            <p>
              {t(
                'Проверь заголовки и разделитель или добавь файл отдельной таблицей.',
                'Check the headers and delimiter, or import this as a separate table.',
              )}
            </p>
          </div>
        )}
      </div>
    )
  return (
    <p role="status">
      <strong>{t('Столбцы совпадают.', 'Columns match.')}</strong>{' '}
      {check.originalHeaders &&
        t(
          'Заголовки соответствуют V1. Сохраним названия рабочей версии. ',
          'Headers match V1. Working names will be kept. ',
        )}
      {check.reordered &&
        t(
          'DAIL расставит столбцы по названиям в прежнем порядке.',
          'DAIL will match columns by name and restore the previous order.',
        )}
    </p>
  )
}

export function RefreshTable({ project, data }: { project: Overview; data: Dataset }) {
  const {
    t,
    library,
    state: { lang },
  } = useDail()
  const current = useCurrentScreen()
  const table = 'project/' + project.id + '/' + data.id
  const path = recordPath(project.id, data.id) + '/versions/' + data.versionId + '/refresh'
  const [settings, configure] = useState<Settings>({ encoding: 'utf-8', delimiter: 'auto' })
  const [file, choose] = useState<File>()
  const [review, show] = useState<{ preview: Preview; check: Check }>()
  const [issue, warn] = useState<Issue>()
  const [confirmed, confirm] = useState(false)
  const [reading, read] = useState(false)
  const [saving, save] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  const token = useRef<string | null>(null)
  const leave = () => navigate(table)

  function release() {
    request.current?.abort()
    if (token.current) void discard(token.current)
    token.current = null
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
    warn(undefined)
    show(undefined)
    confirm(false)
    choose(selected)
    configure(format)
    read(true)
    const controller = new AbortController()
    const signal = controller.signal
    request.current = controller
    try {
      const preview = await prepare(selected, project.id, format, signal)
      if (signal.aborted) {
        void discard(preview.id)
        return
      }
      token.current = preview.id
      const check = await post<Check>(path + '/check', { token: preview.id, epoch: data.epoch }, signal)
      if (!signal.aborted) show({ preview, check })
    } catch (reason) {
      if (!signal.aborted) warn(problem(reason))
    } finally {
      if (!signal.aborted) read(false)
    }
  }

  async function publish() {
    if (saving || !review?.check.compatible || (review.preview.singleColumn && !confirmed)) return
    save(true)
    warn(undefined)
    token.current = null
    try {
      await post(path, {
        token: review.preview.id,
        epoch: data.epoch,
        oneColumn: confirmed,
        confirm: true,
      })
      library.items.refresh()
      if (current()) leave()
    } catch (reason) {
      if (!current()) {
        void discard(review.preview.id)
        library.items.refresh()
        return
      }
      const issue = problem(reason)
      if (issue.code === 'expired' || issue.code === 'version_changed') show(undefined)
      token.current = review.preview.id
      warn(issue)
      save(false)
    }
  }

  return (
    <>
      <Back disabled={saving} onClick={leave}>
        {tableLabels(project.datasets)(data) + ' · ' + data.version}
      </Back>
      <h1>{t('Обновить таблицу', 'Update table')}</h1>
      <p>
        {t(
          'Загрузи полную выгрузку. В новой версии будут только строки из этого CSV. Прежние версии и отчёты сохранятся.',
          'Upload a full export. Only rows from this CSV will appear in the new version. Earlier versions and reports stay available.',
        )}
      </p>
      <input
        type="file"
        accept=".csv,text/csv"
        ref={picker}
        style={{ display: 'none' }}
        aria-label={t('Новый CSV', 'New CSV')}
        disabled={saving}
        onChange={(event) => {
          const selected = event.target.files?.[0]
          event.target.value = ''
          if (selected) void inspect(selected, settings)
        }}
      />
      {!file ? (
        <button className="drop-zone" onClick={() => picker.current?.click()}>
          <span className="file-mark">
            <Icon>＋</Icon>
          </span>
          <b>{t('Выбрать CSV', 'Choose CSV')}</b>
          <span>
            {data.fileName} · {dimensions(data, lang)}
          </span>
        </button>
      ) : (
        <div className="paper import-file">
          <div className="grid-heading">
            <h3>{file.name}</h3>
            <button
              type="button"
              className="link"
              disabled={saving}
              onClick={() => picker.current?.click()}
            >
              {t('Выбрать другой CSV', 'Choose another CSV')}
            </button>
          </div>
          <CsvFormat
            settings={settings}
            preview={review?.preview}
            disabled={reading || saving}
            onChange={(v) => void inspect(file, v)}
          />
          {reading && (
            <div className="reading" role="status">
              <progress />
              {t('Проверяю файл и столбцы…', 'Checking file and columns…')}
            </div>
          )}
          {review && <Headers check={review.check} />}
        </div>
      )}
      {issue && (
        <Notice
          error={issue}
          retry={
            file && !review && issue.code !== 'version_changed'
              ? () => void inspect(file, settings)
              : undefined
          }
        />
      )}
      {review?.check.compatible && (
        <div className="paper save-area">
          <h2>
            {t('Записей', 'Records')} · {number(data.rows, lang)} → {number(review.preview.rows, lang)}
          </h2>
          <p className="caption">
            {t(
              'Очистка не повторится автоматически. Проверь примеры из нового файла ниже.',
              'Cleaning will not be reapplied automatically. Review the new file sample below.',
            )}
          </p>
          {review.preview.singleColumn && (
            <label className="check notice">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={saving}
                onChange={(e) => confirm(e.target.checked)}
              />
              {t('Подтверждаю один столбец.', 'This file has one column.')}
            </label>
          )}
          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={saving || (review.preview.singleColumn && !confirmed)}
              onClick={() => void publish()}
            >
              {saving ? t('Сохраняю…', 'Saving…') : t('Сохранить новую версию', 'Save new version')}
            </button>
            <button type="button" disabled={saving} onClick={leave}>
              {t('Отмена', 'Cancel')}
            </button>
          </div>
        </div>
      )}
      {review && (
        <div className="paper preview">
          <Grid
            columns={review.preview.columns}
            rows={review.preview.sample}
            label={t('Предпросмотр CSV', 'CSV preview')}
          />
        </div>
      )}
    </>
  )
}
