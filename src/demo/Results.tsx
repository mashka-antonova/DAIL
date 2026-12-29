import type { Comparison, Dataset } from '../core/analysis.ts'
import { demoGuide, type Step } from '../core/demo.ts'
import { current } from '../core/state.ts'
import {
  channelName,
  findings,
  limitation,
  listIds,
  missingImpact,
  percent,
  recordCount,
  showValue,
  symbols,
  trimLabel,
} from '../core/words.ts'
import { Icon, useStudy } from '../ui.tsx'
import { Table } from './controls.tsx'

export function SourceTable({ data, ids }: { data: Dataset; ids: number[] }) {
  const { t } = useStudy()
  const records = data.rows.filter((row) => ids.includes(row.id))
  return (
    <>
      <Table
        label={t('Исходные записи', 'Source records')}
        rows={[
          ['№', ...data.fields],
          ...records.map((row) => [String(row.id), ...data.fields.map((key) => showValue(row[key]))]),
        ]}
      />
      <p className="caption">
        {symbols(t)}{' '}
        <span className="scroll-hint">
          {t('Прокрути таблицу вбок, чтобы увидеть все поля.', 'Scroll sideways to see every field.')}
        </span>
      </p>
    </>
  )
}

export function DataResult() {
  const { p, t } = useStudy()
  const data = current(p, 'data')!
  return (
    <section className="result">
      <h3>
        {recordCount(data.rows.length, t)} · {t('Полей', 'Fields')} — {data.fields.length}
      </h3>
      <p>
        {t(
          'Одна строка — одна запись о погашении. Нумерация начинается после заголовка.',
          'Each row is a redemption record. Numbering starts after the header.',
        )}
      </p>
      <SourceTable data={data} ids={data.rows.map((r) => r.id)} />
    </section>
  )
}

export function AuditResult() {
  const { state, p, show } = useStudy()
  const audit = current(p, 'quality')!
  return (
    <div className="findings">
      {findings(audit, state.lang).map(({ title, field, ids, note, share }) => (
        <button
          key={title + field}
          className="finding"
          disabled={!ids.length}
          onClick={() => show({ kind: 'rows', title, ids })}
        >
          <span className="fraction">
            <strong>{ids.length}</strong> / {audit.total}
            <small>{share}</small>
          </span>
          <span className="explanation">
            <b>{title}</b>
            <span>
              {field} · {listIds(ids)}
            </span>
            <small>{note}</small>
          </span>
          {!!ids.length && <Icon>↗</Icon>}
        </button>
      ))}
    </div>
  )
}

export function PreparationResult() {
  const { p, t, show } = useStudy()
  const prep = current(p, 'prepare')!
  const ids = current(p, 'quality')!.spaces
  const cells = prep.channels.filter((c) => ids.includes(c.id))
  return (
    <section className="result">
      <h3>
        {t('Изменено в расчёте', 'Changed in calculation')} · {recordCount(prep.changes.length, t)}
      </h3>
      {cells.length > 0 && (
        <div>
          <Table
            label={t('Сравнение значений channel', 'Channel values')}
            rows={[
              ['№', t('До', 'Before'), t('После', 'After')],
              ...cells.map((c) => [String(c.id), showValue(c.before), showValue(c.after)]),
            ]}
          />
          <div className="inline">
            <p className="caption">{symbols(t)}</p>
            <button className="link" onClick={() => show({ kind: 'rows', title: 'channel', ids })}>
              {t('Оригинал', 'Original')} {listIds(ids)}
              <Icon>↗</Icon>
            </button>
          </div>
        </div>
      )}
      <p>
        {t('Различных названий без пропусков', 'Distinct nonempty labels')} — {prep.distinctBefore} →{' '}
        {prep.distinctAfter}. {t('Пустых полей', 'Empty fields')} — {prep.emptyBefore} →{' '}
        {prep.emptyAfter}.
      </p>
      <p className="caption">
        {t(
          'Оригинал V1 не изменён. Все совпавшие записи остаются в основном расчёте.',
          'V1 is unchanged. All matching records are kept in the baseline.',
        )}
      </p>
    </section>
  )
}

export function Chart({ counts, label }: { counts: Comparison; label: string }) {
  const { p, t, show, state } = useStudy()
  return (
    <figure className="chart">
      <figcaption>
        <b>{label}</b>
        <span>
          {recordCount(counts.total, t)} · {p.source.version}
        </span>
      </figcaption>
      {counts.buckets.map((b) => (
        <button
          key={b.value}
          className="bar-row"
          disabled={!b.count}
          onClick={() => show({ kind: 'rows', title: channelName(b.value, t), ids: b.ids })}
        >
          <span>{channelName(b.value, t)}</span>
          <span className="track" aria-hidden="true">
            <span
              className="fill"
              style={{ width: `${counts.total ? (100 * b.count) / counts.total : 0}%` }}
            />
          </span>
          <b>{b.count}</b>
          <span className="share">{percent(b.count, counts.total, state.lang)}</span>
          <Icon>{b.count ? '↗' : ''}</Icon>
        </button>
      ))}
      <p className="caption">
        {t(
          'Полоса показывает долю записей. Нажми на неё, чтобы открыть строки из',
          'Bar length shows record share. Select a bar to see rows in',
        )}{' '}
        {p.source.name}.
      </p>
    </figure>
  )
}

export function Answer() {
  const { p, t, state, show } = useStudy()
  const comparison = current(p, 'compare')!
  const finding = current(p, 'conclusion')!
  const quality = current(p, 'quality')!
  const empty = comparison.buckets.find((b) => b.value === '')!
  const headline = demoGuide.explain(comparison, finding, state.lang)
  return (
    <>
      <section className="answer">
        <h2>{headline}</h2>
        <div className="impact">
          <p>{missingImpact(finding, comparison, t)}</p>
          {!!empty.count && (
            <button
              className="link"
              onClick={() =>
                show({ kind: 'rows', title: t('Канал не указан', 'Missing channel'), ids: empty.ids })
              }
            >
              {t(empty.count === 1 ? 'Строка' : 'Строки', empty.count === 1 ? 'Row' : 'Rows')}{' '}
              {listIds(empty.ids)} <Icon>↗</Icon>
            </button>
          )}
        </div>
      </section>
      <Chart counts={comparison} label={t('Записи по каналам', 'Records by channel')} />
      <section className="limits">
        <h3>{t('Что важно учесть', 'What to keep in mind')}</h3>
        <p>{limitation(t)}</p>
        {!!quality.participants.length && (
          <button
            className="link"
            onClick={() =>
              show({
                kind: 'rows',
                title: t('Совпавшие записи', 'Matching records'),
                ids: quality.participants,
              })
            }
          >
            {t('Совпадающие строки учтены', 'Matching rows included')} · {listIds(quality.participants)}
            <Icon>↗</Icon>
          </button>
        )}
        <p className="caption">
          {t('Правило для channel', 'Channel rule')} · {trimLabel(comparison.method, t)}.{' '}
          {t('Исходный файл не изменён.', 'Source file unchanged.')}
        </p>
      </section>
    </>
  )
}

export function Result({ step }: { step: Step }) {
  const { p, t, send, show } = useStudy()
  switch (step) {
    case 'data':
      return <DataResult />
    case 'quality':
      return <AuditResult />
    case 'prepare':
      return <PreparationResult />
    case 'compare':
      return (
        <Chart counts={current(p, 'compare')!} label={t('Записи по каналам', 'Records by channel')} />
      )
    case 'extra': {
      const extra = current(p, 'extra')!
      return (
        <>
          <Chart counts={current(p, 'compare')!} label={t('Основной расчёт', 'Baseline')} />
          <Chart counts={extra} label={t('Без повторов', 'Without repeats')} />
          {extra.omitted.length ? (
            <button
              className="link"
              onClick={() =>
                show({
                  kind: 'rows',
                  title: t('Исключены из сценария', 'Excluded from scenario'),
                  ids: extra.omitted,
                })
              }
            >
              {t('Исключены только из сценария', 'Excluded only from scenario')} ·{' '}
              {listIds(extra.omitted)} <Icon>↗</Icon>
            </button>
          ) : (
            <p>{t('Повторов не найдено.', 'No repeats found.')}</p>
          )}
          <button className="outline" onClick={() => send({ type: 'select', step: 'compare' })}>
            {t('К основному расчёту', 'Back to baseline')}
          </button>
        </>
      )
    }
    case 'conclusion':
      return <Answer />
  }
}
