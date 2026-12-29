import { useDail } from '../ui.tsx'
import type { Dataset, Overview } from '../projects/api.ts'
import { navigate } from '../projects/library.ts'
import { Back, tableLabels } from '../projects/shared.tsx'
import { AnalysisMode, type Mode } from './AnalysisMode.tsx'
import { preferAssistant } from './open.ts'

export function Tabs({
  table,
  active,
}: {
  table: string
  active: 'table' | 'analysis' | 'dictionary'
}) {
  const { t } = useDail()
  const areas = [
    ['table', t('Таблица', 'Table')],
    ['quality', t('Качество данных', 'Data quality')],
    ['prepare', t('Подготовка', 'Preparation')],
    ['analysis', t('Анализ', 'Analysis')],
    ['dictionary', t('Словарь данных', 'Data dictionary')],
  ]
  return (
    <nav className="qa-tabs" aria-label={t('Работа с таблицей', 'Table workspace')}>
      {areas.map(([id, label]) => (
        <button
          type="button"
          key={id}
          aria-current={active === id ? 'page' : undefined}
          onClick={() => {
            if (active !== id) navigate(table + (id === 'table' ? '' : '/' + id))
          }}
        >
          {id === 'analysis' && (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M2 14V8m6 6V2m6 12V5"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </svg>
          )}
          {label}
        </button>
      ))}
    </nav>
  )
}

type Props = {
  data: Dataset
  project: Overview
  mode: Mode
  dialogId?: string
  savedVersion?: string
}

export function WorkspaceHeader({ data, project, mode, dialogId, savedVersion }: Props) {
  const { t, state } = useDail()
  const table = 'project/' + project.id + '/' + data.id
  const tableName = tableLabels(project.datasets)
  const ai = mode === 'ai'
  const historical = mode !== 'ai' && savedVersion && savedVersion !== String(data.versionId)

  // Keep the existing links to saved plans, manual results and project conversations.
  function switchTo(next: Mode, id = data.id) {
    const target = 'project/' + project.id + '/' + id
    if (next === 'study') navigate(target + '/study')
    else {
      preferAssistant(next === 'ai')
      navigate(target + '/analysis/' + (next === 'ai' ? dialogId || 'chat' : 'manual'))
    }
  }

  return (
    <>
      <Back onClick={() => navigate('project/' + project.id)}>
        {t('Обзор проекта', 'Project overview') + ' · ' + project.name}
      </Back>
      <div className="project-head qa-head">
        <div>
          <span className="minor">
            {ai
              ? t('Рабочие таблицы проекта', 'Working tables in the project') +
                ' · ' +
                project.datasets.length
              : historical
                ? t('Сохранённая версия', 'Saved version') + ' · V' + savedVersion
                : t('Одна таблица', 'Single table') +
                  ' · ' +
                  data.version +
                  ' · ' +
                  t('Записей', 'Records') +
                  ' · ' +
                  data.rows.toLocaleString(state.lang)}
          </span>
          <h1>{t('Анализ данных', 'Data analysis')}</h1>
        </div>
        {project.datasets.length > 1 ? (
          <label>
            {ai ? t('Основная таблица', 'Primary table') : t('Таблица для анализа', 'Table to analyze')}
            <select value={data.id} onChange={(e) => switchTo(mode, e.target.value)}>
              {project.datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {tableName(d)} · {historical && data.id === d.id ? 'V' + savedVersion : d.version}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <b>
            {data.name}
            {ai && ' · ' + data.version}
          </b>
        )}
      </div>
      <Tabs table={table} active="analysis" />
      <AnalysisMode
        mode={mode}
        choose={(next) => {
          if (next !== mode) switchTo(next)
        }}
      />
    </>
  )
}
