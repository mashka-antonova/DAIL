import { useDail } from '../../ui.tsx'
import { label } from '../words.ts'
import { number, post, problem, when, type Issue } from '../../projects/api.ts'
import { Notice } from '../../projects/shared.tsx'
import { useMemo, useState } from 'react'
import type { Run, Finding } from '../types.ts'

export function Recheck({
  run,
  base,
  update,
  busy,
}: {
  run: Run
  base: string
  update: (r: Run) => void
  busy: boolean
}) {
  const { state, t } = useDail()
  const [saving, setSaving] = useState(false)
  const [limit, more] = useState(12)
  const [error, setError] = useState<Issue>()
  const comparison = run.recheck!
  const { cleared, unverified, decisions } = comparison
  const logsByFinding = useMemo(() => {
    const grouped = new Map<string, typeof decisions>()
    for (const entry of decisions) {
      const group = grouped.get(entry.findingId)
      if (group) group.push(entry)
      else grouped.set(entry.findingId, [entry])
    }
    return grouped
  }, [decisions])
  const confirmed = cleared.filter((f) => f.status === 'resolved').length
  function title(f: Finding) {
    const name = f.ruleId ? run.settings.rules.find((rule) => rule.id === f.ruleId)?.name : undefined
    return [label(f.code, t), name, f.columns.map((i) => run.data.columns[i]).join(' · ')]
      .filter(Boolean)
      .join(' · ')
  }
  async function save(f: Finding, reason: string) {
    if (busy || saving) return
    setSaving(true)
    setError(undefined)
    try {
      const result = await post<Run>(
        base + '/' + run.id + '/recheck/' + encodeURIComponent(f.id) + '/decisions',
        {
          status: f.status === 'resolved' ? 'review' : 'resolved',
          reason,
        },
      )
      update(result)
    } catch (e) {
      setError(problem(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="dq-recheck">
      <p className="caption">
        {t('Повторная проверка', 'Recheck')} · V{comparison.versionId} → {run.data.version} ·{' '}
        {t('Исходный запуск', 'Source run')}{' '}
        <span title={comparison.id}>{when(comparison.time, state.lang)}</span>
      </p>
      <div className="dq-tools">
        <h3>
          {t('Больше не обнаружено', 'No longer detected')} · {cleared.length}
        </h3>
        {!!cleared.length && (
          <span className="caption" role="status">
            {t('Исправлено', 'Resolved')} · {confirmed} / {cleared.length}
          </span>
        )}
      </div>
      {!!cleared.length && (
        <p className="caption">
          {t(
            'Проверь результат и подтверди исправление. Это решение сохранится в новом аудите.',
            'Review the result and confirm each fix. Decisions are saved in this new audit.',
          )}
        </p>
      )}
      {error && <Notice error={error} />}
      {cleared.slice(0, limit).map((f) => {
        const logs = logsByFinding.get(f.id) ?? []
        return (
          <form
            key={f.id}
            onSubmit={(e) => {
              e.preventDefault()
              const form = e.currentTarget
              const reason = String(new FormData(form).get('reason') ?? '')
              void save(f, reason)
            }}
          >
            <div className="dq-tools">
              <div>
                <b>{title(f)}</b>
                <p className="caption">
                  {f.code === 'header'
                    ? t('Замечания к заголовку устранены', 'No header issues remain')
                    : t('Затронуто записей', 'Affected records') +
                      ' · ' +
                      number(f.count, state.lang) +
                      ' → 0'}
                  {f.status === 'resolved' && ' · ' + t('Исправлено', 'Resolved')}
                </p>
              </div>
              <button className="outline" type="submit" disabled={saving || busy}>
                {f.status === 'resolved'
                  ? t('Вернуть на проверку', 'Reopen')
                  : t('Подтвердить исправление', 'Confirm fix')}
              </button>
            </div>
            <details key={logs.length}>
              <summary>
                {t('Обоснование и история', 'Reason and history')} · {logs.length}
              </summary>
              <label>
                {t('Обоснование', 'Reason')}
                <textarea name="reason" maxLength={2000} rows={2} />
              </label>
              {logs
                .slice()
                .reverse()
                .map((d, i) => (
                  <p key={i}>
                    <b>{label(d.status, t)}</b> · {when(d.time, state.lang)}{' '}
                    {d.reason && ' · ' + d.reason} {d.comment && ' · ' + d.comment}
                  </p>
                ))}
            </details>
          </form>
        )
      })}
      {cleared.length > limit && (
        <button className="link" onClick={() => more(limit + 25)}>
          {t('Показать ещё', 'Show more')}
        </button>
      )}
      {!!unverified.length && (
        <details>
          <summary>
            {t('Не удалось проверить', 'Unverified')} · {unverified.length}
          </summary>
          <ul>
            {unverified.map((f) => (
              <li key={f.id}>
                <b>{title(f)}</b> ·{' '}
                {f.why === 'methodChanged'
                  ? t('Изменилась версия алгоритма.', 'Algorithm version changed.')
                  : f.why === 'lessData'
                    ? t('Проверено меньше записей', 'Fewer records checked') +
                      ' · ' +
                      number(f.total, state.lang) +
                      ' → ' +
                      number(f.checked!, state.lang)
                    : t(
                        'В новой версии проверка неприменима.',
                        'Check not applicable to this version.',
                      )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
