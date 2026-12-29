import { useDail } from '../ui.tsx'
import type { Dataset, Overview } from '../projects/api.ts'
import { Manual } from './manual/Manual.tsx'
import { Analyst } from './chat/Analyst.tsx'
import { withAssistant } from './open.ts'
import { WorkspaceHeader } from './Workspace.tsx'

type Props = { data: Dataset; project: Overview; questionId?: string }

export function Analysis({ data, project, questionId }: Props) {
  const { library } = useDail()
  const table = 'project/' + project.id + '/' + data.id
  const dialogId = questionId?.match(/^d[a-f0-9]{32}$/)?.[0]
  const ai = questionId ? !!dialogId || questionId === 'chat' : withAssistant()
  return (
    <>
      <WorkspaceHeader
        data={data}
        project={project}
        dialogId={dialogId}
        mode={ai ? 'ai' : 'manual'}
        savedVersion={library.version}
      />
      {ai ? (
        <Analyst data={data} project={project} table={table} dialogId={dialogId} />
      ) : (
        <Manual
          data={data}
          project={project}
          questionId={questionId === 'manual' ? undefined : questionId}
        />
      )}
    </>
  )
}
