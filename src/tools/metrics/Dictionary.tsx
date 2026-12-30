import { useState } from 'react'
import { openAnalysis } from '../../analysis/open.ts'
import { get, post, problem, when, type Issue } from '../../projects/api.ts'
import { navigate, useResource } from '../../projects/library.ts'
import { Loading, Notice, tableLabels } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import { toolPath, toolsApi, type Scope } from '../routes.ts'
import { Editor } from './Editor.tsx'
import { formula, type Metric } from './model.ts'
import { Review } from './Review.tsx'

type Mode = 'metrics' | 'verify' | 'impact'

export function Dictionary({ mode, selected, ...scope }: Scope & { mode: Mode; selected?: string }) {
  const { t } = useDail()
  const { project } = scope
  const path = toolsApi(project)
  const { value, error, refresh } = useResource<Metric[]>(path, (s) => get(path, s))
  const [editing, edit] = useState<Metric | 'new'>()
  const [search, find] = useState('')
  const label = tableLabels(project.datasets)
  const source = (m: Metric) => project.datasets.find((d) => d.id === m.datasetId)
  if (error) return <Notice error={error} retry={refresh} />
  if (!value) return <Loading />
  const chosen = value.find((m) => m.id === selected)
  if (editing)
    return (
      <Editor
        project={project}
        data={editing === 'new' ? scope.data : source(editing)!}
        metric={editing === 'new' ? undefined : editing}
        cancel={() => edit(undefined)}
        saved={(saved) => {
          edit(undefined)
          refresh()
          if (mode !== 'metrics') navigate(toolPath(project.id, saved.datasetId, mode, saved.id))
        }}
      />
    )
  if (selected && (!chosen || !source(chosen))) return <Notice error={{ code: 'metric_changed' }} />
  if (chosen && mode !== 'metrics')
    return (
      <Review project={project} data={source(chosen)!} metric={chosen} quality={mode === 'impact'} />
    )
  const visible = value.filter(
    (m) =>
      source(m) &&
      (m.name + ' ' + m.description + ' ' + source(m)!.name)
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  )
  return (
    <div className="tool-stack">
      <div className="grid-heading">
        <p className="caption">
          {mode === 'metrics'
            ? t(
                'Правила действуют во всём проекте. Сохранение не запускает расчёт.',
                'These rules apply across this project. Saving does not run calculations.',
              )
            : mode === 'verify'
              ? t(
                  'Выбери показатель, чтобы проверить, что может изменить итог и первое место.',
                  'Choose a metric to check what could change the result and the leading group.',
                )
              : t(
                  'Выбери показатель для проверки влияния пропусков, повторов и пробелов.',
                  'Choose a metric to assess missing values, duplicates and extra spaces.',
                )}
        </p>
        <button type="button" className="primary" onClick={() => edit('new')}>
          {t('Добавить показатель', 'Add metric')}
        </button>
      </div>
      {!value.length ? (
        <section className="paper tool-card">
          <h2>{t('С чего начать', 'Get started')}</h2>
          <p>
            {t(
              'Для выручки выбери сумму по столбцу продаж. Можно вычесть скидку, оставить только оплаченные заказы и сравнить регионы.',
              'For revenue, sum your sales column. Subtract discounts, filter for paid orders and compare regions if needed.',
            )}
          </p>
        </section>
      ) : (
        <>
          {value.length > 3 && (
            <input
              type="search"
              aria-label={t('Поиск показателей', 'Search metrics')}
              placeholder={t('Название, таблица или описание', 'Name, table or description')}
              value={search}
              onChange={(e) => find(e.target.value)}
            />
          )}
          {!visible.length && <p>{t('Совпадений нет.', 'No matches.')}</p>}
          {visible.map((metric) => {
            const data = source(metric)!
            return mode === 'metrics' ? (
              <Entry
                key={metric.id}
                project={project}
                data={data}
                metric={metric}
                edit={() => edit(metric)}
                refresh={refresh}
              />
            ) : (
              <section className="paper tool-card" key={metric.id}>
                <h2>{metric.name}</h2>
                <p>
                  {label(data)} · {data.version} · {formula(metric.spec, data.columns, t)}
                </p>
                <div className="tool-actions">
                  <button
                    className="outline"
                    type="button"
                    onClick={() => navigate(toolPath(project.id, data.id, mode, metric.id))}
                  >
                    {t('Проверить', 'Check')} →
                  </button>
                </div>
              </section>
            )
          })}
        </>
      )}
    </div>
  )
}

function Entry({
  project,
  data,
  metric,
  edit,
  refresh,
}: Scope & { metric: Metric; edit: () => void; refresh: () => void }) {
  const {
    t,
    state: { lang },
  } = useDail()
  const [confirm, remove] = useState(false)
  const [busy, wait] = useState(false)
  const [error, warn] = useState<Issue>()
  const [history, show] = useState(false)
  const base = toolsApi(project) + '/' + metric.id
  const revisions = useResource<Metric[]>(history ? base : '', (signal) =>
    get(base + '/history', signal),
  )
  async function erase() {
    if (busy) return
    wait(true)
    try {
      await post(base + '/delete', { revision: metric.revision })
      refresh()
    } catch (e) {
      warn(problem(e))
    } finally {
      wait(false)
    }
  }
  return (
    <section className="paper tool-card">
      <div className="grid-heading">
        <h2>
          {metric.name}
          {metric.unit && <span> · {metric.unit}</span>}
        </h2>
        <span className="caption">
          {tableLabels(project.datasets)(data)} · {data.version} · {t('ред.', 'rev.')} {metric.revision}
        </span>
      </div>
      {metric.description && <p>{metric.description}</p>}
      <div className="metric-rule">
        <strong>{formula(metric.spec, data.columns, t)}</strong>
        <p className="caption">
          {metric.share
            ? t(
                'Для ИИ после подтверждения. Правила со скрытыми полями или личными данными могут быть исключены.',
                'Available to AI after confirmation. Rules with hidden fields or personal data may be omitted.',
              )
            : t('Только на компьютере', 'Local only')}
        </p>
      </div>
      <div className="tool-actions">
        <button
          type="button"
          className="outline"
          onClick={() => navigate(toolPath(project.id, data.id, 'verify', metric.id))}
        >
          {t('Рассчитать и проверить', 'Calculate and test')}
        </button>
        {metric.share && (
          <button
            type="button"
            className="link"
            onClick={() =>
              openAnalysis(
                'project/' + project.id + '/' + data.id,
                t('Рассчитай показатель «', 'Calculate the metric “') +
                  metric.name +
                  t(
                    '» по правилу проекта. Объясни результат и проверь ограничения.',
                    '” using the project rule. Explain the result and check the limitations.',
                  ),
                'chat',
              )
            }
          >
            {t('Спросить ИИ', 'Ask AI')}
          </button>
        )}
        <button type="button" className="link" onClick={edit}>
          {t('Изменить', 'Edit')}
        </button>
        <button type="button" className="link" aria-expanded={history} onClick={() => show(!history)}>
          {t('История правила', 'Rule history')}
        </button>
        <button type="button" className="pm-remove" onClick={() => remove(true)}>
          {t('Удалить', 'Delete')}
        </button>
      </div>
      {history &&
        (revisions.error ? (
          <Notice error={revisions.error} retry={revisions.refresh} />
        ) : !revisions.value ? (
          <Loading />
        ) : (
          <div className="tool-stack">
            {revisions.value.map((m) => (
              <div key={m.revision}>
                <strong>
                  {m.name} · {t('ред.', 'rev.')} {m.revision} · V{m.versionId} · {when(m.time, lang)}
                </strong>
                <p>
                  {formula(
                    m.spec,
                    data.columns.map((name, i) => m.labels?.['c' + i] ?? name),
                    t,
                  )}{' '}
                  {m.unit}
                </p>
                <p className="caption">{m.description}</p>
              </div>
            ))}
          </div>
        ))}
      {confirm && (
        <div className="notice" role="alert">
          <p>
            {t(
              'Удалить правило и все его редакции? Сохранённые ответы и таблицы останутся.',
              'Delete this rule and all revisions? Saved answers and tables will remain.',
            )}
          </p>
          <div className="tool-actions">
            <button type="button" disabled={busy} className="outline" onClick={erase}>
              {t('Удалить правило', 'Delete rule')}
            </button>
            <button type="button" className="link" disabled={busy} onClick={() => remove(false)}>
              {t('Отмена', 'Cancel')}
            </button>
          </div>
          {error && <Notice error={error} />}
        </div>
      )}
    </section>
  )
}
