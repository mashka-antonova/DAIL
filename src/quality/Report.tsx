import { useEffect, useState } from 'react'
import { Icon, useDail } from '../ui.tsx'
import { post, problem, type Issue } from '../projects/api.ts'
import { Notice } from '../projects/shared.tsx'
import type { Run } from './types.ts'
import './report.css'

type Mode = 'external' | 'standard' | 'detailed'
type Format = 'html' | 'md'
const sections = [
  ['overview', 'Обзор', 'Overview'],
  ['columns', 'Столбцы', 'Columns'],
  ['missing', 'Пропуски', 'Missing values'],
  ['duplicates', 'Совпадения', 'Matches'],
  ['formats', 'Названия и форматы', 'Names and formats'],
  ['statistics', 'Статистика и аномалии', 'Statistics and anomalies'],
  ['rules', 'Правила', 'Rules'],
  ['charts', 'Распределения', 'Distributions'],
  ['findings', 'Находки', 'Findings'],
  ['decisions', 'Решения', 'Decisions'],
  ['guidance', 'Рекомендации и ограничения', 'Guidance and limitations'],
  ['protocol', 'Протокол запуска', 'Execution log'],
] as const

const all = sections.map(([id]) => id)
type Section = (typeof all)[number]
type FilePreview = { key: string; url: string; text: string }
type Props = { base: string; run: Run; onClose: () => void }

export function Report({ base, run, onClose }: Props) {
  // Opening a different audit must clear all previous sharing permissions.
  return <Editor key={run.id} base={base} run={run} onClose={onClose} />
}

function Editor({ base, run, onClose }: Props) {
  const {
    t,
    state: { lang, dark },
  } = useDail()
  const [picked, setPicked] = useState<Section[]>(all)
  const [mode, setMode] = useState<Mode>('external')
  const [format, setFormat] = useState<Format>('html')
  const [raw, setRaw] = useState(false)
  const [comments, setComments] = useState(false)
  const [ids, setIds] = useState('')
  const [distribution, setDistribution] = useState('')
  const [preview, setPreview] = useState<FilePreview>()
  const [error, setError] = useState<{ key: string; issue: Issue }>()
  const [attempt, retry] = useState(0)
  const records = ids.trim()
    ? ids
        .trim()
        .split(/[,;\s]+/)
        .map((x) => (/^\d+$/.test(x) ? Number(x) : NaN))
    : []
  const invalid =
    raw &&
    (records.length > 20 || records.some((n) => !Number.isInteger(n) || n < 1 || n > run.data.rows))
  const path = base + '/' + run.id + '/report'
  const body = JSON.stringify({
    mode,
    format,
    lang,
    theme: format === 'html' ? (dark ? 'dark' : 'light') : 'system',
    sections: picked,
    raw,
    comments,
    records: raw ? records : [],
    distribution: raw && distribution !== '' ? Number(distribution) : null,
  })
  const key = path + body + attempt
  const valid = picked.length > 0 && !invalid
  const file = valid && preview?.key === key ? preview : undefined
  const filename =
    'DAIL-quality-' +
    run.data.version.toLowerCase() +
    '-run-' +
    run.id.slice(0, 8) +
    '.' +
    lang +
    '.' +
    format
  const output = format === 'html' ? 'HTML' : 'Markdown'
  useEffect(() => {
    setPreview(undefined)
    setError(undefined)
    if (!valid) return
    let cancelled = false
    let url = ''
    const timer = window.setTimeout(async () => {
      try {
        const { text } = await post<{ text: string }>(path, JSON.parse(body))
        if (cancelled) return
        const type = (format === 'html' ? 'text/html' : 'text/markdown') + ';charset=utf-8'
        // A single blob backs preview and download. Editing an option revokes it.
        url = URL.createObjectURL(new Blob([text], { type }))
        setPreview({ key, url, text })
      } catch (reason) {
        if (!cancelled) setError({ key, issue: problem(reason) })
      }
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      if (url) URL.revokeObjectURL(url)
    }
  }, [body, format, key, path, valid])
  function chooseMode(value: Mode) {
    setRaw(false)
    setComments(false)
    setIds('')
    setDistribution('')
    setMode(value)
  }
  return (
    <section className="dq-report">
      <button className="link" onClick={onClose}>
        <Icon>←</Icon>
        {t('К аудиту', 'Back to audit')}
      </button>
      <div className="dq-report-header">
        <h2>{t('Отчёт о качестве данных', 'Data quality report')}</h2>
        <span className="caption">
          {t('Файл создаётся на этом компьютере', 'Generated locally on this computer')}
        </span>
      </div>
      <div className="dq-report-options">
        <div className="dq-report-row">
          <label>
            {t('Режим экспорта', 'Sharing mode')}
            <select value={mode} onChange={(e) => chooseMode(e.target.value as Mode)}>
              <option value="external">{t('Для внешней передачи', 'External sharing')}</option>
              <option value="standard">{t('Стандартный', 'Standard')}</option>
              <option value="detailed">{t('Подробный', 'Detailed')}</option>
            </select>
          </label>
          <label>
            {t('Формат файла', 'File format')}
            <select value={format} onChange={(e) => setFormat(e.target.value as Format)}>
              <option value="html">{t('HTML · отчёт с графиками', 'HTML · report with charts')}</option>
              <option value="md">{t('Markdown · протокол', 'Markdown · protocol')}</option>
            </select>
          </label>
          {file ? (
            <a href={file.url} download={filename} className="dq-export-file">
              {t('Скачать', 'Download')} {output} <Icon>↓</Icon>
            </a>
          ) : (
            <button disabled className="primary">
              {t('Скачать', 'Download')} {output} <Icon>↓</Icon>
            </button>
          )}
        </div>
        <p className="caption">
          {mode === 'external'
            ? t(
                'Вместо названий используются псевдонимы. Примеры, номера записей и комментарии исключены. Малые группы скрыты. Анонимность не гарантируется. Перед передачей проверь содержимое.',
                'Aliases replace column names. Examples, record numbers and notes are excluded. Small groups are hidden. Anonymity is not guaranteed. Review before sharing.',
              )
            : mode === 'standard'
              ? t(
                  'Включает названия, статистику и примеры номеров записей. Значения ячеек и комментарии исключены.',
                  'Includes names, statistics and sample record numbers. Cell examples and comments are excluded.',
                )
              : t(
                  'Для личной работы. Исходные данные и комментарии включаются только по твоему выбору.',
                  'For personal use. Original data and notes require your explicit selection.',
                )}
        </p>
        {mode === 'detailed' && (
          <div className="dq-report-fields">
            <label className="check">
              <input
                type="checkbox"
                checked={comments}
                onChange={(e) => setComments(e.target.checked)}
              />
              {t(
                'Добавить вопрос и комментарии в выбранные разделы',
                'Include the question and notes in selected sections',
              )}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={raw}
                onChange={(e) => {
                  setRaw(e.target.checked)
                  setIds('')
                  setDistribution('')
                }}
              />
              {t(
                'Включить примеры исходных значений и словари правил',
                'Include original value examples and rule dictionaries',
              )}
            </label>
            {raw && (
              <>
                <label>
                  {t(
                    'Номера записей через запятую · до 20, необязательно',
                    'Record numbers separated by commas · up to 20, optional',
                  )}
                  <input
                    maxLength={220}
                    value={ids}
                    onChange={(e) => setIds(e.target.value)}
                    aria-invalid={invalid}
                    placeholder="2, 4, 5"
                  />
                </label>
                <label>
                  {t(
                    'Полное распределение заполненных значений · до 5 000 категорий',
                    'Full non-missing distribution · up to 5,000 categories',
                  )}
                  <select value={distribution} onChange={(e) => setDistribution(e.target.value)}>
                    <option value="">{t('Не включать', 'Exclude')}</option>
                    {run.profiles.map((p, i) => (
                      <option key={i} value={i} disabled={p.distinct > 5000}>
                        {run.data.columns[i]} · {p.distinct}
                      </option>
                    ))}
                  </select>
                </label>
                {invalid && (
                  <p role="alert">
                    {t(
                      'Проверь номера и количество записей. Всего записей',
                      'Check the numbers and the record count. Total records',
                    )}{' '}
                    · {run.data.rows}
                  </p>
                )}
              </>
            )}
          </div>
        )}
        <details>
          <summary>
            {t('Разделы отчёта', 'Report sections')} · {picked.length} / {all.length}
          </summary>
          <div className="dq-report-sections">
            {sections.map(([id, ru, en]) => (
              <label key={id} className="check">
                <input
                  type="checkbox"
                  checked={picked.includes(id)}
                  onChange={() =>
                    setPicked((current) =>
                      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
                    )
                  }
                />
                {t(ru, en)}
              </label>
            ))}
            <button className="link" onClick={() => setPicked(picked.length === all.length ? [] : all)}>
              {picked.length === all.length
                ? t('Снять все отметки', 'Clear selection')
                : t('Выбрать всё', 'Select all')}
            </button>
          </div>
        </details>
        {!picked.length && (
          <p role="alert">{t('Выбери хотя бы один раздел.', 'Select at least one section.')}</p>
        )}
      </div>
      {valid && (
        <div className="dq-preview">
          <h3>
            {t('Предпросмотр', 'Preview')} · {output}
          </h3>
          {file ? (
            format === 'html' ? (
              <iframe
                key={file.url}
                sandbox=""
                title={t('Предпросмотр отчёта', 'Report preview')}
                src={file.url}
                referrerPolicy="no-referrer"
              />
            ) : (
              <pre tabIndex={0}>{file.text}</pre>
            )
          ) : error?.key === key ? (
            <Notice error={error.issue} retry={() => retry((n) => n + 1)} />
          ) : (
            <p className="caption" role="status">
              {t('Готовлю предпросмотр…', 'Preparing preview…')}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
