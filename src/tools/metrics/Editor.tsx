import { useState } from 'react'
import { post, problem, type Issue } from '../../projects/api.ts'
import { Notice } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import { toolsApi, type Scope } from '../routes.ts'
import { Fields, Source, specFor } from './Fields.tsx'
import { formula, percent, type Metric } from './model.ts'

type Props = Scope & { metric?: Metric; cancel: () => void; saved: (entry: Metric) => void }

export function Editor({ project, data, metric, cancel, saved }: Props) {
  const { t } = useDail()
  const [name, setName] = useState(metric?.name ?? '')
  const [unit, setUnit] = useState(metric?.unit ?? '')
  const [description, describe] = useState(metric?.description ?? '')
  const [share, setShare] = useState(metric?.share ?? true)
  const [table, choose] = useState(data)
  const [spec, change] = useState(metric?.spec ?? specFor('sum'))
  const [busy, wait] = useState(false)
  const [error, warn] = useState<Issue>()
  const isPercent = percent(spec.kind)
  const formulaUnits = isPercent ? '%' : unit
  const valid = name.trim() && (spec.kind !== 'share' || spec.match?.trim())
  async function submit() {
    if (!valid || busy) return
    wait(true)
    warn(undefined)
    try {
      const path = toolsApi(project) + (metric ? '/' + metric.id + '/edit' : '')
      saved(
        await post<Metric>(path, {
          name,
          unit: formulaUnits,
          description,
          share,
          spec,
          datasetId: table.id,
          epoch: table.epoch,
          revision: metric?.revision ?? 0,
        }),
      )
    } catch (e) {
      warn(problem(e))
    } finally {
      wait(false)
    }
  }
  return (
    <form
      className="paper tool-card"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <h2>{metric ? t('Изменить показатель', 'Edit metric') : t('Новый показатель', 'New metric')}</h2>
      <div className="tool-fields">
        <label>
          {t('Название показателя', 'Metric name')}
          <input
            autoFocus
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('Например, Чистая выручка', 'For example, Net sales')}
          />
        </label>
        <Source
          project={project}
          data={table}
          disabled={!!metric}
          choose={(id) => {
            choose(project.datasets.find((d) => d.id === id)!)
            change(specFor('sum'))
          }}
        />
        <label>
          {t('Единица измерения', 'Unit')}
          <input
            value={formulaUnits}
            disabled={isPercent}
            maxLength={24}
            placeholder={t('Например, ₽', 'For example, USD')}
            onChange={(e) => setUnit(e.target.value)}
          />
        </label>
      </div>
      <Fields data={table} spec={spec} change={change} />
      <div className="metric-rule">
        <strong>{formula(spec, table.columns, t)}</strong>
        <p className="caption">
          {spec.kind === 'count'
            ? t(
                'Каждая строка после отбора считается один раз.',
                'Each row after filtering counts once.',
              )
            : t(
                'Строки с пустыми или неподходящими значениями в формуле будут показаны отдельно.',
                'Rows with missing or invalid formula inputs will be reported separately.',
              )}
        </p>
      </div>
      <label>
        {t('Смысл показателя', 'Business meaning')}
        <textarea
          rows={2}
          maxLength={600}
          value={description}
          onChange={(e) => describe(e.target.value)}
          placeholder={t(
            'Как понимать показатель. Для отбора строк задай условия выше.',
            'Describe the metric. Use conditions above to filter rows.',
          )}
        />
      </label>
      <label className="check">
        <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
        {t(
          'Учитывать в вопросах к ИИ. Название, описание, формула и условия попадут в запрос после подтверждения.',
          'Use for AI questions. Name, description, formula and filters are sent only after confirmation.',
        )}
      </label>
      {error &&
        (error.code === 'invalid' ? (
          <p className="notice" role="alert">
            {t(
              'Проверь поля и условия. Для сравнений больше или меньше нужно число.',
              'Check fields and filters. Greater or less comparisons need a number.',
            )}
          </p>
        ) : (
          <Notice error={error} />
        ))}
      <div className="tool-actions">
        <button className="primary" type="submit" disabled={!valid || busy}>
          {metric
            ? t('Сохранить новую редакцию', 'Save revision')
            : t('Сохранить показатель', 'Save metric')}
        </button>
        <button className="outline" type="button" disabled={busy} onClick={cancel}>
          {t('Отмена', 'Cancel')}
        </button>
      </div>
    </form>
  )
}
