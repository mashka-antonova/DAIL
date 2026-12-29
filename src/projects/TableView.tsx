import { memo, useState } from 'react'
import { openAnalysis } from '../analysis/open.ts'
import { Tabs } from '../analysis/Workspace.tsx'
import { Ask } from '../assistant/Ask.tsx'
import { useDail, Icon } from '../ui.tsx'
import { VersionTools } from '../versions/VersionTools.tsx'
import {
  type Overview,
  type Dataset,
  pageSize,
  recordPath,
  type DataPage,
  get,
  number,
  bytes,
  separator,
} from './api.ts'
import { useResource, navigate } from './library.ts'
import { Back, tableLabels, Notice, Grid, Loading } from './shared.tsx'

export function TableView({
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
  const [question, write] = useState('')
  const table = 'project/' + project.id + '/' + data.id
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
      <TableRows projectId={project.id} data={data} />
    </>
  )
}

// Page selection and loading are independent of the question above the table.
const TableRows = memo(function TableRows({ projectId, data }: { projectId: string; data: Dataset }) {
  const {
    state: { lang },
    t,
  } = useDail()
  const [page, setPage] = useState(1)
  const [input, setInput] = useState('1')
  const count = Math.max(1, Math.ceil(data.rows / pageSize))
  const path = recordPath(projectId, data.id)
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
  )
})
