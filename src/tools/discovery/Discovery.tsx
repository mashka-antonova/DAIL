import { useState } from 'react'
import { post, number, type Dataset, type Overview } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Notice, tableLabels } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import { FindingCard } from './FindingCard.tsx'
import { followUp, type Results } from './model.ts'

type Props = {
  project: Overview
  data: Dataset
  ask: (question: string, data: Dataset) => void
  autoStart?: boolean
}

export function Discovery({ project, ask, autoStart = false }: Props) {
  const {
    t,
    state: { lang },
  } = useDail()
  const label = tableLabels(project.datasets)
  const [scope, setScope] = useState('')
  const [run, setRun] = useState(autoStart)
  const path = '/projects/' + project.id + '/tools/discovery'
  const { value, error, refresh } = useResource<Results>(run ? path + '/' + scope : '', (signal) =>
    post(path, scope ? { datasetId: scope } : {}, signal),
  )
  const busy = run && !value && !error
  const datasets = new Map(project.datasets.map((dataset) => [dataset.id, dataset]))
  const stale =
    value &&
    (value.sources.length !== (scope ? 1 : project.datasets.length) ||
      value.sources.some((s) => datasets.get(s.datasetId)?.versionId !== s.versionId))
  return (
    <div className="tool-stack">
      <section className="paper tool-card">
        <p>
          {t(
            'DAIL сравнит группы и месяцы, найдёт заметные различия в значениях и пропусках. Каждую таблицу проверит отдельно на компьютере.',
            'DAIL compares groups and months to find notable differences in values and missing data. Each table is checked separately on this computer.',
          )}
        </p>
        <div className="tool-actions discovery-controls">
          <label className="tool-field">
            {t('Где искать', 'Search in')}
            <select
              value={scope}
              disabled={busy}
              onChange={(event) => {
                setRun(false)
                setScope(event.target.value)
              }}
            >
              <option value="">{t('Все таблицы проекта', 'All project tables')}</option>
              {project.datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {label(d)} · {d.version}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="primary"
            disabled={busy || stale}
            onClick={() => (run ? refresh() : setRun(true))}
          >
            {busy
              ? t('Сравниваю…', 'Comparing…')
              : run
                ? t('Искать заново', 'Search again')
                : t('Найти закономерности', 'Find patterns')}
          </button>
        </div>
      </section>
      {busy && (
        <p className="caption" role="status">
          {t('Проверяю рабочие версии таблиц…', 'Checking active table versions…')}
        </p>
      )}
      {error && <Notice error={error} />}
      {stale && <Notice error={{ code: 'version_changed' }} />}
      {value && !stale && (
        <>
          <Coverage results={value} datasets={datasets} label={label} />
          {value.findings.map((item, index) => {
            const table = datasets.get(item.datasetId)!
            return (
              <FindingCard
                key={index}
                finding={item}
                source={label(table) + ' · ' + table.version}
                rank={index + 1}
                investigate={() => ask(followUp(item, lang, t), table)}
              />
            )
          })}
        </>
      )}
    </div>
  )
}

function Coverage({
  results,
  datasets,
  label,
}: {
  results: Results
  datasets: Map<string, Dataset>
  label: (data: Dataset) => string
}) {
  const {
    t,
    state: { lang },
  } = useDail()
  const n = (value: number) => number(value, lang)
  const matches = results.sources.reduce((sum, s) => sum + s.matches, 0)
  return (
    <section className="discovery-summary">
      <h2 aria-live="polite">
        {matches
          ? t('Находки', 'Findings') +
            ' · ' +
            n(results.findings.length) +
            (matches > results.findings.length ? t(' из ', ' of ') + n(matches) : '')
          : t('Явных различий пока не видно', 'No clear differences yet')}
      </h2>
      <p>
        {matches
          ? t(
              'Проверь эти гипотезы на других периодах. Сравнение групп само по себе не доказывает причину.',
              'Test these leads in other periods. Differences between groups alone do not prove causation.',
            )
          : t(
              'Проверь, есть ли хотя бы две группы по три записи и числовое поле или ещё одна категория. Небольшие различия в подборку не попадают.',
              'Look for at least two groups of three records and a numeric field or a second category. Small differences are omitted.',
            )}
      </p>
      <details className="discovery-method">
        <summary>
          {t('Что проверено', 'What was checked')} · {n(results.sources.length)}
        </summary>
        <p>
          {t(
            'По выборке до 2 048 строк из первых 32 подходящих полей выбираются до пяти группировок и пяти числовых полей, одна дата и до восьми полей с пропусками. Расчёты выполняются на всех строках рабочей версии. Крайние пробелы убираются при сравнении.',
            'Using up to 2,048 rows from the first 32 eligible columns, DAIL selects up to five groupings, five numeric fields, one date and eight fields with missing values. Calculations use the entire active version. Text is trimmed for comparison.',
          )}
        </p>
        <p>
          {t(
            'Порог для долей — 15 процентных пунктов, для средних — 15% от большего по модулю. Выше в списке крупные различия с хорошим охватом и согласованной проверкой.',
            'Thresholds are 15 percentage points for shares and 15% of the larger absolute mean for averages. Larger gaps with broad coverage and supporting checks rank higher.',
          )}
        </p>
        {results.sources.map((s) => {
          const table = datasets.get(s.datasetId)!
          return (
            <div key={s.datasetId}>
              <strong>
                {label(table)} · {table.version}
              </strong>
              <p>
                {t('Строк', 'Rows')} · {n(s.rows)} ·{' '}
                {t('Полей отобрано для просмотра', 'Fields screened')} · {n(s.examined)} /{' '}
                {n(table.columns.length)} · {t('Находок', 'Matches')} · {n(s.matches)}
              </p>
              <p className="caption">
                {s.used.length ? s.used.join(' · ') : t('Нет подходящих полей', 'No eligible fields')}
              </p>
            </div>
          )
        })}
      </details>
      {matches > 0 && (
        <p className="caption">
          {t(
            'Кнопка «Исследовать с ИИ» подготовит вопрос. Отправка только после подтверждения.',
            'Investigate with AI drafts a question. Nothing is sent until you confirm.',
          )}
        </p>
      )}
    </section>
  )
}
