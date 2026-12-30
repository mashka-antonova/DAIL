import { post } from '../../projects/api.ts'
import { navigate, useResource } from '../../projects/library.ts'
import { Loading, Notice, tableLabels } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import { toolPath, toolsApi, type Scope } from '../routes.ts'
import { formula, type Metric, type Result } from './model.ts'
import { Scenarios } from './Scenarios.tsx'
import { Summary, Breakdown } from './Summary.tsx'

export function Review({ metric, quality, ...scope }: Scope & { metric: Metric; quality: boolean }) {
  const { project, data } = scope
  const { t } = useDail()
  const path = toolsApi(project) + '/' + metric.id + '/calculate'
  const { value, error, refresh } = useResource<Result>(path, (signal) =>
    post(path, { revision: metric.revision, epoch: data.epoch }, signal),
  )
  return (
    <div className="tool-stack">
      <div className="tool-actions">
        <button
          className="link"
          onClick={() => navigate(toolPath(project.id, data.id, quality ? 'impact' : 'verify'))}
        >
          {t('Выбрать другой показатель', 'Choose another metric')}
        </button>
        <button className="link" onClick={() => navigate(toolPath(project.id, data.id, 'metrics'))}>
          {t('Словарь бизнес-метрик', 'Business metrics')}
        </button>
      </div>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : !value ? (
        <Loading />
      ) : (
        <section className="paper tool-card metric-report">
          <h2>
            {metric.name}{' '}
            <span>
              · {t('ред.', 'rev.')} {metric.revision}
            </span>
          </h2>
          <p className="caption">
            {tableLabels(project.datasets)(data)} · {formula(metric.spec, data.columns, t)}
          </p>
          <Summary metric={metric} result={value} />
          <Scenarios {...scope} metric={metric} result={value} quality={quality} />
          <Breakdown metric={metric} result={value} />
          <div className="tool-actions">
            <button
              className="outline"
              onClick={() =>
                navigate(toolPath(project.id, data.id, quality ? 'verify' : 'impact', metric.id))
              }
            >
              {quality
                ? t('Проверить устойчивость', 'Test robustness')
                : t('Влияние качества данных', 'Data quality impact')}
            </button>
            <button
              className="link"
              onClick={() => navigate('project/' + project.id + '/' + data.id + '/quality')}
            >
              {t('К проверке качества', 'Open quality checks')} →
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
