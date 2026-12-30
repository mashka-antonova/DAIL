import { useState } from 'react'
import { numberFormats } from '../../analysis/formatNumbers.ts'
import { get, post, recordPath } from '../../projects/api.ts'
import { navigate, useResource } from '../../projects/library.ts'
import { Loading, Notice } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import type { History } from '../../versions/compare/model.ts'
import { toolPath, toolsApi, type Scope } from '../routes.ts'
import { Source } from './Fields.tsx'
import { Drivers } from './Drivers.tsx'
import { formula, type Metric, type Result } from './model.ts'
import { Breakdown, Summary } from './Summary.tsx'

type Comparison = {
  previous: number
  rowsBefore: number
  sameUpload: boolean
  missing: { index: number; before: number; after: number; delta: number | null }[]
  results: { metric: Metric; result: Result }[]
}

export function Changes({ project, data }: Scope) {
  const { t } = useDail()
  const path = recordPath(project.id, data.id) + '/versions'
  const { value, error, refresh } = useResource<History>(path, (s) => get(path, s))
  const [picked, select] = useState<number>()
  const [run, start] = useState<number>()
  const versions = value?.versions.filter((v) => v.versionId !== data.versionId) ?? []
  const previous = picked ?? data.parentId ?? versions[0]?.versionId
  const area = 'project/' + project.id + '/' + data.id
  return (
    <div className="tool-stack">
      <section className="paper tool-card">
        <div className="tool-fields">
          <Source
            project={project}
            data={data}
            choose={(id) => navigate(toolPath(project.id, id, 'changes'))}
          />
          {versions.length > 0 && (
            <label>
              {t('С чем сравнить', 'Compare against')}
              <select
                value={previous}
                onChange={(e) => {
                  select(Number(e.target.value))
                  start(undefined)
                }}
              >
                {versions.map((v) => (
                  <option key={v.versionId} value={v.versionId}>
                    {v.version} · {v.rows} {t('строк', 'rows')}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {error ? (
          <Notice error={error} retry={refresh} />
        ) : !value ? (
          <Loading />
        ) : !versions.length ? (
          <div className="tool-actions">
            <p>
              {t(
                'У этой таблицы пока одна версия. Загрузи полную свежую выгрузку.',
                'There is only one version of this table. Import a fresh full export.',
              )}
            </p>
            <button className="outline" onClick={() => navigate(area + '/refresh')}>
              {t('Обновить таблицу', 'Update table')}
            </button>
          </div>
        ) : (
          <div className="tool-actions">
            <button
              type="button"
              className="primary"
              disabled={run === previous}
              onClick={() => start(previous)}
            >
              {t('Сравнить показатели', 'Compare metrics')} · V{previous} → {data.version}
            </button>
            <button className="link" onClick={() => navigate(area + '/compare')}>
              {t('Сравнить сами таблицы', 'Compare tables')}
            </button>
          </div>
        )}
        <p className="caption">
          {t(
            'Обе версии считаем по текущим формулам словаря. Пропуски проверим во всех столбцах.',
            'Both versions use the current metric definitions. Every column is checked for blanks.',
          )}
        </p>
      </section>
      {run && <ComparisonReport key={run} project={project} data={data} previous={run} />}
    </div>
  )
}

function ComparisonReport({ project, data, previous }: Scope & { previous: number }) {
  const {
    t,
    state: { lang },
  } = useDail()
  const { integer, metric: format } = numberFormats(lang)
  const path = toolsApi(project) + '/changes'
  const { value, error, refresh } = useResource<Comparison>(path, (signal) =>
    post(path, { previous, datasetId: data.id, epoch: data.epoch }, signal),
  )
  if (error) return <Notice error={error} retry={refresh} />
  if (!value) return <p role="status">{t('Сравниваю версии…', 'Comparing versions…')}</p>
  const { results, missing, rowsBefore, sameUpload } = value
  const delta = data.rows - rowsBefore
  const moved = results.filter((item) => item.result.delta !== 0 && item.result.delta !== null)
  const incomplete = results.filter((item) => item.result.delta === null)
  const ranked = results
    .slice()
    .sort((a, b) => Math.abs(b.result.relative ?? 0) - Math.abs(a.result.relative ?? 0))
  return (
    <>
      <section className="paper tool-card metric-change-summary">
        <h2>
          {t('Изменения', 'Changes')} · V{previous} → {data.version}
        </h2>
        <p>
          {t('Строк', 'Rows')} · {integer(rowsBefore)} → {integer(data.rows)} ({delta > 0 ? '+' : ''}
          {integer(delta)})
        </p>
        {results.length > 0 ? (
          <p>
            {t('Изменились показатели', 'Metrics changed')} · {moved.length} {t('из', 'of')}{' '}
            {results.length}
            {incomplete.length > 0 &&
              ' · ' + t('Недостаточно данных', 'Missing comparison') + ' ' + incomplete.length}
          </p>
        ) : (
          <p>
            {t(
              'Для этой таблицы пока нет формул. Добавь показатель в словарь и сравни версии ещё раз.',
              'No formulas for this table yet. Add a metric to the dictionary and compare again.',
            )}
          </p>
        )}
        <p className="caption">
          {sameUpload
            ? t(
                'Одна выгрузка. Изменения могут быть связаны с подготовкой.',
                'Same upload. Changes may reflect preparation.',
              )
            : t(
                'Разные выгрузки. Сверь периоды и полноту файлов. Старая очистка автоматически не повторяется.',
                'Different uploads. Check dates and coverage. Cleaning is not reapplied automatically.',
              )}
        </p>
        <details>
          <summary>
            {t('Столбцы с изменениями пропусков', 'Columns with changes in blanks')} · {missing.length}
          </summary>
          <p className="caption">
            {t(
              'Учитываем пустые ячейки и пробелы. Доля от всех строк версии.',
              'Includes empty and whitespace-only cells, relative to all rows in the version.',
            )}
          </p>
          {missing.length > 0 && (
            <div className="tool-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t('Столбец', 'Column')}</th>
                    <th className="tool-number">V{previous}</th>
                    <th className="tool-number">{data.version}</th>
                    <th className="tool-number">{t('Разница, п. п.', 'Change, pp')}</th>
                  </tr>
                </thead>
                <tbody>
                  {missing.map((row) => (
                    <tr key={row.index}>
                      <td>{data.columns[row.index]}</td>
                      <td className="tool-number">{integer(row.before)}</td>
                      <td className="tool-number">{integer(row.after)}</td>
                      <td className="tool-number">{format(row.delta, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </details>
        <div className="tool-actions">
          <button className="link" onClick={() => navigate(toolPath(project.id, data.id, 'metrics'))}>
            {t('Словарь бизнес-метрик', 'Business metrics')} →
          </button>
        </div>
      </section>
      {ranked.map(({ metric, result }) => (
        <section className="paper tool-card" key={metric.id}>
          <h2>
            {metric.name}{' '}
            <span>
              · {t('ред.', 'rev.')} {metric.revision}
            </span>
          </h2>
          <p className="caption">{formula(metric.spec, data.columns, t)}</p>
          <Summary metric={metric} result={result} />
          <Drivers metric={metric} result={result} />
          <Breakdown metric={metric} result={result} />
          <div className="tool-actions">
            <button
              className="outline"
              onClick={() => navigate(toolPath(project.id, data.id, 'impact', metric.id))}
            >
              {t('Проверить влияние качества', 'Check quality impact')}
            </button>
          </div>
        </section>
      ))}
    </>
  )
}
