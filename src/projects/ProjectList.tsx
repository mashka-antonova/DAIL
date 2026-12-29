import { useState, type FormEvent } from 'react'
import { Artwork } from '../app/Artwork.tsx'
import { useDail, Icon } from '../ui.tsx'
import { type Summary, when, type Issue, post, problem } from './api.ts'
import { navigate } from './library.ts'
import { Notice, Loading, useCurrentScreen, Back, ProjectForm } from './shared.tsx'

export function NewProjectLink() {
  const { t } = useDail()
  return (
    <button className="outline new-project" onClick={() => navigate('new')}>
      <Icon>＋</Icon>
      {t('Новый проект', 'New project')}
    </button>
  )
}

function ProjectItem({ entry, index }: { entry: Summary; index: number }) {
  const { state, t } = useDail()
  return (
    <button className="entry" onClick={() => navigate('project/' + entry.id)}>
      <Artwork kind="thumb" dark={state.dark} pattern={index % 2 ? 'rings' : 'wave'} />
      <span>
        <span className="bold">{entry.name}</span>
        <span className="sub">
          {t('Таблиц', 'Tables')} · {entry.tableCount}
          {entry.description ? ' · ' + entry.description : ''}
        </span>
      </span>
      <time dateTime={entry.updatedAt}>{when(entry.updatedAt, state.lang)}</time>
      <Icon>↗</Icon>
    </button>
  )
}

export function Recent({ all = false }: { all?: boolean }) {
  const { library, t } = useDail()
  const { value, error, refresh } = library.items
  if (error) return <Notice error={error} retry={refresh} />
  if (!value) return <Loading />
  if (all && value.length === 0)
    return (
      <div className="empty-project">
        <h3>{t('Здесь будут твои проекты', 'Your projects will appear here')}</h3>
        <p>
          {t(
            'Можно создать пустой проект или начать с CSV и дать проекту имя перед сохранением.',
            'Create an empty project or start with a CSV and name the project before saving.',
          )}
        </p>
        <button className="outline" type="button" onClick={() => navigate('import')}>
          <Icon>＋</Icon>
          {t('Добавить данные', 'Add data')}
        </button>
      </div>
    )
  return (
    <>
      {value.slice(0, all ? undefined : 3).map((entry, index) => (
        <ProjectItem entry={entry} index={index} key={entry.id} />
      ))}
    </>
  )
}

export function CreateProject() {
  const { t, library } = useDail()
  const currentScreen = useCurrentScreen()
  const [fields, setFields] = useState({ name: '', description: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<Issue>()
  async function create(e: FormEvent) {
    e.preventDefault()
    if (saving || !fields.name.trim()) return
    setSaving(true)
    setError(undefined)
    try {
      const project = await post<{ projectId: string }>('/projects', fields)
      library.items.refresh()
      if (currentScreen()) navigate('project/' + project.projectId)
    } catch (err) {
      setError(problem(err))
      setSaving(false)
    }
  }
  return (
    <>
      <Back disabled={saving} onClick={() => navigate('projects')}>
        {t('Проекты', 'Projects')}
      </Back>
      <h1>{t('Новый проект', 'New project')}</h1>
      <form className="paper create-project" onSubmit={create}>
        <p>
          {t(
            'После создания проекта добавь один или несколько CSV.',
            'Once the project is saved you can add one or more CSV files.',
          )}
        </p>
        <ProjectForm value={fields} onChange={setFields} disabled={saving} />
        {error && <Notice error={error} />}
        <div className="actions">
          <button className="primary" disabled={saving || !fields.name.trim()}>
            {saving ? t('Сохраняю…', 'Saving…') : t('Создать проект', 'Create project')} <Icon>→</Icon>
          </button>
          <button type="button" disabled={saving} onClick={() => navigate('projects')}>
            {t('Отмена', 'Cancel')}
          </button>
        </div>
      </form>
    </>
  )
}
