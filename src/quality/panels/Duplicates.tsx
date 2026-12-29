import { useState } from 'react'
import { get } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Loading, Notice } from '../../projects/shared.tsx'
import { normalizationLabels } from '../ruleLabels.ts'
import type { Ready, Match, GroupPage } from '../types.ts'
import { Matrix, Pages, useNumbers } from '../Charts.tsx'
import { Link } from './shared.tsx'
import { label } from '../words.ts'

function GroupDetail({ match, props }: { match: Match; props: Ready }) {
  const { run, data, base, rows } = props
  const { n, t, pct } = useNumbers()
  const [offset, setOffset] = useState(0)
  const [extra, setExtra] = useState(false)
  const limit = 20
  const { mode, groups } = match
  const path = groups
    ? base +
      '/' +
      run.id +
      '/groups?' +
      new URLSearchParams({ mode, offset: String(offset), limit: String(limit), extra: String(extra) })
    : ''
  const { value, error, refresh } = useResource<GroupPage>(path, (signal) => get(path, signal))
  const title = label(mode, t)
  const used = data.rows - match.excluded
  const missingKey = run.findings.find((f) => f.code === 'missingKey')
  const fields = (cols: number[]) => cols.map((c) => data.columns[c]).join(' + ')
  const norm = normalizationLabels(t)
  return (
    <section className="qp-block">
      <h3>{title}</h3>
      {mode === 'exact' && (
        <p>
          {t(
            'Совпадают все исходные поля, включая регистр и пробелы. Служебный номер записи исключён.',
            'All original fields match, including case and spaces. Record numbers are excluded.',
          )}
        </p>
      )}
      {mode === 'normalized' && (
        <>
          <p>
            {t('Игнорируем различия', 'Differences ignored')} ·{' '}
            {run.settings.normalize.map((k) => norm[k]).join(', ')}
          </p>
          <div>
            <Link
              open={
                match.extra
                  ? () =>
                      rows(
                        { mode, category: 'extra' },
                        t('Группы с дополнительными повторами', 'Groups with additional repeats'),
                      )
                  : undefined
              }
            >
              {t('Дополнительных повторов', 'Additional repeats')} · {n(match.extra)}
            </Link>
          </div>
          {!!match.extra && (
            <label className="qp-check">
              <input
                type="checkbox"
                checked={extra}
                onChange={(e) => {
                  setExtra(e.target.checked)
                  setOffset(0)
                }}
              />
              {t(
                'Показать только группы с дополнительными повторами',
                'Only groups with additional repeats',
              )}
            </label>
          )}
        </>
      )}
      {(mode === 'key' || mode === 'conflict') && (
        <>
          <p>
            {t('Ключ', 'Key')} · {fields(run.settings.keys)}
          </p>
          {mode === 'conflict' && (
            <p>
              {t('Ожидаем одинаковые значения', 'Expected to agree')} · {fields(run.settings.constant)}
            </p>
          )}
          <div>
            <Link
              open={
                missingKey
                  ? () => rows({ finding: missingKey.id }, t('Неполный ключ', 'Incomplete key'))
                  : undefined
              }
            >
              {t('Исключено из проверки из-за пропуска в ключе', 'Excluded due to incomplete key')} ·{' '}
              {n(match.excluded)}
            </Link>
          </div>
        </>
      )}
      {groups === 0 ? (
        <p className="caption">
          {!used
            ? t('Нет записей для сравнения.', 'No eligible records.')
            : t('Совпадений по этим условиям нет.', 'No matches under these criteria.')}
        </p>
      ) : error ? (
        <Notice error={error} retry={refresh} />
      ) : !value ? (
        <Loading />
      ) : (
        <>
          <p className="caption">
            {t(
              'Открой группу для сравнения всех её строк. Номер группы совпадает с номером первой записи.',
              'Open a group to compare all its records. Group numbers refer to the first record.',
            )}
          </p>
          <Matrix
            caption={title}
            numeric="afterLabel"
            labels={[
              t('Группа', 'Group'),
              t('Записей', 'Records'),
              t('Доля среди проверенных', 'Share of eligible records'),
              t('Сверх первой', 'Beyond first'),
            ]}
            rows={value.items.map((item) => [
              <Link open={() => rows({ mode, group: item.group }, title + ' · № ' + n(item.first))}>
                № {n(item.first)} ↗
              </Link>,
              n(item.size),
              pct(item.size, used),
              n(item.size - 1),
            ])}
          />
          <Pages offset={offset} step={limit} count={value.total} move={setOffset} />
        </>
      )}
    </section>
  )
}

export function Duplicates(props: Ready) {
  const { run, data, rows } = props
  const { n, t, fraction } = useNumbers()
  const [mode, choose] = useState(run.matches[0]?.mode)
  const selected = run.matches.find((m) => m.mode === mode) ?? run.matches[0]
  if (!selected)
    return (
      <p className="caption">
        {t('В этом запуске сравнение строк пропущено.', 'Record matching was skipped in this run.')}
      </p>
    )
  return (
    <>
      <div className="qp-block">
        <p>
          {t(
            'Совпадение само по себе не доказывает ошибку. Все записи сохранены. Повторы считаем сверх одной записи в каждой группе.',
            'A match alone does not establish an error. All records are retained. Repeats count records beyond the first in each group.',
          )}
        </p>
        <Matrix
          caption={t('Виды совпадений', 'Match types')}
          numeric="afterLabel"
          labels={[
            t('Проверка', 'Check'),
            t('Групп', 'Groups'),
            t('Записей в группах', 'Records in groups'),
            t('Повторы', 'Repeats'),
          ]}
          rows={run.matches.map((m) => [
            <button
              type="button"
              className="qp-link"
              aria-pressed={selected.mode === m.mode}
              onClick={() => choose(m.mode)}
            >
              {label(m.mode, t)}
            </button>,
            n(m.groups),
            <Link open={m.participants ? () => rows({ mode: m.mode }, label(m.mode, t)) : undefined}>
              {fraction(m.participants, data.rows - m.excluded)}
            </Link>,
            fraction(m.repeats, data.rows - m.excluded),
          ])}
        />
      </div>
      <GroupDetail key={selected.mode} match={selected} props={props} />
    </>
  )
}
