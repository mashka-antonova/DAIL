import { when, type Overview } from '../../projects/api.ts'
import { Loading, tableLabels } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import type { History } from '../../versions/compare/model.ts'
import { initial, type Source } from './model.ts'

type Props = {
  project: Overview
  index: 1 | 2
  source: Source
  change: (source: Source) => void
  history?: History
}

export function SourcePicker({ project, index, source, change, history }: Props) {
  const { t, state } = useDail()
  const version = history?.versions.find((v) => v.versionId === source.versionId)
  const name = tableLabels(project.datasets)
  const select = (id: string) => {
    const data = project.datasets.find((d) => d.id === id)!
    change(initial(data, source.keys.length === 2))
  }
  const options = version?.columns.map((column, i) => (
    <option key={i} value={'c' + i}>
      {column}
    </option>
  ))

  return (
    <div className="rc-source">
      <label className="tool-field">
        {index === 1 ? t('Первая таблица', 'First table') : t('Вторая таблица', 'Second table')}
        <select value={source.datasetId} onChange={(e) => select(e.target.value)}>
          {project.datasets.map((data) => (
            <option key={data.id} value={data.id}>
              {name(data)}
            </option>
          ))}
        </select>
      </label>
      {history ? (
        <>
          <label className="tool-field">
            {t('Версия', 'Version')} {index}
            <select
              value={source.versionId}
              onChange={(e) => change({ ...source, versionId: Number(e.target.value) })}
            >
              {history.versions.map((v) => (
                <option key={v.versionId} value={v.versionId}>
                  {v.version} · {when(v.createdAt, state.lang)}
                </option>
              ))}
            </select>
          </label>
          {source.keys.map((key, i) => (
            <label key={i} className="tool-field">
              {i ? t('Дополнительный ключ', 'Additional key') : t('Ключ', 'Key')} {index}
              <select
                required
                value={key}
                onChange={(e) =>
                  change({
                    ...source,
                    keys: source.keys.map((k, j) => (i === j ? e.target.value : k)),
                  })
                }
              >
                <option value="">{t('Выбери столбец', 'Choose a column')}</option>
                {options}
              </select>
            </label>
          ))}
          <label className="tool-field">
            {t('Сумма', 'Amount')} {index}
            <select
              required
              value={source.amount}
              onChange={(e) => change({ ...source, amount: e.target.value })}
            >
              <option value="">{t('Выбери столбец', 'Choose a column')}</option>
              {options}
            </select>
          </label>
        </>
      ) : (
        <Loading />
      )}
    </div>
  )
}
