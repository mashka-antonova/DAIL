import { Analysis } from '../analysis/Analysis.tsx'
import { AssistantHost } from '../assistant/Ask.tsx'
import { DictionaryPage } from '../assistant/DictionaryPage.tsx'
import { Study } from '../assistant/Study.tsx'
import { Quality } from '../quality/Quality.tsx'
import { useDail } from '../ui.tsx'
import { Compare } from '../versions/Compare.tsx'
import { Preparation } from '../versions/Preparation.tsx'
import { type Dataset, type Overview, get } from './api.ts'
import { ImportCsv } from './import/ImportCsv.tsx'
import { ImportDrafts } from './import/ImportDrafts.tsx'
import { useResource, navigate } from './library.ts'
import { SummaryView } from './Overview.tsx'
import { CreateProject, NewProjectLink, Recent } from './ProjectList.tsx'
import { RefreshTable } from './import/RefreshTable.tsx'
import { Back, Notice, Loading } from './shared.tsx'
import { TableView } from './TableView.tsx'
import { Tools, ChooseProject } from '../tools/Tools.tsx'

function Project({ id, table }: { id: string; table?: string }) {
  const { t, library } = useDail()
  const key = '/projects/' + id
  const { value, error, refresh } = useResource<Overview>(key, (signal) => get(key, signal))
  if (error)
    return (
      <>
        <Back onClick={() => navigate('projects')}>{t('Проекты', 'Projects')}</Back>
        <Notice error={error} retry={refresh} />
      </>
    )
  if (!value) return <Loading />
  const data = value.datasets.find((d) => d.id === table)
  if (library.screen === 'tools') return <Tools project={value} data={data ?? value.datasets[0]} />
  if (!data) return <SummaryView project={value} reload={refresh} />
  return (
    <AssistantHost data={data} key={data.id + '-' + data.epoch}>
      <TableSection project={value} data={data} reload={refresh} />
    </AssistantHost>
  )
}

function TableSection({
  project,
  data,
  reload,
}: {
  project: Overview
  data: Dataset
  reload: () => void
}) {
  const {
    library: { section, runId },
  } = useDail()
  switch (section) {
    case 'dictionary':
      return <DictionaryPage project={project} data={data} />
    case 'analysis':
      return <Analysis project={project} data={data} questionId={runId} />
    case 'quality':
      return <Quality project={project} data={data} />
    case 'prepare':
      return <Preparation project={project} data={data} runId={runId} />
    case 'compare':
      return <Compare project={project} data={data} />
    case 'refresh':
      return <RefreshTable project={project} data={data} />
    case 'study':
      return <Study project={project} data={data} taskId={runId} />
    default:
      return <TableView project={project} data={data} reload={reload} />
  }
}

export function ProjectArea() {
  const { library, send, t } = useDail()
  const { screen, id, table } = library
  return (
    <section className="library" key={library.path}>
      {screen === 'new' ? (
        <CreateProject />
      ) : screen === 'import' ? (
        <ImportCsv scope={id} />
      ) : screen === 'tools' && !id ? (
        <ChooseProject />
      ) : (screen === 'project' || screen === 'tools') && id ? (
        <Project id={id} table={table} />
      ) : (
        <>
          <Back onClick={() => send({ type: 'page', page: 'home' })}>{t('На главную', 'Home')}</Back>
          <div className="project-head">
            <h1>{t('Проекты', 'Projects')}</h1>
            <NewProjectLink />
          </div>
          <ImportDrafts />
          <div className="project-items">
            <Recent all />
          </div>
        </>
      )}
    </section>
  )
}
