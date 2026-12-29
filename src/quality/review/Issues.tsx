import { useDail } from '../../ui.tsx'
import { label } from '../words.ts'
import { useMemo, useState } from 'react'
import { number } from '../../projects/api.ts'
import type { Run, Finding } from '../types.ts'
import { levels, statuses, reviewList } from '../findings.ts'

export function Issues({ run, open }: { run: Run; open: (f: Finding) => void }) {
  const { t, state } = useDail()
  const [severity, level] = useState('')
  const [status, review] = useState('')
  const [limit, more] = useState(15)
  const { list, byLevel, byStatus, filtered } = useMemo(
    () => reviewList(run.findings, severity, status),
    [run.findings, severity, status],
  )
  return (
    <section className="dq-log">
      <div className="dq-tools dq-filters">
        <h2>
          {t('Находки', 'Findings')} · {list.length}
        </h2>
        <select
          aria-label={t('Критичность', 'Severity')}
          value={severity}
          onChange={(e) => level(e.target.value)}
        >
          <option value="">{t('Все уровни', 'All levels')}</option>
          {levels.map((k) => (
            <option key={k} value={k}>
              {label(k, t)} · {byLevel[k]}
            </option>
          ))}
        </select>
        <select
          aria-label={t('Статус проверки', 'Review status')}
          value={status}
          onChange={(e) => review(e.target.value)}
        >
          <option value="">{t('Все статусы', 'All statuses')}</option>
          {statuses
            .filter((k) => k !== 'resolved')
            .map((k) => (
              <option key={k} value={k}>
                {label(k, t)} · {byStatus[k]}
              </option>
            ))}
        </select>
      </div>
      <div className="dq-tools">
        {levels.map((k) => (
          <button
            type="button"
            className={'dq-tag ' + k}
            key={k}
            aria-pressed={severity === k}
            onClick={() => level(severity === k ? '' : k)}
          >
            {label(k, t)} · {filtered[k]}
          </button>
        ))}
      </div>
      {list.slice(0, limit).map((f) => (
        <button key={f.id} className="dq-item" onClick={() => open(f)}>
          <span className={'dq-tag ' + f.severity}>{label(f.severity, t)}</span>
          <span>
            <b>
              {label(f.code, t)}
              {f.ruleId ? ' · ' + run.settings.rules.find((x) => x.id === f.ruleId)?.name : ''}
            </b>
            <span className="sub">
              {f.columns.length === run.data.columns.length && f.columns.length > 1
                ? t('Все столбцы', 'All columns')
                : f.columns.map((c) => run.data.columns[c]).join(' · ')}
            </span>
          </span>
          <span className="dq-tally">
            {f.code === 'header'
              ? t('Заголовок', 'Header')
              : number(f.count, state.lang) + ' / ' + number(f.total, state.lang)}
          </span>
          <small>{label(f.status ?? 'review', t)} ↗</small>
        </button>
      ))}
      {!list.length && <p>{t('По этим условиям находок нет.', 'No findings match these filters.')}</p>}
      {list.length > limit && (
        <button className="outline" onClick={() => more(limit + 25)}>
          {t('Показать ещё', 'Show more')}
        </button>
      )}
    </section>
  )
}
