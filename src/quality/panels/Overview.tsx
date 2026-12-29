import { MissingChart } from './Missing.tsx'
import type { Ready } from '../types.ts'
import { useNumbers, Bars } from '../Charts.tsx'
import { Facts, FindingLinks, Source } from './shared.tsx'
import { label } from '../words.ts'

export function Overview({ props, filterType }: { props: Ready; filterType: (type: string) => void }) {
  const { run, data, go, rows } = props
  const { n, pct, t } = useNumbers()
  const { missing, profiles, matches } = run
  const cells = data.rows * data.columns.length
  const exact = matches.find((m) => m.mode === 'exact')
  const types = new Map<string, number>()
  for (const { type } of profiles) types.set(type, (types.get(type) ?? 0) + 1)
  const blanks = profiles.reduce((sum, p) => sum + p.empty, 0)
  const emptyColumns = profiles.filter((p) => data.rows > 0 && p.empty === data.rows).length
  const emptyRows = run.findings.find((f) => f.code === 'emptyRows')
  const risks = run.findings
    .filter((f) => f.severity !== 'observation' && f.status !== 'accepted' && f.status !== 'resolved')
    .sort(
      (a, b) => Number(b.severity === 'error') - Number(a.severity === 'error') || b.count - a.count,
    )
    .slice(0, 3)
  return (
    <>
      <div className="qp-overview">
        <Facts
          items={[
            [t('Всего ячеек', 'Total cells'), n(cells), () => rows({}, data.name)],
            [
              t('Заполнено', 'Filled'),
              n(cells - missing.total) + ' · ' + pct(cells - missing.total, cells),
            ],
            [
              t('Пропуски', 'Missing'),
              n(missing.total) + ' · ' + pct(missing.total, cells),
              () => go('missing'),
            ],
            [
              t('Группы полных совпадений', 'Groups of exact matches'),
              exact ? n(exact.groups) : t('Пропущено', 'Skipped'),
              exact ? () => go('duplicates') : undefined,
            ],
          ]}
        />
      </div>
      <div className="qp-two">
        <MissingChart {...props} compact />
        <Bars
          title={t('Типы столбцов', 'Column types')}
          axis={t('Всего столбцов', 'Total columns') + ' · ' + n(profiles.length)}
          total={profiles.length}
          items={[...types].map(([type, value]) => ({
            name: label(type, t),
            value,
            open: () => filterType(type),
          }))}
        />
      </div>
      <div className="qp-block">
        <Facts
          items={[
            [t('Пустые ячейки', 'Empty cells'), n(blanks), () => go('missing')],
            [
              t('Пустые строки', 'Empty rows'),
              n(missing.emptyRows),
              emptyRows
                ? () => rows({ finding: emptyRows.id }, t('Пустые строки', 'Empty rows'))
                : undefined,
            ],
            [t('Пустые столбцы', 'Empty columns'), n(emptyColumns), () => go('columns')],
            [
              t('Строки без пропусков', 'Complete records'),
              n(missing.complete),
              missing.complete
                ? () => rows({ missingCount: 0 }, t('Строки без пропусков', 'Complete records'))
                : undefined,
            ],
          ]}
        />
      </div>
      {!!risks.length && (
        <div className="qp-block">
          <h3>{t('С чего начать', 'Where to start')}</h3>
          <FindingLinks props={props} items={risks} />
          <p className="caption">
            {t(
              'Выбери находку, чтобы проверить записи и сохранить решение.',
              'Select a finding to inspect records and save a decision.',
            )}
          </p>
        </div>
      )}
      {data.rows === 0 && (
        <p className="caption">
          {t(
            'Есть только заголовки. Доли и распределения без записей не определены.',
            'Headers only. Rates and distributions need records.',
          )}
        </p>
      )}
      <Source data={data} />
    </>
  )
}
