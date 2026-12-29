import { useState } from 'react'
import { useDail } from '../ui.tsx'
import { Tabs } from '../analysis/Workspace.tsx'
import { DictionaryAgent } from '../analysis/DictionaryAgent.tsx'
import { Findings } from '../analysis/Findings.tsx'
import type { Result } from '../analysis/types.ts'
import { type Dataset, type Overview } from '../projects/api.ts'
import { navigate } from '../projects/library.ts'
import { Back, Loading, Notice, tableLabels } from '../projects/shared.tsx'
import { useEntries } from './dictionary/useEntries.ts'
import { FieldList } from './dictionary/FieldList.tsx'
import { GrainReport } from './dictionary/GrainReport.tsx'

export { GrainReport }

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
