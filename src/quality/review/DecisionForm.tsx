import { useDail } from '../../ui.tsx'
import { label } from '../words.ts'
import { useState } from 'react'
import { post, problem, when, type Issue } from '../../projects/api.ts'
import { Notice } from '../../projects/shared.tsx'
import { statuses } from '../findings.ts'
import type { Run, Finding, Status } from '../types.ts'

export function DecisionForm({
  run,
  base,
  update,
  f,
}: {
  run: Run
  base: string
  update: (r: Run) => void
  f: Finding
}) {
  const { t, state } = useDail()
  const [status, setStatus] = useState<Status>(f.status ?? 'review')
  const [comment, note] = useState(''),
    [reason, explain] = useState('')
  const [error, setError] = useState<Issue>(),
    [saving, save] = useState(false)
  const entries = run.decisions.filter((d) => d.findingId === f.id)
  async function record(choice: Status) {
    save(true)
    setError(undefined)
    try {
      const r = await post<Run>(
        base + '/' + run.id + '/findings/' + encodeURIComponent(f.id) + '/decisions',
        { status: choice, comment, reason },
      )
      setStatus(choice)
      note('')
      explain('')
      update(r)
    } catch (e) {
      setError(problem(e))
    } finally {
      save(false)
    }
  }
  return (
    <div className="dq-review">
      <h3>{t('Решение аналитика', 'Analyst decision')}</h3>
      <div className="dq-review-fields">
        <label>
          {t('Статус', 'Status')}
          <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
            {statuses.map((s) => (
              <option key={s} value={s} disabled={s === 'resolved'}>
                {label(s, t)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Обоснование', 'Reason')}
          <textarea
            rows={2}
            maxLength={2000}
            value={reason}
            onChange={(e) => explain(e.target.value)}
          />
        </label>
        <label>
          {t('Комментарий', 'Comment')}
          <textarea rows={2} maxLength={2000} value={comment} onChange={(e) => note(e.target.value)} />
        </label>
      </div>
      <div className="dq-tools">
        <button className="primary" disabled={saving} onClick={() => void record(status)}>
          {t('Сохранить решение', 'Save decision')}
        </button>
        {f.code === 'exact' && (
          <button className="outline" disabled={saving} onClick={() => void record('accepted')}>
            {f.count === 2 ? t('Оставить обе', 'Keep both') : t('Оставить все', 'Keep all')}
          </button>
        )}
      </div>
      <p className="caption">
        {t(
          'Чтобы подтвердить исправление, проверь новую версию по тем же правилам и открой «Больше не обнаружено».',
          'To confirm a fix, recheck the new version with the same rules and open No longer detected.',
        )}
      </p>
      {error && <Notice error={error} />}
      {entries.length > 0 && (
        <div role="status">
          {[...entries].reverse().map((d, i) => (
            <p key={i}>
              <b>{label(d.status, t)}</b> · {when(d.time, state.lang)} {d.reason && ' · ' + d.reason}{' '}
              {d.comment && ' · ' + d.comment}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
