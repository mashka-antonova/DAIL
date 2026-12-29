import { Ask } from '../assistant/Ask.tsx'
import { type Overview, type Dataset, recordPath, get } from '../projects/api.ts'
import { useResource, navigate } from '../projects/library.ts'
import { Back, Notice, Loading } from '../projects/shared.tsx'
import type { Run, Summary } from '../quality/types.ts'
import { useCopy } from './prepare/useCopy.ts'
import { Workspace } from './prepare/Workspace.tsx'

type Props = { project: Overview; data: Dataset; runId?: string }

export function Preparation({ project, data, runId }: Props) {
  const base = recordPath(project.id, data.id) + '/versions/' + data.versionId
  const table = 'project/' + project.id + '/' + data.id
  const { t, n } = useCopy()
  const audits = base + '/audits'
  const {
    value: run,
    error,
    refresh,
  } = useResource<Run | null>(audits + '/' + (runId ?? ''), async (signal) => {
    const history = await get<{ runs: Summary[] }>(audits, signal)
    const source = history.runs.find((r) => r.state === 'done' && (!runId || r.id === runId))
    return source ? get<Run>(audits + '/' + source.id, signal) : null
  })
  return (
    <div className="prep">
      <Back onClick={() => navigate(table)}>{t('К таблице', 'Back to table') + ' · ' + data.name}</Back>
      <div className="project-head">
        <div>
          <h1>{t('Подготовка', 'Preparation')}</h1>
          <p className="caption">
            {data.version} · {t('Записей', 'Records')} {n(data.rows)} · {t('Столбцов', 'Columns')}{' '}
            {n(data.columns.length)}
          </p>
        </div>
        <Ask section="preparation" auditId={run?.id} />
        <button type="button" className="outline" onClick={() => navigate(table + '/quality')}>
          {t('Качество данных', 'Data quality')}
        </button>
      </div>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : run === undefined ? (
        <Loading />
      ) : (
        <Workspace
          key={base + '/' + data.epoch + '/' + (run?.id ?? '')}
          data={data}
          base={base}
          table={table}
          run={run}
        />
      )}
    </div>
  )
}
