import { useRef, useState } from 'react'
import { useDail } from '../ui.tsx'
import { get, recordPath, when, type Dataset, type Overview } from '../projects/api.ts'
import { navigate, useResource } from '../projects/library.ts'
import { Back, Loading, Notice } from '../projects/shared.tsx'
import type { PanelProps, Tab, Run } from './types.ts'
import { label } from './words.ts'
import { useAuditRun, type History } from './useAuditRun.ts'
import { Evidence } from './Evidence.tsx'
import { Issues } from './review/Issues.tsx'
import { Recheck } from './review/Recheck.tsx'
import type { Focus } from './review/Rows.tsx'
import { Settings } from './Settings.tsx'
import { Panels } from './Panels.tsx'
import { Report } from './Report.tsx'

import { Ask } from '../assistant/Ask.tsx'

const tabs: Tab[] = ['overview', 'columns', 'missing', 'duplicates', 'formats', 'anomalies', 'rules']
type Mode = 'results' | 'plan' | 'history' | 'report'

export function Quality({ project, data }: { project: Overview; data: Dataset }) {
  const { t } = useDail()
  const base = recordPath(project.id, data.id) + '/versions/' + data.versionId + '/audits'
  const { value, error, refresh } = useResource<History>(base, (s) => get(base, s))
  return (
    <div className="dq">
      <Back onClick={() => navigate('project/' + project.id + '/' + data.id)}>
        {t('К таблице', 'Back to table') + ' · ' + data.name}
      </Back>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : value ? (
        <Workspace key={base} base={base} data={data} initial={value} projectId={project.id} />
      ) : (
        <Loading />
      )}
    </div>
  )
}

function Workspace({
  base,
  data,
  initial,
  projectId,
}: {
  base: string
  data: Dataset
  initial: History
  projectId: string
}) {
  const { t, state, library } = useDail()
  const [mode, screen] = useState<Mode>('results')
  const [tab, setTab] = useState<Tab>('overview')
  const [focus, inspect] = useState<Focus & { snapshot: Run }>()
  const requested = library.runId
  const oldY = useRef(0)
  const target = useRef<HTMLElement | null>(null)
  const language = state.lang
  function enter(next: Mode) {
    if (mode === 'results') {
      oldY.current = window.scrollY
      target.current = document.activeElement as HTMLElement
    }
    screen(next)
    requestAnimationFrame(() => {
      if (next === 'results') target.current?.focus({ preventScroll: true })
      window.scrollTo(0, next === 'results' ? oldY.current : 0)
    })
  }
  function go(next: Tab) {
    setTab(next)
    screen('results')
    window.scrollTo(0, 0)
  }

  const {
    history,
    current,
    source,
    loading,
    select,
    busy,
    saving,
    saved,
    error,
    stalled,
    retry,
    settings,
    edit,
    draft,
    setDraft,
    changed,
    samePlan,
    unsynced,
    run,
    updateRun,
    start,
    submit,
    cancel,
  } = useAuditRun(base, initial, requested, () => go('overview'))
  const props: PanelProps = {
    base,
    data,
    settings,
    change: edit,
    run,
    tab,
    go,
    busy: busy || !!draft,
    start,
    draft,
    setDraft,
    rows: (filter, title) => run && inspect({ filter, title, snapshot: run }),
    finding: (f) =>
      run && inspect({ filter: { finding: f.id }, id: f.id, title: f.code, snapshot: run }),
  }
  const cta = (
    <button className="primary" disabled={busy || !!loading || !!draft} onClick={start}>
      {busy
        ? t('Идёт проверка…', 'Checking…')
        : run
          ? t('Повторить аудит', 'Run audit again')
          : samePlan
            ? t('Проверить по прежним правилам', 'Recheck with previous rules')
            : t('Запустить аудит', 'Run audit')}{' '}
      →
    </button>
  )
  const save = (
    <button className="outline" disabled={busy || !!draft} onClick={() => void submit(false)}>
      {t('Сохранить план', 'Save plan')}
    </button>
  )
  return (
    <>
      <div className="dq-head">
        <div>
          <h1>{t('Качество данных', 'Data quality')}</h1>
          <p className="caption dq-meta">
            <span>{data.version}</span>
            <span>
              {t('Строк', 'Rows')} · {data.rows.toLocaleString(language)}
            </span>
            <span>
              {t('Столбцов', 'Columns')} · {data.columns.length}
            </span>
            {run && <span>{when(run.time, language)}</span>}
          </p>
        </div>
        {mode !== 'report' && (
          <div className="dq-tools">
            {mode === 'results' && (
              <Ask
                section="quality"
                detail={label(tab, t)}
                auditId={run?.id}
                missing={tab === 'missing'}
              />
            )}
            {mode !== 'results' ? (
              <button className="link" onClick={() => enter('results')}>
                ← {t('К результатам', 'Results')}
              </button>
            ) : (
              <>
                <button className="link" onClick={() => enter('history')}>
                  {t('История', 'History')} · {history.runs.length}
                </button>
                <button className="outline" onClick={() => enter('plan')}>
                  {t('План проверки', 'Audit plan')}
                </button>
                {run && (
                  <button className="outline" onClick={() => enter('report')}>
                    {t('Отчёт', 'Report')} ↗
                  </button>
                )}
                {run && data.activeVersionId === data.versionId && (
                  <button
                    className="outline"
                    disabled={busy || !!loading || !!draft}
                    onClick={() => navigate('project/' + projectId + '/' + data.id + '/analysis')}
                  >
                    {t('Анализ', 'Analysis')} →
                  </button>
                )}
                {run && data.activeVersionId === data.versionId && (
                  <button
                    className="outline"
                    disabled={busy || !!loading || !!draft}
                    onClick={() =>
                      navigate('project/' + projectId + '/' + data.id + '/prepare/' + run.id)
                    }
                  >
                    {t('Подготовка', 'Prepare')}
                  </button>
                )}
              </>
            )}
            {mode === 'plan' && save}
            {cta}
          </div>
        )}
      </div>
      {error && <Notice error={error} retry={stalled ? retry : undefined} />}
      {busy && !saving && (
        <div className="dq-line" role="status">
          <span>
            {label(current?.phase ?? 'profile', t)} · {current?.progress ?? 0}%
          </span>
          <progress max={100} value={current?.progress ?? 0} />
          <button className="link" onClick={() => void cancel()}>
            {t('Отменить', 'Cancel')}
          </button>
        </div>
      )}
      {draft && mode !== 'report' && (
        <div className="dq-line" role="status">
          <span>
            {t(
              'Сохрани правило в плане или отмени его редактирование перед запуском.',
              'Save the rule in the plan or cancel editing before running the audit.',
            )}
          </span>
          <button
            className="link"
            onClick={() => {
              go('rules')
              requestAnimationFrame(() => {
                const field = document.querySelector<HTMLInputElement>('.dq-main .qp-editor input')
                const details = field?.closest('details')
                if (details) details.open = true
                field?.focus()
              })
            }}
          >
            {t('К правилу', 'Go to rule')}
          </button>
        </div>
      )}
      {saved && !changed && !draft && <p role="status">{t('План сохранён', 'Plan saved')}</p>}
      {mode === 'plan' && (
        <>
          <h2>{t('План проверки', 'Audit plan')}</h2>
          <Settings {...props} />
          <div className="dq-tools">
            {save}
            {cta}
          </div>
        </>
      )}
      {mode === 'report' && run && <Report run={run} base={base} onClose={() => enter('results')} />}
      {mode === 'history' && (
        <section className="dq-log">
          <h2>{t('История проверок', 'Audit history')}</h2>
          {!history.runs.length && (
            <p>{t('Здесь появятся запуски этой таблицы.', 'Runs for this table will appear here.')}</p>
          )}
          {history.runs.map((r, i) => (
            <button
              key={r.id}
              className="dq-item"
              disabled={r.state !== 'done' || busy}
              onClick={() => {
                select(r.id)
                go('overview')
              }}
            >
              <b>
                № {history.runs.length - i} · {label(r.state, t)}
              </b>
              <span title={r.id}>{when(r.time, language)}</span>
              <span title={r.algorithm}>
                {t('План', 'Plan')} № {r.revision}
              </span>
              <small>
                {r.durationMs.toLocaleString(language)} {t('мс', 'ms')} {r.state === 'done' ? '↗' : ''}
              </small>
            </button>
          ))}
        </section>
      )}
      <div className="dq-main" hidden={mode !== 'results'}>
        {source && (!run?.recheck || !samePlan) && !busy && !loading && (
          <div className="dq-line">
            <span>
              {t('Аудит исходной версии', 'Source audit')} · V{source.versionId} ·{' '}
              <span title={source.id}>{when(source.time, language)}</span>.{' '}
              {t(
                'Для подтверждения исправлений нужны те же правила.',
                'Use the same rules to verify fixes.',
              )}
            </span>
            {(run || !samePlan) && (
              <button className="link" disabled={!!draft} onClick={() => void submit(true, source)}>
                {t('Проверить по прежним правилам', 'Recheck with previous rules')}
              </button>
            )}
          </div>
        )}
        {history.runs[0] && !busy && ['cancelled', 'error'].includes(history.runs[0].state) && (
          <div className="dq-line">
            {history.runs[0].state === 'cancelled'
              ? t('Последняя проверка отменена.', 'Last run cancelled.')
              : t('Последний запуск завершился с ошибкой.', 'Last run failed.')}
            {run && t(' Показан предыдущий результат.', ' Showing previous result.')}
          </div>
        )}
        {run && history.runs.find((r) => r.state === 'done')?.id !== run.id && (
          <p className="dq-line" title={run.id}>
            {t('Открыт прошлый запуск', 'Historical result')} · {when(run.time, language)}
          </p>
        )}
        {(changed || unsynced) && !busy && (
          <div className="dq-line">
            <span>
              {changed
                ? t('План изменён.', 'Plan edited.')
                : t(
                    'Текущий план отличается от сохранённого запуска.',
                    'The current plan differs from this run.',
                  )}{' '}
              {run &&
                t(
                  'Результаты относятся к прежним настройкам.',
                  'Results reflect the original settings.',
                )}
            </span>
            {changed && save}
            {run && unsynced && (
              <button className="link" onClick={() => props.change(run.settings)}>
                {t('Взять план запуска', 'Use this run’s plan')}
              </button>
            )}
          </div>
        )}
        {requested && !loading && !run && <Notice error={{ code: 'not_found' }} />}
        <nav aria-label={t('Разделы проверки', 'Audit sections')} className="dq-tabs">
          {tabs.map((k) => (
            <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => go(k)}>
              {label(k, t)}
            </button>
          ))}
        </nav>
        {loading ? (
          <Loading />
        ) : (
          <>
            {run?.settings.question && <p className="dq-goal">{run.settings.question}</p>}
            {run?.recheck && tab === 'overview' && (
              <Recheck key={run.id} run={run} base={base} busy={busy} update={updateRun} />
            )}
            <Panels {...props} />
            {run && tab === 'overview' && <Issues run={run} open={props.finding} />}
          </>
        )}
      </div>
      {focus && (
        <Evidence
          focus={focus}
          run={focus.snapshot}
          base={base}
          close={() => inspect(undefined)}
          update={(r) => {
            updateRun(r)
            inspect((prev) => (prev?.snapshot.id === r.id ? { ...prev, snapshot: r } : prev))
          }}
          busy={busy || !!loading || !!draft || focus.snapshot.id !== run?.id}
          start={start}
          configure={(topic) => {
            inspect(undefined)
            go(topic)
            requestAnimationFrame(() => {
              const d = document.querySelector<HTMLDetailsElement>('.dq-main .qp-options')
              if (d) d.open = true
            })
          }}
        />
      )}
    </>
  )
}
