import { useState } from 'react'
import { Relationships } from '../../analysis/chat/Relationships.tsx'
import { Results } from '../../analysis/chat/Results.tsx'
import { cellText, type Link, type Message, type Table } from '../../analysis/analyst.ts'
import { post, problem, type Issue } from '../../projects/api.ts'
import { Notice } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import { differences, type Output } from './differences.ts'

type Preview = { approval: string | null; tables: Table[]; links: Link[]; result: Output | null }

export function Replay({ message }: { message: Message }) {
  const {
    t,
    library,
    state: { lang },
  } = useDail()
  const choices = message.queries
    .map((q, i) => ({ q, i }))
    .filter(({ q }) => q.sql && !q.error && !q.pending)
  const [picked, select] = useState(choices[0]?.i ?? 0)
  const [review, show] = useState<Preview>()
  const [busy, wait] = useState(false)
  const [error, warn] = useState<Issue>()
  const original = message.queries[picked]
  if (!choices.length || !original) return null
  const path = '/projects/' + library.id + '/tools/replay/' + message.id
  async function run() {
    if (busy) return
    wait(true)
    warn(undefined)
    try {
      show(await post<Preview>(path, { query: picked, approval: review?.approval ?? null }))
    } catch (e) {
      show(undefined)
      warn(problem(e))
    } finally {
      wait(false)
    }
  }
  const format = cellText(lang)
  const updates = review?.result && differences(original, review.result)
  return (
    <section className="tool-stack tool-replay" data-dialog-only>
      <p>
        {t(
          'Можно повторить сохранённый расчёт без ИИ. Условия и даты останутся прежними. Вывод из старого отчёта не обновится.',
          'Repeat a saved calculation locally. Filters and dates stay fixed. The original interpretation remains unchanged.',
        )}
      </p>
      {choices.length > 1 && (
        <label>
          {t('Какой расчёт повторить', 'Calculation to repeat')}
          <select
            value={picked}
            disabled={busy}
            onChange={(e) => {
              select(Number(e.target.value))
              show(undefined)
              warn(undefined)
            }}
          >
            {choices.map(({ q, i }) => (
              <option key={i} value={i}>
                {q.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {review?.approval && (
        <Relationships
          message={{ ...message, state: 'join', links: review.links, tables: review.tables }}
        />
      )}
      {error && <Notice error={error} />}
      <div className="tool-actions">
        <button className="outline" type="button" disabled={busy} onClick={run}>
          {busy
            ? t('Считаю…', 'Calculating…')
            : review?.approval
              ? t('Подтвердить связи и повторить', 'Approve joins and repeat')
              : t('Повторить расчёт без ИИ', 'Repeat calculation locally')}
        </button>
      </div>
      {review?.result && (
        <div className="replay-result tool-stack">
          <h3>{t('По рабочим версиям', 'Current versions')}</h3>
          <p className="caption">
            {review.tables
              .map((d, i) => d.name + ' · V' + message.tables[i]?.versionId + ' → V' + d.versionId)
              .join(' / ')}
          </p>
          <Results
            query={{
              ...original,
              ...review.result,
              displayColumns: review.result.displayColumns,
              sentRows: undefined,
              reason: '',
            }}
            tables={review.tables}
          />
          {updates && updates.length > 0 && (
            <div className="tool-scroll">
              <table>
                <caption>
                  {t('Изменения для совпавших строк результата', 'Changes for matching result rows')}
                </caption>
                <thead>
                  <tr>
                    <th>{t('Показатель', 'Measure')}</th>
                    {[t('Было', 'Before'), t('Стало', 'Now'), t('Разница', 'Change')].map((label) => (
                      <th className="tool-number" key={label}>
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {updates.slice(0, 20).map((u, i) => (
                    <tr key={i}>
                      <td>{u.field}</td>
                      <td className="tool-number">{format(u.from)}</td>
                      <td className="tool-number">{format(u.to)}</td>
                      <td className="tool-number">{format(Number(u.change.toPrecision(12)))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {updates.length > 20 && (
                <p>{t('Показаны первые 20 изменений.', 'Showing the first 20 changes.')}</p>
              )}
            </div>
          )}
          <details>
            <summary>{t('Старый расчёт', 'Original calculation')}</summary>
            <Results query={original} tables={message.tables} />
          </details>
        </div>
      )}
    </section>
  )
}
