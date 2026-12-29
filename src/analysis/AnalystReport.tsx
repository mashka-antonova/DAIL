import { useRef, type ReactNode } from 'react'
import { useDail } from '../ui.tsx'
import { when } from '../projects/api.ts'
import { failure, Limits } from '../assistant/Codex.tsx'
import type { T } from '../core/demo.ts'
import { cellText, type Link, type Message, type Table } from './analyst.ts'
import { EvidenceChart, Results, sqlIssue } from './Results.tsx'
import { saveReport } from './saveReport.ts'

export function explanation(code: string, t: T) {
  switch (code) {
    case 'preview_stale':
      return t(
        'Срок подтверждения истёк или вопрос изменился. Проверь вопрос и подготовь запрос заново.',
        'Confirmation expired or the question changed. Review the question and prepare a new request.',
      )
    case 'size_limit':
      return t(
        'В запрос не помещаются все сведения о проекте. Начни новый диалог или создай отдельный проект с нужными таблицами.',
        'The project context is too large. Start a new conversation or use a separate project with the relevant tables.',
      )
    case 'unverified':
      return t(
        'Не получилось подтвердить вывод ИИ по рассчитанным значениям. Проверь таблицы расчётов ниже или задай более узкий вопрос.',
        'The calculations could not verify the AI conclusion. Check the results below or ask a more specific question.',
      )
    case 'invalid_reply':
      return t(
        'Codex прислал ответ, который DAIL не смог обработать. Попробуй спросить об одном показателе за раз.',
        'DAIL could not process the Codex response. Try asking about one metric at a time.',
      )
    case 'invalid':
      return t(
        'Проверь, нет ли в вопросе личных данных, контактов и секретных ключей. Вопрос не отправлен.',
        'Check for personal data, contact details or private keys in the question. It was not sent.',
      )
    case 'version_changed':
      return t(
        'Состав или версии таблиц изменились. Подготовь вопрос заново.',
        'The project tables changed. Prepare your question again.',
      )
    case 'sql':
      return t(
        'Не удалось завершить расчёт. Проверь условия вопроса или уточни, какие данные сравнить.',
        'Calculation could not be completed. Check your conditions or clarify what to compare.',
      )
    case 'interrupted':
      return t(
        'Работа прервалась. Можно задать вопрос ещё раз.',
        'Analysis was interrupted. You can ask again.',
      )
    case 'disconnected':
      return t(
        'Соединение с Codex прервалось. Проверь подключение в настройках DAIL.',
        'The Codex connection was interrupted. Check it in DAIL settings.',
      )
    case 'protocol':
      return t(
        'Не получилось прочитать ответ Codex. Проверь подключение в настройках DAIL.',
        'Could not read the Codex response. Check the connection in DAIL settings.',
      )
    default:
      return failure(code, t)
  }
}

export function Sources({ tables, label }: { tables: Table[]; label: string }) {
  const { t, state } = useDail()
  return (
    <details className="va-sources">
      <summary>
        {label} · {tables.length}
      </summary>
      <div className="va-tables">
        {tables.map((table, i) => (
          <div className="va-source" data-table={'t' + (i + 1)} key={table.id}>
            <strong>
              t{i + 1} · <bdi>{table.name}</bdi> · V{table.versionId}
            </strong>
            <span className="qa-caption">
              {t('Строк', 'Rows')} · {table.rows.toLocaleString(state.lang)} ·{' '}
              {t('Столбцов', 'Columns')} · {table.columns.length}
            </span>
            <div className="va-fields">
              {table.columns.map((name, j) => (
                <span key={j}>
                  <code>c{j}</code> <bdi>{name}</bdi>
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </details>
  )
}

function LinkSide({ link, side, tables }: { link: Link; side: 'left' | 'right'; tables: Table[] }) {
  const { t, state } = useDail()
  const format = cellText(state.lang)
  const [, tableIndex, colIndex] = /^t(\d+)\.c(\d+)$/.exec(link[side]) ?? []
  const table = tables[Number(tableIndex) - 1]
  const left = side === 'left'
  return (
    <div className="va-end">
      <small>
        <bdi>{table?.name}</bdi>
        {table && ' · V' + table.versionId}
      </small>
      <strong>
        <bdi>{table?.columns[Number(colIndex)] ?? link[side]}</bdi>
      </strong>
      <span>
        {t('Совпало строк', 'Matched rows')} · {format(left ? link.leftMatched : link.rightMatched)}{' '}
        {t('из', 'of')} {format(left ? link.leftRows : link.rightRows)}
      </span>
      <small>
        {t('Разных значений', 'Distinct values')} · {format(left ? link.leftUnique : link.rightUnique)}
        {' · '}
        {t('Пустых', 'Blank')} · {format(left ? link.leftBlank : link.rightBlank)}
      </small>
      {(left ? link.repeatedLeft : link.repeatedRight) && (
        <b>{t('Есть строки, которые повторятся', 'Some rows will repeat')}</b>
      )}
    </div>
  )
}

function Relationship({ link, tables }: { link: Link; tables: Table[] }) {
  const { t, state } = useDail()
  const format = cellText(state.lang)
  const kind = {
    one_to_one: t('Один к одному', 'One to one'),
    many_to_one: t('Многие к одному', 'Many to one'),
    one_to_many: t('Один ко многим', 'One to many'),
    many_to_many: t('Многие ко многим', 'Many to many'),
  }
  const rows =
    link.chainRows ??
    link.outputRows ??
    link.joinedRows + (link.how === 'LEFT' ? link.leftRows - link.leftMatched : 0)
  const via = link.via?.replace(/t(\d+)\.c(\d+)/gi, (key, i, j) => {
    const table = tables[Number(i) - 1]
    return table?.columns[Number(j)] ? table.name + ' · ' + table.columns[Number(j)] : key
  })
  return (
    <section className="va-relation">
      {via && (
        <p className="qa-caption">
          {t('После первого соединения', 'After the first join')} · {via}
        </p>
      )}
      <div className="qa-actions">
        <b>{kind[link.kind]}</b>
        <span className="qa-caption">
          {t('Общих значений', 'Common values')} · {format(link.matched)}
        </span>
        <span className="qa-fill" />
        <span className="qa-caption">
          {t('Пар строк', 'Matching row pairs')} · {format(link.joinedRows)}
        </span>
        <strong>
          {via
            ? t('Строк во всей цепочке', 'Rows across joins')
            : t('Строк после объединения', 'Rows after join')}{' '}
          · {format(rows)}
        </strong>
      </div>
      <div className="va-ends">
        <LinkSide tables={tables} side="left" link={link} />
        <b aria-hidden="true">↔</b>
        <LinkSide tables={tables} side="right" link={link} />
      </div>
      <p>
        {link.how === 'LEFT'
          ? t(
              'Сохранятся все строки первой таблицы. Там, где нет пары, поля второй таблицы останутся пустыми.',
              'All rows from the first table are kept. Unmatched rows have blank fields from the second table.',
            )
          : t(
              'В объединение попадут только строки с совпадениями в обеих таблицах.',
              'Only rows with matches in both tables are included.',
            )}
      </p>
      {(link.fanout ?? link.kind === 'many_to_many') ? (
        <p className="qa-note">
          {t(
            'Значения повторяются с обеих сторон. Одна строка может попасть в расчёт несколько раз и завысить итог.',
            'Values repeat on both sides. A row can be counted more than once, inflating the result.',
          )}
        </p>
      ) : link.repeatedLeft || link.repeatedRight ? (
        <p className="qa-note">
          {t(
            'Для одной строки найдено несколько пар. При сложении повторяющихся сумм итог будет завышен.',
            'A row matches multiple records. Adding repeated amounts would overstate the total.',
          )}
        </p>
      ) : null}
    </section>
  )
}

function Relationships({ message }: { message: Message }) {
  const { t } = useDail()
  const content = (
    <>
      {message.links.map((link, i) => (
        <Relationship key={i} link={link} tables={message.tables} />
      ))}
      <p className="qa-caption">
        {t(
          'Размер объединения рассчитан до фильтров и группировки. Пустые ключи не образуют пар. Исходные таблицы не изменятся.',
          'Row counts are before filters and grouping. Blank keys do not match. Source tables stay unchanged.',
        )}
      </p>
    </>
  )
  return message.state === 'join' ? (
    <section className="va-links">
      <h3>{t('Как связаны таблицы', 'How the tables connect')}</h3>
      {content}
    </section>
  ) : (
    <details className="va-links">
      <summary>
        {t('Связи таблиц', 'Table relationships')} · {message.links.length}
      </summary>
      {content}
    </details>
  )
}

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
