import { useState } from 'react'
import { get, recordPath, type DataPage } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Grid, Loading, Notice } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import type { Scope } from '../routes.ts'

export function Examples({ project, data, examples }: Scope & { examples: number[] }) {
  const { t } = useDail()
  const [row, select] = useState<number>()
  const path = row
    ? recordPath(project.id, data.id) +
      '/versions/' +
      data.versionId +
      '/rows?offset=' +
      (row - 1) +
      '&limit=1'
    : ''
  const { value, error, refresh } = useResource<DataPage>(path, (s) => get(path, s))
  if (!examples.length) return null
  return (
    <div className="metric-examples">
      <div className="tool-actions">
        <span className="caption">{t('Примеры строк', 'Sample rows')}</span>
        {examples.map((id) => (
          <button
            type="button"
            key={id}
            className="link"
            aria-expanded={id === row}
            onClick={() => select(row === id ? undefined : id)}
          >
            № {id}
          </button>
        ))}
      </div>
      {row &&
        (error ? (
          <Notice error={error} retry={refresh} />
        ) : value ? (
          <Grid
            key={row}
            columns={value.columns}
            rows={value.rows}
            offset={value.offset}
            label={data.version + ' · № ' + row}
          />
        ) : (
          <Loading />
        ))}
    </div>
  )
}
