import { useEffect, useRef, useState } from 'react'
import { apiRoot, type Issue, number, post, problem } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Notice } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import { Entries } from './Entries.tsx'
import { labels, money, type Request, type Reason, type Result } from './model.ts'

function Export({ path, pair }: Request) {
  const { t } = useDail()
  const abort = useRef<AbortController | null>(null)
  const [loading, pending] = useState(false)
  const [error, fail] = useState<Issue>()
  useEffect(() => () => abort.current?.abort(), [])

  async function save() {
    const controller = new AbortController()
    abort.current = controller
    pending(true)
    fail(undefined)
    try {
      const response = await fetch(apiRoot + path + '/export', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'X-DAIL-Client': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify(pair),
      })
      if (!response.ok) throw await response.json()
      const file = await response.blob()
      if (controller.signal.aborted) return
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = 'reconciliation.csv'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 5000)
    } catch (issue) {
      if (!controller.signal.aborted) fail(problem(issue))
    } finally {
      pending(false)
    }
  }

  return (
    <>
      <button className="outline" type="button" onClick={save} disabled={loading}>
        {loading
          ? t('Готовлю CSV…', 'Preparing CSV…')
          : t('Скачать расхождения', 'Download discrepancies')}
      </button>
      {error && <Notice error={error} />}
    </>
  )
}

export function Report({ pair, path }: Request) {
  const {
    t,
    state: { lang },
  } = useDail()
  const [{ reason, offset }, select] = useState<{ reason?: Reason; offset: number }>({ offset: 0 })
  const { value, error, refresh } = useResource<Result>((reason || 'all') + '/' + offset, (signal) =>
    post(path, { ...pair, reason, offset }, signal),
  )
  const names = labels(t)
  const result = useRef<HTMLElement>(null)
  useEffect(() => {
    if (value) result.current?.scrollIntoView({ block: 'start' })
  }, [value])

  if (error) return <Notice error={error} retry={refresh} />
  if (!value)
    return (
      <p className="caption" role="status">
        {t('Сверяю суммы…', 'Comparing totals…')}
      </p>
    )
  if (!value.issues && !value.same)
    return (
      <p className="notice rc-result" role="status">
        {t(
          'Обе таблицы пусты. Выбери версии с записями.',
          'Both tables are empty. Select versions with records.',
        )}
      </p>
    )
  const count = value.reasons.find((r) => r.reason === reason)?.count ?? value.issues
  return (
    <section className="paper tool-card rc-result" ref={result}>
      <h2>
        {value.invalid
          ? t('Итоги по известным суммам', 'Known amounts only')
          : value.issues
            ? t('Что не совпало', 'What differs')
            : t('Суммы и число строк по ключам совпадают', 'Totals and row counts match by key')}
      </h2>
      <div className="rc-totals">
        <div>
          {t('Первая таблица', 'First table')}
          <strong>{money(value.left, lang)}</strong>
        </div>
        <div>
          {t('Вторая таблица', 'Second table')}
          <strong>{money(value.right, lang)}</strong>
        </div>
        <div>
          {t('Первая минус вторая', 'First minus second')}
          <strong className="rc-difference">{money(value.difference, lang)}</strong>
        </div>
      </div>
      {!value.matched && (
        <p className="notice" role="status">
          {t(
            'Нет общих ключей. Проверь выбранные столбцы, пробелы, регистр и начальные нули.',
            'No keys match. Check the columns, spaces, case and leading zeros.',
          )}
        </p>
      )}
      {!!value.invalid && (
        <p className="notice" role="status">
          {t('Строк без подходящей суммы', 'Rows without a valid amount')} ·{' '}
          {number(value.invalid, lang)}.{' '}
          {t(
            'Их суммы исключены. Итоговая разница неизвестна. Нужны числа с точкой или запятой, до 22 цифр до разделителя и до 8 после.',
            'These amounts were excluded. The full difference is unknown. Use a decimal point or comma, up to 22 integer and 8 fractional digits.',
          )}
        </p>
      )}
      <p className="caption">
        {t('Общих ключей', 'Shared keys')} · {number(value.matched, lang)}.{' '}
        {t('Без расхождений', 'With matching totals and counts')} · {number(value.same, lang)}.{' '}
        {t('Групп с несколькими строками', 'Groups with multiple rows')} ·{' '}
        {number(value.repeated, lang)}.{' '}
        {value.repeated > 0 &&
          t(
            'Совпадение итогов не гарантирует совпадения каждой строки.',
            'Equal totals do not guarantee identical rows.',
          )}
      </p>
      {!!value.issues && (
        <>
          <div
            className="tool-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('Вклад в разницу', 'Difference by reason')}
          >
            <table>
              <thead>
                <tr>
                  <th>{t('Причина', 'Reason')}</th>
                  <th data-number>{t('Групп', 'Groups')}</th>
                  <th data-number>{t('Вклад в разницу', 'Contribution')}</th>
                </tr>
              </thead>
              <tbody>
                {value.reasons.map((item) => (
                  <tr key={item.reason}>
                    <td>{names[item.reason]}</td>
                    <td data-number>{number(item.count, lang)}</td>
                    <td data-number>{money(item.difference, lang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="caption">
            {t(
              'Каждая группа учтена один раз. Строки без ключа показаны по отдельности. CSV содержит все расхождения, независимо от фильтра.',
              'Each group counts once. Rows without a key appear separately. CSV includes all discrepancies regardless of filters.',
            )}
          </p>
          <div className="tool-actions">
            <label className="tool-field">
              {t('Показать группы', 'Show groups')}
              <select
                value={reason || ''}
                onChange={(e) =>
                  select({ reason: (e.target.value || undefined) as Reason | undefined, offset: 0 })
                }
              >
                <option value="">{t('Все расхождения', 'All discrepancies')}</option>
                {value.reasons.map(({ reason }) => (
                  <option key={reason} value={reason}>
                    {names[reason]}
                  </option>
                ))}
              </select>
            </label>
            <Export path={path} pair={pair} />
          </div>
          <Entries
            path={path}
            pair={pair}
            entries={value.rows}
            offset={offset}
            total={count}
            pageSize={value.pageSize}
            move={(offset) => select({ reason, offset })}
          />
        </>
      )}
    </section>
  )
}
