import { useState } from 'react'
import { type Overview, type Dataset, recordPath, get, when } from '../projects/api.ts'
import { useResource, navigate } from '../projects/library.ts'
import { Back, Notice, Loading } from '../projects/shared.tsx'
import { useDail } from '../ui.tsx'
import { Comparison } from './compare/Changes.tsx'
import type { History } from './compare/model.ts'

export function Compare({ project, data }: { project: Overview; data: Dataset }) {
  const { t } = useDail()
  const base = recordPath(project.id, data.id) + '/versions'
  const { value, error, refresh } = useResource<History>(base, (s) => get(base, s))
  const table = 'project/' + project.id + '/' + data.id
  return (
    <>
      <Back onClick={() => navigate(table)}>{t('К таблице', 'Back to table') + ' · ' + data.name}</Back>
      <div className="project-head">
        <div>
          <p className="minor">{project.name}</p>
          <h1>{t('Сравнение версий', 'Compare versions')}</h1>
        </div>
        <button className="outline" type="button" onClick={() => navigate(table + '/prepare')}>
          {t('Подготовка', 'Prepare')} →
        </button>
      </div>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : value ? (
        <Selector base={base} history={value} key={base} />
      ) : (
        <Loading />
      )}
    </>
  )
}

function Selector({ history, base }: { history: History; base: string }) {
  const { t, state } = useDail()
  const { versions, activeVersionId } = history
  const active = versions.find((v) => v.versionId === activeVersionId)
  const [before, pickBefore] = useState(
    active && active.sourceVersionId > 1 ? (active.parentId ?? 1) : 1,
  )
  const [after, pickAfter] = useState(activeVersionId === 1 ? versions[0]!.versionId : activeVersionId)
  const a = versions.find((v) => v.versionId === before)!
  const b = versions.find((v) => v.versionId === after)!
  const swap = () => {
    pickBefore(after)
    pickAfter(before)
  }
  const options = versions.map((v) => (
    <option key={v.versionId} value={v.versionId}>
      {v.version}
      {' · '}
      {when(v.createdAt, state.lang)}
    </option>
  ))
  return (
    <section className="qp vc">
      {versions.length > 1 ? (
        <div>
          <div className="vc-select">
            <label>
              {t('До', 'Before')}
              <select
                aria-label={t('До', 'Before')}
                value={before}
                onChange={(e) =>
                  Number(e.target.value) === after ? swap() : pickBefore(Number(e.target.value))
                }
              >
                {options}
              </select>
            </label>
            <button
              type="button"
              className="outline"
              aria-label={t('Поменять версии местами', 'Swap versions')}
              onClick={swap}
            >
              ⇄
            </button>
            <label>
              {t('После', 'After')}
              <select
                aria-label={t('После', 'After')}
                value={after}
                onChange={(e) =>
                  Number(e.target.value) === before ? swap() : pickAfter(Number(e.target.value))
                }
              >
                {options}
              </select>
            </label>
          </div>
          <p className="caption">
            {t('Сейчас открыта', 'Current version')} V{activeVersionId}.{' '}
            {t('Сравнение не меняет рабочую версию.', 'Comparing versions does not change it.')}
          </p>
        </div>
      ) : (
        <p className="caption">
          {t(
            'Доступен оригинал V1. После сохранения изменений здесь можно будет сравнить две версии.',
            'Only the original V1 is available. Save changes to compare two versions here.',
          )}
        </p>
      )}
      <Comparison key={before + '-' + after} a={a} b={b} base={base} />
    </section>
  )
}
