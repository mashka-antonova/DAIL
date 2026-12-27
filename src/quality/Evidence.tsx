import { Ask } from '../assistant/Ask.tsx'
import { useEffect, useRef, useState } from 'react'
import { useDail } from '../ui.tsx'
import { number, post, problem, when, type Issue } from '../projects/api.ts'
import { useResource } from '../projects/library.ts'
import { Notice, Loading } from '../projects/shared.tsx'
import type { Run, RowFilter, Finding, Status, Severity, Tab } from './types.ts'
import { label, advice } from './words.ts'
import { describeRule, normalizationLabels, formatName } from './Settings.tsx'
import { useNumbers } from './Charts.tsx'

export type Focus = { filter: RowFilter; title: string; id?: string }
type Page = {
  rows: { id: number; values: string[]; missing: number[] }[]
  highlight: number[]
  different: number[]
  total: number
}
type Props = {
  run: Run
  base: string
  focus: Focus
  close: () => void
  update: (r: Run) => void
  configure: (tab: Tab) => void
  start: () => void
  busy: boolean
}
const statuses: Status[] = ['review', 'confirmed', 'accepted', 'deferred', 'resolved']
const levels: Severity[] = ['error', 'warning', 'observation']
const section = (f: Finding): Tab => {
  if (f.ruleId) return 'rules'
  if (['exact', 'normalized', 'key', 'conflict', 'missingKey'].includes(f.code)) return 'duplicates'
  if (
    [
      'emptyRows',
      'missing',
      'highMissing',
      'empty',
      'space',
      'token',
      'service',
      'emptyColumn',
    ].includes(f.code)
  )
    return 'missing'
  if (['rare', 'dominant', 'short', 'long', 'negative', 'outlier', 'zero', 'constant'].includes(f.code))
    return 'anomalies'
  return 'formats'
}

export function Issues({ run, open }: { run: Run; open: (f: Finding) => void }) {
  const { t, state } = useDail()
  const [severity, level] = useState('')
  const [status, review] = useState('')
  const [limit, more] = useState(15)
  const list = run.findings
    .filter((f) => (!severity || f.severity === severity) && (!status || f.status === status))
    .sort((a, b) => levels.indexOf(a.severity) - levels.indexOf(b.severity) || b.count - a.count)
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
              {label(k, t)} · {run.findings.filter((f) => f.severity === k).length}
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
                {label(k, t)} · {run.findings.filter((f) => f.status === k).length}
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
            {label(k, t)} ·{' '}
            {run.findings.filter((f) => f.severity === k && (!status || f.status === status)).length}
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

export function Recheck({ run, base, update, busy }: Pick<Props, 'run' | 'base' | 'update' | 'busy'>) {
  const { state, t } = useDail()
  const [saving, setSaving] = useState(false)
  const [limit, more] = useState(12)
  const [error, setError] = useState<Issue>()
  const comparison = run.recheck!
  const { cleared, unverified, decisions } = comparison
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
        const logs = decisions.filter((d) => d.findingId === f.id)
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

function DecisionForm({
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

function Rows({ run, base, focus }: { run: Run; base: string; focus: Focus }) {
  const { t, state } = useDail()
  const [all, setAll] = useState(false),
    [spaces, setSpaces] = useState(true)
  const [sort, order] = useState<number | null>(null),
    [desc, reverse] = useState(false)
  const [filteredOffset, setFilteredOffset] = useState(0)
  const [allOffset, setAllOffset] = useState(0)
  const [offset, setOffset] = all
    ? ([allOffset, setAllOffset] as const)
    : ([filteredOffset, setFilteredOffset] as const)
  const body = { filter: all ? {} : focus.filter, sort, desc, offset, limit: 50 }
  const path = base + '/' + run.id + '/rows'
  const { value, error, refresh } = useResource<Page>(path + JSON.stringify(body), () =>
    post<Page>(path, body),
  )
  function sortBy(i: number | null) {
    order(i)
    reverse(i === sort ? !desc : false)
    setAllOffset(0)
    setFilteredOffset(0)
  }
  const glyph = (i: number | null) => (sort === i ? (desc ? ' ↓' : ' ↑') : '')
  const n = (v: number) => number(v, state.lang)
  return (
    <section className="dq-evidence">
      <div className="dq-tools">
        <h3>
          {t('Исходные записи', 'Source records')}
          {value && ' · ' + n(value.total)}
        </h3>
        <button className="outline" onClick={() => setAll(!all)}>
          {all ? t('Вернуть фильтр', 'Restore filter') : t('Все записи', 'All records')}
        </button>
        <label className="check">
          <input type="checkbox" checked={spaces} onChange={() => setSpaces(!spaces)} />
          {t('Показать пробелы', 'Show spaces')}
        </label>
      </div>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : !value ? (
        <Loading />
      ) : (
        <>
          {value.different.length > 0 && (
            <p>
              {t('Отличаются', 'Differences')} ·{' '}
              {value.different.map((i) => run.data.columns[i]).join(', ')}
            </p>
          )}
          <div className="table-scroll" tabIndex={0} key={JSON.stringify(body)}>
            <table>
              <thead>
                <tr>
                  <th>
                    <button onClick={() => sortBy(null)}>№{glyph(null)}</button>
                  </th>
                  <th>{t('Пропуски', 'Missing')}</th>
                  {run.data.columns.map((col, i) => (
                    <th
                      key={i}
                      className={run.profiles[i]?.role === 'number' ? 'dq-number' : undefined}
                    >
                      <button onClick={() => sortBy(i)}>
                        {col}
                        {glyph(i)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {value.rows.map((r) => (
                  <tr key={r.id}>
                    <th>{n(r.id)}</th>
                    <td>{r.missing.length}</td>
                    {r.values.map((v, i) => (
                      <td
                        key={i}
                        data-number={run.profiles[i]?.role === 'number' || undefined}
                        className={
                          value.different.includes(i)
                            ? 'diff'
                            : value.highlight.includes(i) || (!all && r.missing.includes(i))
                              ? 'hit'
                              : ''
                        }
                      >
                        <div>
                          {v === ''
                            ? '∅'
                            : spaces
                              ? v
                                  .replaceAll(' ', '␣')
                                  .replaceAll('\t', '⇥')
                                  .replaceAll('\n', '↵')
                                  .replaceAll('\u00a0', '⍽')
                              : v}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="caption">
            {t(
              '∅ — пустое поле. Нажми заголовок для сортировки по исходному тексту.',
              '∅ means an empty field. Click a heading to sort by original text.',
            )}
          </p>
          {value.total > 50 && (
            <div className="dq-tools">
              <button className="outline" disabled={!offset} onClick={() => setOffset(offset - 50)}>
                ← {t('Назад', 'Back')}
              </button>
              <span>
                {n(offset + 1)}–{n(offset + value.rows.length)} {t('из', 'of')} {n(value.total)}
              </span>
              <button
                className="outline"
                disabled={offset + 50 >= value.total}
                onClick={() => setOffset(offset + 50)}
              >
                {t('Далее', 'Next')} →
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function Condition({ run, f }: { run: Run; f: Finding }) {
  const { n, t } = useNumbers()
  const { code, param } = f
  const s = run.settings
  const i = f.columns[0]!
  const p = run.profiles[i]
  const policy = s.overrides[i] ?? s.global
  const rule = f.ruleId && s.rules.find((r) => r.id === f.ruleId)
  const fields = (indices: number[]) => indices.map((c) => run.data.columns[c]).join(' + ')
  if (rule)
    return (
      <p>
        <b>{rule.name}</b> {rule.description} · {describeRule(rule, t, n)} ·{' '}
        {rule.kind === 'required' || rule.missing === 'fail'
          ? t('Пропуск нарушает правило', 'Missing values fail')
          : t('Пропуски исключены', 'Missing values excluded')}
      </p>
    )
  let condition: string
  if (code === 'header')
    condition =
      p?.headerIssues.map((k) => label(k, t)).join(', ') + ' · ' + s.style + ' → ' + p?.suggested
  else if (code === 'exact')
    condition = t(
      'Совпадают все исходные поля, включая регистр и пробелы. Номер записи не участвует.',
      'All original fields match, including case and spaces. Record numbers are excluded.',
    )
  else if (code === 'normalized')
    condition =
      t('Игнорируем различия', 'Differences ignored') +
      ' · ' +
      s.normalize.map((k) => normalizationLabels(t)[k]).join(', ')
  else if (['key', 'conflict', 'missingKey'].includes(code))
    condition =
      t('Ключ', 'Key') +
      ' · ' +
      fields(s.keys) +
      (code === 'conflict'
        ? ' · ' + t('Должны совпадать', 'Expected to agree') + ' · ' + fields(s.constant)
        : '')
  else if (code === 'outlier' && p?.stats)
    condition =
      'x < ' +
      n(p.stats.lower) +
      ' ' +
      t('или', 'or') +
      ' x > ' +
      n(p.stats.upper) +
      ' · ' +
      n(s.thresholds.iqr) +
      ' × IQR'
  else if (code === 'short' || code === 'long')
    condition = t('Длина строки', 'Text length') + (code === 'short' ? ' < ' : ' > ') + n(Number(param))
  else if (code === 'rare' || code === 'dominant')
    condition =
      t('Доля среди заполненных', 'Share of non-missing values') +
      (code === 'rare' ? ' < ' : ' > ') +
      n(Number(param)) +
      ' %'
  else if (['highMissing', 'missing', 'emptyColumn'].includes(code))
    condition =
      (code === 'highMissing'
        ? t('Доля пропусков', 'Missing rate') + ' > ' + n(Number(param)) + ' % · '
        : '') + policy.include.map((k) => label(k, t)).join(', ')
  else if (code === 'token' || code === 'service')
    condition =
      t('Словарь', 'Dictionary') +
      ' · ' +
      (policy.caseSensitive
        ? t('Регистр важен', 'Case sensitive')
        : t('Без учёта регистра', 'Case insensitive')) +
      ' · ' +
      (code === 'token' ? policy.tokens : policy.services).join(', ')
  else if (['mixed', 'mixedFormat', 'ambiguous', 'invalid'].includes(code))
    condition =
      t('Регион', 'Region') +
      ' · ' +
      label(policy.region, t) +
      (param
        ? ' · ' +
          t('Основной вариант', 'Most common interpretation') +
          ' · ' +
          formatName(String(param), t)
        : '')
  else if (code === 'zero' || code === 'negative') condition = code === 'zero' ? 'x = 0' : 'x < 0'
  else return null
  return (
    <p>
      {t('Условие', 'Condition')} · {condition}
    </p>
  )
}

export function Evidence(props: Props) {
  const { run, base, focus, close, update, configure, start, busy } = props
  const { t, state } = useDail()
  const { fraction } = useNumbers()
  const dialog = useRef<HTMLDialogElement>(null)
  const f = run.findings.find((item) => item.id === focus.id)
  const details = f && advice(f, t)
  const [shown, show] = useState(!f)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog ref={dialog} className="dq-modal" onCancel={close} aria-labelledby="dq-title">
      <div className="dq-tools">
        <p className="minor" title={run.id}>
          {run.data.name} · {run.data.version} · {when(run.time, state.lang)}
        </p>
        <button className="outline" onClick={close}>
          {t('Закрыть', 'Close')} ×
        </button>
      </div>
      <h2 id="dq-title">{f ? label(f.code, t) : focus.title}</h2>
      {f && (
        <Ask
          section="finding"
          auditId={run.id}
          findingId={f.id}
          detail={label(f.code, t)}
          columnId={f.columns.length === 1 ? 'c' + f.columns[0] : undefined}
          missing={['missing', 'space', 'token', 'empty', 'highMissing', 'emptyColumn'].includes(
            f.code,
          )}
        />
      )}
      {f && details && (
        <>
          <div className="dq-tools">
            <span className={'dq-tag ' + f.severity}>{label(f.severity, t)}</span>
            <b>{f.code !== 'header' && fraction(f.count, f.total)}</b>
            <span>{label(f.status ?? 'review', t)}</span>
            {f.repeated && <small>{t('Также в предыдущем запуске', 'Also in previous run')}</small>}
          </div>
          <p>{f.columns.map((i) => run.data.columns[i]).join(' · ')}</p>
          {f.previous && (
            <p className="caption">
              {t('Предыдущее решение', 'Previous decision')} · {label(f.previous.status, t)} ·{' '}
              <span title={f.previous.runId}>{when(f.previous.time, state.lang)}</span>
            </p>
          )}
          <Condition run={run} f={f} />
          <div className="dq-advice">
            {details.map((x, i) => (
              <div key={i}>
                <b>
                  {
                    [
                      t('Возможная причина', 'Possible cause'),
                      t('Влияние', 'Impact'),
                      t('Что проверить', 'Next check'),
                    ][i]
                  }
                </b>
                <p>{x}</p>
              </div>
            ))}
          </div>
          <div className="dq-tools">
            {!!f.count && (
              <button className="outline" onClick={() => show(!shown)}>
                {shown ? t('Скрыть записи', 'Hide records') : t('Показать записи', 'Show records')}
              </button>
            )}
            <button className="link" onClick={() => configure(section(f))}>
              {t('Настроить проверку', 'Configure check')}
            </button>
            <button
              className="link"
              disabled={busy}
              onClick={() => {
                close()
                start()
              }}
            >
              {t('Повторить аудит', 'Run audit again')}
            </button>
          </div>
        </>
      )}
      {shown && <Rows base={base} run={run} focus={focus} />}
      {f && <DecisionForm run={run} base={base} update={update} f={f} />}
    </dialog>
  )
}
