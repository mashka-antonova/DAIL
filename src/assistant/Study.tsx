import { Icon, useDail } from '../ui.tsx'
import { recordPath, type Dataset, type Overview } from '../projects/api.ts'
import { navigate } from '../projects/library.ts'
import { Notice } from '../projects/shared.tsx'
import { Tasks } from './study/Tasks.tsx'
import { Investigation } from './study/Investigation.tsx'

import { WorkspaceHeader } from '../analysis/Workspace.tsx'

type Props = { project: Overview; data: Dataset; taskId?: string }

export function Study({ data, project, taskId }: Props) {
  const { t, library } = useDail()
  const table = 'project/' + project.id + '/' + data.id
  const version = library.version
  const valid =
    (!taskId || /^[a-f0-9]{32}$/.test(taskId)) && (!version || /^[1-9]\d{0,8}$/.test(version))
  const base =
    recordPath(project.id, data.id) + '/versions/' + (version || data.versionId) + '/investigations'
  return (
    <>
      <WorkspaceHeader data={data} project={project} mode="study" savedVersion={version} />
      <div className="is-work">
        {taskId && (
          <div className="inline">
            <button className="link" onClick={() => navigate(table + '/study')}>
              <Icon>◷</Icon>
              {t('Все задачи', 'All tasks')}
            </button>
          </div>
        )}
        {!valid ? (
          <Notice error={{ code: 'not_found' }} />
        ) : taskId ? (
          <Investigation
            key={base + '/' + taskId}
            data={data}
            table={table}
            path={base + '/' + taskId}
          />
        ) : (
          <Tasks data={data} table={table} path={base} />
        )}
      </div>
    </>
  )
}
