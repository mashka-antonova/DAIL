import { openAnalysis } from '../analysis/open.ts'
import type { T } from '../core/demo.ts'
import type { Dataset, Overview } from '../projects/api.ts'
import { navigate } from '../projects/library.ts'
import { Back, Loading, Notice } from '../projects/shared.tsx'
import { useDail } from '../ui.tsx'
import { Discovery } from './discovery/Discovery.tsx'
import { Changes } from './metrics/Changes.tsx'
import { Dictionary } from './metrics/Dictionary.tsx'
import { Reconcile } from './reconcile/Reconcile.tsx'
import { type Tool, toolPath } from './routes.ts'

function catalog(t: T) {
  return {
    discovery: [
      t('Найти закономерности', 'Find patterns'),
      t(
        'Просмотреть таблицы проекта и выделить заметные различия между группами.',
        'Scan project tables for meaningful differences between groups.',
      ),
      'M3 19V5m0 14h18M6 14l4-5 4 3 6-8M17 4h3v3',
    ],
    changes: [
      t('Что изменилось?', 'What changed?'),
      t(
        'Сравнить две версии по одной формуле и найти группы с наибольшим изменением.',
        'Compare two versions using one formula and find the biggest shifts.',
      ),
      'M3 7h17m-4-4 4 4-4 4M21 17H4l4 4m-4-4 4-4',
    ],
    reconcile: [
      t('Найти расхождения', 'Reconcile totals'),
      t(
        'Сопоставить две выгрузки по ключу и найти записи, из-за которых суммы расходятся.',
        'Match two reports by key and trace mismatched totals back to records.',
      ),
      'M4 4h11v13H4zM9 17v3h11V8h-5M7 8h5M7 12h3',
    ],
    metrics: [
      t('Словарь бизнес-метрик', 'Business metrics'),
      t(
        'Задать формулы и условия, которые DAIL будет учитывать в расчётах и вопросах к ИИ.',
        'Define formulas and filters for calculations and AI questions.',
      ),
      'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
    ],
    verify: [
      t('Проверить устойчивость', 'Test robustness'),
      t(
        'Узнать, меняется ли результат или лидер при других допущениях.',
        'See if the result or leader changes under different assumptions.',
      ),
      'M12 3 4 6v5q0 6 8 10 8-4 8-10V6zM8 11l3 3 5-5',
    ],
    impact: [
      t('Влияние качества данных', 'Data quality impact'),
      t(
        'Оценить, как пропуски и повторы влияют на показатель, и открыть спорные строки.',
        'Measure the effect of missing values and duplicates and inspect affected records.',
      ),
      'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0M10 6v5m0 3v.1',
    ],
  } satisfies Record<Tool, string[]>
}

export function ChooseProject() {
  const {
    t,
    library: { items },
  } = useDail()
  return (
    <>
      <h1>{t('Инструменты аналитика', 'Analyst tools')}</h1>
      <p>
        {t(
          'Выбери проект для работы с его таблицами и показателями.',
          'Choose a project to work with its tables and metrics.',
        )}
      </p>
      {items.error ? (
        <Notice error={items.error} retry={items.refresh} />
      ) : !items.value ? (
        <Loading />
      ) : (
        <div className="paper tool-card">
          {items.value.map((p) => (
            <button className="tool-project" key={p.id} onClick={() => navigate(toolPath(p.id))}>
              <b>{p.name}</b>
              <span>
                {t('Таблиц', 'Tables')} · {p.tableCount}
              </span>
              <span aria-hidden="true">→</span>
            </button>
          ))}
          <button className="outline" onClick={() => navigate('import')}>
            {t('Добавить данные', 'Add data')}
          </button>
        </div>
      )}
    </>
  )
}

export function Tools({ project, data }: { project: Overview; data?: Dataset }) {
  const { t, library } = useDail()
  const tools = catalog(t)
  const tool = (Object.keys(tools) as Tool[]).find((k) => k === library.section)
  const title = t('Инструменты аналитика', 'Analyst tools')
  const ask = (question: string, source: Dataset) =>
    openAnalysis('project/' + project.id + '/' + source.id, question, 'chat')
  const home = toolPath(project.id, data?.id)
  const back = 'project/' + project.id
  return (
    <>
      <Back onClick={() => navigate(tool ? home : back)}>
        {(tool ? title : t('Обзор проекта', 'Project overview')) + ' · ' + project.name}
      </Back>
      <div className="project-head">
        <div>
          <p className="minor">{project.name}</p>
          <h1>{tool ? tools[tool][0] : title}</h1>
        </div>
        {!tool && (
          <button className="link" onClick={() => navigate('tools')}>
            {t('Сменить проект', 'Switch project')} →
          </button>
        )}
      </div>
      <div className="tool-page">
        {!data ? (
          <div className="paper tool-card">
            <p>{t('Для расчётов нужна таблица.', 'Import a table to get started.')}</p>
            <button className="primary" onClick={() => navigate('import/' + project.id)}>
              {t('Добавить данные', 'Add data')}
            </button>
          </div>
        ) : tool === 'discovery' ? (
          <Discovery project={project} data={data} autoStart ask={ask} />
        ) : tool === 'reconcile' ? (
          <Reconcile project={project} data={data} />
        ) : tool === 'changes' ? (
          <Changes project={project} data={data} />
        ) : tool ? (
          <Dictionary project={project} data={data} mode={tool} selected={library.runId} />
        ) : (
          <div className="tool-stack">
            <div className="tool-menu">
              {(Object.keys(tools) as Tool[]).map((key) => {
                const [name, description, icon] = tools[key]
                return (
                  <button
                    key={key}
                    type="button"
                    className="tool-tile"
                    aria-label={name}
                    onClick={() => navigate(toolPath(project.id, data.id, key))}
                  >
                    <span className="tool-symbol">
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d={icon} />
                      </svg>
                    </span>
                    <span>
                      <strong>{name}</strong>
                      <span>{description}</span>
                    </span>
                    <span aria-hidden="true">→</span>
                  </button>
                )
              })}
            </div>
            <div className="tool-actions">
              <span className="caption">
                {t(
                  'Расчёты выполняются на компьютере. Вопросы в Codex — после подтверждения.',
                  'Calculations run locally. Codex requires your confirmation.',
                )}
              </span>
              <button className="link" onClick={() => ask('', data)}>
                {t('Задать свой вопрос', 'Ask your own question')} →
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
