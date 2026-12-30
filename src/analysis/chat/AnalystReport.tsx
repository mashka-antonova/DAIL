import { useRef, type ReactNode } from 'react'
import { useDail } from '../../ui.tsx'
import { when } from '../../projects/api.ts'
import { Limits } from '../../assistant/Codex.tsx'
import type { Message } from '../analyst.ts'
import { Relationships, Sources } from './Relationships.tsx'
import { sqlIssue, explanation } from './errors.ts'
import { EvidenceChart, Results } from './Results.tsx'
import { saveReport } from './saveReport.ts'
import { Rules } from '../../tools/metrics/Rules.tsx'
import { Replay } from '../../tools/replay/Replay.tsx'

// Keep generated prose as text. Only paired inline emphasis becomes markup.
function prose(text: string) {
  return text
    .split(/\*\*([^*\r\n]+)\*\*/g)
    .map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))
}

function Findings({ message, show }: { message: Message; show: (index: number) => void }) {
  const { t } = useDail()
  const status = {
    supported: t('Данные поддерживают', 'Supported by data'),
    contradicted: t('Данные противоречат', 'Contradicted by data'),
    insufficient: t('Недостаточно данных', 'Insufficient evidence'),
  }
  const overview = message.queries[(message.overview ?? 0) - 1]
  return (
    <>
      {overview && (
        <div className="vi-highlight">
          <h3>{overview.title}</h3>
          <EvidenceChart result={overview} column={message.overviewColumn} />
        </div>
      )}
      <div className="vi-basis">
        <strong>{t('На чём основан вывод', 'Basis for the finding')}</strong>
        <p>{prose(message.method)}</p>
      </div>
      <section className="vi-checks">
        <h3>{t('Проверенные гипотезы', 'Hypotheses tested')}</h3>
        {message.hypotheses?.map((h, i) => {
          const chart = message.queries[(h.queries[0] ?? 0) - 1]
          return (
            <details key={i}>
              <summary>
                <span className="vi-verdict" data-status={h.status}>
                  {status[h.status]}
                </span>
                <b>{prose(h.title)}</b>
              </summary>
              <div className="vi-check">
                <p>{prose(h.explanation)}</p>
                {chart && <EvidenceChart result={chart} column={h.column} />}
                <p className="qa-caption">
                  <b>{t('Ограничение', 'Limitation')}</b> · {prose(h.limitation)}
                </p>
                {h.queries.map((n) => (
                  <div key={n}>
                    <button type="button" className="link" onClick={() => show(n - 1)}>
                      {t('Расчёт', 'Calculation')} {n} · {message.queries[n - 1]?.title} ↓
                    </button>
                    <span className="vi-print">
                      {t('Расчёт', 'Calculation')} {n} · {message.queries[n - 1]?.title}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )
        })}
      </section>
      <section className="vi-actions">
        <h3>{t('Что делать дальше', 'Recommended actions')}</h3>
        <ol>
          {message.recommendations?.map((item, i) => (
            <li key={i}>
              <strong>{prose(item.action)}</strong>
              <p>{prose(item.basis)}</p>
              <p className="qa-caption">
                <b>{t('Риск', 'Risk')}</b> · {prose(item.risk)}
              </p>
              <p className="qa-caption">
                <b>{t('Как оценить результат', 'How to track results')}</b> · {prose(item.metric)}
              </p>
            </li>
          ))}
        </ol>
      </section>
    </>
  )
}

export function AnalystReport({
  message,
  children,
  recalculate,
}: {
  message: Message
  children?: ReactNode
  recalculate?: () => void
}) {
  const { t, state } = useDail()
  const report = useRef<HTMLElement>(null)
  const { answer, queries, method, limitations, links, stale, tables } = message
  const completed = message.state === 'done'
  const deep = completed && !!message.hypotheses?.length
  const failures = queries.filter((q) => q.error)
  const partial = queries.some((q) => q.sentRows != null && q.sentRows < q.rows.length)
  function showCalculation(index: number) {
    const target = report.current?.querySelectorAll<HTMLElement>('.va-query')[index]
    const section = target?.closest('details')
    if (section) section.open = true
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'start' })
  }
  const downloading =
    completed ||
    ((message.state === 'stopped' || message.state === 'error') && queries.some((q) => q.rows.length))
  const status = {
    running: t('Идёт анализ', 'Analyzing'),
    join: t('Проверь связь', 'Review relationship'),
    extend: t('Нужен ещё один шаг', 'One more step needed'),
    clarify: t('Нужно уточнение', 'Clarification needed'),
    error: t('Анализ не завершён', 'Analysis incomplete'),
    stopped: t('Анализ остановлен', 'Analysis stopped'),
    done: deep ? t('Глубокий анализ', 'Deep analysis') : t('Отчёт аналитика', 'Analyst report'),
  }
  return (
    <article ref={report} className="paper qa-card va-report">
      <div className="qa-actions">
        <span className="minor" role="status">
          {status[message.state]}
        </span>
        {message.state === 'running' && (
          <span className="qa-caption">
            Codex · {message.calls} / {message.limit}
          </span>
        )}
        <span className="qa-fill" />
        <span className="caption">{when(message.time, state.lang)}</span>
        {downloading && (
          <button
            type="button"
            className="link va-download"
            onClick={() => report.current && saveReport(report.current, message)}
          >
            ↓ {t('Скачать отчёт', 'Download report')}
          </button>
        )}
      </div>
      <h2 className="qa-question">{message.question}</h2>
      {message.state === 'running' && children}
      {stale && (
        <div className="qa-note va-stale">
          <strong>{t('Рабочие таблицы изменились', 'Working tables have changed')}</strong>
          <div data-dialog-only>
            {tables.map((table) => table.name + ' · V' + table.versionId).join(' / ')}
          </div>
          {recalculate && (
            <button className="link" type="button" onClick={recalculate}>
              {t('Исследовать заново с ИИ', 'Investigate again with AI')} →
            </button>
          )}
        </div>
      )}
      {stale && completed && <Replay message={message} />}
      {message.state === 'error' && (
        <p className="qa-note">
          {explanation(message.error ?? '', t)}{' '}
          {!message.calls && t('Вопрос в Codex не отправлялся.', 'No question was sent to Codex.')}
        </p>
      )}
      {message.unverifiedNumbers && (
        <p className="qa-note">
          {t(
            'Не все числа в тексте удалось сверить с расчётами. Перед использованием проверь их в таблицах ниже.',
            'Some figures in the text could not be verified against the calculations. Check the tables before relying on them.',
          )}
        </p>
      )}
      {answer && <div className="va-text">{prose(answer)}</div>}
      <Rules rules={message.businessMetrics} tables={tables} />
      {deep && <Findings message={message} show={showCalculation} />}
      {(limitations.length > 0 || partial || failures.length > 0) && (
        <section className="va-limits">
          <h3>{t('Что важно учитывать', 'Limitations')}</h3>
          <ul>
            {limitations.map((item, i) => (
              <li key={i}>{prose(item)}</li>
            ))}
            {partial && (
              <li>
                {t(
                  'Часть строк не поместилась в запрос к Codex. Подробности указаны у соответствующих расчётов.',
                  'Some results exceeded the request size. See individual calculations for coverage.',
                )}
              </li>
            )}
            {failures.map((item, i) => (
              <li key={'error' + i}>
                <strong>{item.title}.</strong> {sqlIssue(item.error!, t)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {message.agreement && (
        <p className="qa-caption" data-dialog-only>
          <strong>{t('Для следующих вопросов', 'For follow-up questions')}</strong> ·{' '}
          {message.agreement}
        </p>
      )}
      {method && !deep && (
        <section className="va-method">
          <h3>{t('Как проверили', 'Method')}</h3>
          <p>{prose(method)}</p>
        </section>
      )}
      {!!links.length && <Relationships message={message} />}
      {message.state !== 'running' && children}
      {!deep && queries.length > 1 && (
        <details className="va-controls va-index">
          <summary>
            {t('Перейти к расчёту', 'Go to calculation')} · {queries.length}
          </summary>
          {queries.map((q, i) => (
            <button key={i} type="button" className="link" onClick={() => showCalculation(i)}>
              {i + 1}. {q.title}
              {q.error && t(' · ошибка', ' · failed')}
            </button>
          ))}
        </details>
      )}
      {deep ? (
        <details className="vi-calculations">
          <summary>
            {t('Все расчёты и исходные запросы', 'All calculations and queries')} · {queries.length}
          </summary>
          {queries.map((query, i) => (
            <Results key={i} query={{ ...query, title: i + 1 + '. ' + query.title }} tables={tables} />
          ))}
        </details>
      ) : (
        queries.map((query, i) => <Results key={i} query={query} tables={tables} />)
      )}
      <Sources tables={tables} label={t('Таблицы и версии', 'Tables and versions')} />
      <div className="va-meta qa-caption">
        {message.info && <Limits info={message.info} />}
        {!message.info?.model && message.model && <span>{message.model}</span>}
        <span>
          {t('Обращения к Codex', 'Codex calls')} · {message.calls} / {message.limit}
        </span>
      </div>
    </article>
  )
}
