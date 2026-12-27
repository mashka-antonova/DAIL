import { useState, useRef, type ReactNode } from 'react'
import { useFocusedColumn } from '../assistant/Ask.tsx'
import { useDail } from '../ui.tsx'
import { bytes, get, separator } from '../projects/api.ts'
import { useResource } from '../projects/library.ts'
import { Loading, Notice } from '../projects/shared.tsx'
import type {
  Finding,
  FrequencyPage,
  GroupPage,
  PanelProps,
  Profile,
  Run,
  Match,
  Tab,
} from './types.ts'
import { label } from './words.ts'
import { Bars, Distribution, Heatmap, Matrix, Pages, useNumbers } from './Charts.tsx'
import { Options, describeRule, normalizationLabels, formatName } from './Settings.tsx'
import './panels.css'

export { Settings } from './Settings.tsx'

type Ready = PanelProps & { run: Run }
type ColumnProps = Ready & { p: Profile }

function Link({ children, open, title }: { children: ReactNode; open?: () => void; title?: string }) {
  return open ? (
    <button className="qp-link" type="button" onClick={open} title={title}>
      {children}
    </button>
  ) : (
    <>{children}</>
  )
}

function showValue(value: string) {
  return value === ''
    ? '∅'
    : value
        .replace(/^( +)|( +)$/g, (m) => '␣'.repeat(m.length))
        .replaceAll('\t', '⇥')
        .replaceAll('\n', '↵')
        .replaceAll('\r', '␍')
        .replaceAll('\u00a0', '⍽')
}

function Facts({ items }: { items: [string, ReactNode, (() => void)?][] }) {
  return (
    <dl className="qp-facts">
      {items.map(([name, value, open]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            <Link open={open}>{value}</Link>
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Source({ data }: Pick<PanelProps, 'data'>) {
  const { t, state } = useDail()
  return (
    <details className="qp-info">
      <summary>{t('Сведения об исходном CSV', 'Source CSV details')}</summary>
      <p className="qp-source">
        <span>{data.name}</span>
        <span>{bytes(data.bytes, state.lang)}</span>
        <span>
          {t('Кодировка', 'Encoding')} · {data.encoding.toUpperCase()}
        </span>
        <span>
          {t('Разделитель', 'Delimiter')} · {separator(data.delimiter, t)}
        </span>
      </p>
    </details>
  )
}

function MissingChart({ run, data, rows, go, compact = false }: Ready & { compact?: boolean }) {
  const { t, n } = useNumbers()
  const ordered = run.profiles.slice().sort((a, b) => b.missing - a.missing)
  const visible = compact ? ordered.slice(0, 6) : ordered
  const title = t('Пропуски по столбцам', 'Missing by column')
  return (
    <div className="qp-stack">
      <Bars
        title={title}
        axis={t('Доля от всех записей', 'Share of all records') + ' · ' + n(data.rows)}
        rate
        total={data.rows}
        items={visible.map((p) => ({
          name: data.columns[p.index]!,
          value: p.missing,
          open: p.missing
            ? () =>
                rows({ column: p.index, category: 'missing' }, data.columns[p.index] + ' · ' + title)
            : undefined,
        }))}
      />
      {visible.length < ordered.length && (
        <div>
          <Link open={() => go('missing')}>{t('Все столбцы', 'All columns')} →</Link>
        </div>
      )}
    </div>
  )
}

function Overview({ props, filterType }: { props: Ready; filterType: (type: string) => void }) {
  const { run, data, go, rows } = props
  const { n, pct, t } = useNumbers()
  const { missing, profiles, matches } = run
  const cells = data.rows * data.columns.length
  const exact = matches.find((m) => m.mode === 'exact')
  const types = [...new Set(profiles.map((p) => p.type))]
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
          items={types.map((type) => ({
            name: label(type, t),
            value: profiles.filter((p) => p.type === type).length,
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

function FindingLinks({ items, props }: { items: Finding[]; props: Ready }) {
  const { t, n } = useNumbers()
  return (
    <div className="qp-flags">
      {items.map((f) => {
        const names = f.columns.map((c) => props.data.columns[c]).join(', ')
        const name = f.ruleId
          ? props.run.settings.rules.find((r) => r.id === f.ruleId)?.name
          : label(f.code, t)
        return (
          <button
            type="button"
            key={f.id}
            onClick={() => props.finding(f)}
            data-severity={f.severity}
            title={names + ' · ' + label(f.severity, t)}
          >
            <span>
              {name}
              {f.columns.length === 1 ? ' · ' + names : ''}
            </span>
            {f.code !== 'header' && <b>{n(f.count)}</b>}
          </button>
        )
      })}
    </div>
  )
}

function Frequency({ base, data, p, run, rows }: ColumnProps) {
  const { n, pct, t } = useNumbers()
  const [sort, setSort] = useState('count')
  const [desc, setDesc] = useState(true)
  const [q, setQ] = useState('')
  const [offset, setOffset] = useState(0)
  const limit = 20
  const column = p.index
  const path =
    base +
    '/' +
    run.id +
    '/frequency?' +
    new URLSearchParams({
      column: String(column),
      sort,
      desc: String(desc),
      q,
      offset: String(offset),
      limit: String(limit),
    })
  const { value, error, refresh } = useResource<FrequencyPage>(path, (signal) => get(path, signal))
  const title = t('Таблица частот', 'Frequency table')
  const open = (v: string) => rows({ column, value: v }, data.columns[column] + ' · ' + showValue(v))
  return (
    <>
      {!!p.top.length && (
        <Bars
          title={t('Частые значения', 'Most frequent values')}
          axis={t('Среди заполненных значений', 'Of all filled values') + ' · ' + n(p.filled)}
          total={p.filled}
          items={p.top.map((i) => ({
            name: showValue(i.value),
            value: i.count,
            open: 'truncated' in i && i.truncated ? undefined : () => open(i.value),
          }))}
        />
      )}
      <div className="qp-stack">
        <h3>{title}</h3>
        <div className="qp-toolbar">
          <label>
            {t('Поиск по значениям', 'Search values')}
            <input
              type="search"
              maxLength={200}
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setOffset(0)
              }}
            />
          </label>
          <label>
            {t('Сортировать по', 'Sort by')}
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value)
                setOffset(0)
              }}
            >
              <option value="count">{t('Частоте', 'Count')}</option>
              <option value="value">{t('Значению', 'Value')}</option>
            </select>
          </label>
          <button
            type="button"
            className="outline"
            onClick={() => {
              setDesc(!desc)
              setOffset(0)
            }}
          >
            {desc ? t('↓ По убыванию', '↓ Descending') : t('↑ По возрастанию', '↑ Ascending')}
          </button>
        </div>
        {error ? (
          <Notice error={error} retry={refresh} />
        ) : !value ? (
          <Loading />
        ) : (
          <>
            {value.total > 0 && (
              <Matrix
                caption={title}
                numeric={[1, 2]}
                labels={[
                  t('Значение', 'Value'),
                  t('Записи', 'Records'),
                  t('Доля от всех', 'Share of all') + ' · ' + n(data.rows),
                  t('Пропуск', 'Missing'),
                ]}
                rows={value.items.map((item) => [
                  <Link open={() => open(item.value)}>
                    <code>{showValue(item.value)}</code>
                  </Link>,
                  n(item.count),
                  pct(item.count, data.rows),
                  item.missing ? t('Да', 'Yes') : '—',
                ])}
              />
            )}
            <Pages offset={offset} step={limit} count={value.total} move={setOffset} />
          </>
        )}
      </div>
    </>
  )
}

function Statistics({ run, p, data, rows }: ColumnProps) {
  const { n, t, fraction } = useNumbers()
  const column = p.index
  const s = p.stats
  if (!s) return null
  const show = (category: string, name: string) => () =>
    rows({ column, category }, data.columns[column] + ' · ' + name)
  const outside = t('Потенциальные выбросы', 'Potential outliers')
  const lower = s.lower,
    upper = s.upper
  return (
    <section className="qp-stack">
      <h3>{t('Описательная статистика', 'Descriptive statistics')}</h3>
      <Facts
        items={[
          [t('Наблюдения', 'Observations'), n(s.n), show('numeric', t('Числа', 'Numbers'))],
          [t('Минимум', 'Min'), n(s.min)],
          [t('Максимум', 'Max'), n(s.max)],
          [t('Размах', 'Range'), n(s.range)],
          [t('Среднее', 'Mean'), n(s.mean)],
          [t('Медиана', 'Median'), n(s.median)],
          [t('Мода', 'Mode'), n(s.mode)],
          [t('Дисперсия', 'Variance'), n(s.variance)],
          [t('Стандартное отклонение', 'Standard deviation'), n(s.std)],
          [t('Нижний квартиль (Q1)', 'Lower quartile (Q1)'), n(s.q1)],
          [t('Верхний квартиль (Q3)', 'Upper quartile (Q3)'), n(s.q3)],
          [t('Размах между квартилями', 'Interquartile range'), n(s.iqr)],
          ...([1, 5, 95, 99] as const).map((p): [string, string] => [
            t(p + '-й процентиль', 'Percentile ' + p),
            n(s[`p${p}`]),
          ]),
          [
            t('Нули', 'Zeros'),
            fraction(s.zero, s.n),
            s.zero ? show('zero', t('Нули', 'Zeros')) : undefined,
          ],
          [
            t('Отрицательные', 'Negative'),
            fraction(s.negative, s.n),
            s.negative ? show('negative', t('Отрицательные', 'Negative')) : undefined,
          ],
          [
            outside,
            lower == null || upper == null
              ? t('Не определены', 'Undefined')
              : fraction(s.outliers, s.n),
            s.outliers ? show('outlier', outside) : undefined,
          ],
        ]}
      />
      <details className="qp-info">
        <summary>{t('Как рассчитаны показатели', 'How metrics are calculated')}</summary>
        <p>
          {t(
            'Основа — распознанные числа без пропусков. Дисперсия считается для всей совокупности с делением на число наблюдений. Если несколько значений встречаются одинаково часто, мода — наименьшее из них. Без повторов мода не указана.',
            'Uses parsed numbers excluding missing values. Population variance divides by the observation count. Tied modes use the lowest value. No mode is shown without repeats.',
          )}
        </p>
        <p>
          {t(
            'Для доли p берём позицию (n − 1) × p в отсортированном ряду, начиная с нуля. Между соседними значениями используем линейную интерполяцию. Границы для выбросов',
            'For a proportion p, the zero-based position in sorted data is (n − 1) × p. Intermediate values use linear interpolation. Outlier limits',
          )}{' '}
          · Q1 − {n(run.settings.thresholds.iqr)} × IQR … Q3 + {n(run.settings.thresholds.iqr)} × IQR.
          {t('Размах между квартилями', 'Interquartile range')} IQR = Q3 − Q1.
        </p>
      </details>
      <Distribution
        stats={s}
        open={(bin) =>
          rows(
            { column, bin },
            data.columns[column] + ' · ' + t('Интервал', 'Interval') + ' ' + (bin + 1),
          )
        }
        show={show('outlier', outside)}
      />
    </section>
  )
}

function ColumnDetail(props: ColumnProps) {
  const { p, run, data, rows } = props
  const { n, t, fraction } = useNumbers()
  const column = p.index
  const findings = run.findings.filter((f) => f.columns.includes(column))
  const filter = (category: string, title: string) => () =>
    rows({ column, category }, data.columns[column] + ' · ' + title)
  const repeated = p.filled - p.singletons
  return (
    <div className="qp-block">
      <div className="qp-row">
        <h2>{data.columns[column]}</h2>
        <span className="caption">
          {label(p.type, t)} · {label(p.role, t)}
        </span>
      </div>
      <Facts
        items={[
          [
            t('Заполнено', 'Filled'),
            fraction(p.filled, data.rows),
            p.filled ? filter('filled', t('Заполнено', 'Filled')) : undefined,
          ],
          [
            t('Пропуски', 'Missing'),
            fraction(p.missing, data.rows),
            p.missing ? filter('missing', t('Пропуски', 'Missing')) : undefined,
          ],
          [
            t('Различных среди заполненных', 'Distinct among filled'),
            fraction(p.distinct, p.filled),
            p.distinct
              ? filter(
                  'distinct',
                  t(
                    'Первая запись с каждым заполненным значением',
                    'First record for each distinct non-missing value',
                  ),
                )
              : undefined,
          ],
          [
            t('Встречаются один раз', 'Occur once'),
            fraction(p.singletons, p.filled),
            p.singletons ? filter('singleton', t('Встречаются один раз', 'Occur once')) : undefined,
          ],
          [
            t('Участвуют в повторах', 'Part of repeated groups'),
            fraction(repeated, p.filled),
            repeated ? filter('repeated', t('Участвуют в повторах', 'Repeated values')) : undefined,
          ],
          [t('Длина · минимум', 'Min length'), n(p.minLength)],
          [t('Максимум', 'Max length'), n(p.maxLength)],
          [t('Средняя длина', 'Mean length'), n(p.meanLength)],
        ]}
      />
      {p.time && (
        <Facts
          items={[
            [t('Начало', 'From'), p.time.min],
            [t('Конец', 'To'), p.time.max],
            [t('Разница', 'Span'), p.time.span],
          ]}
        />
      )}
      {!!p.examples.length && (
        <div className="qp-examples">
          <strong>{t('Примеры', 'Examples')}</strong>
          {p.examples.map((v, i) => (
            <Link
              key={i}
              open={
                v.length > 4096
                  ? undefined
                  : () => rows({ column, value: v }, data.columns[column] + ' · ' + showValue(v))
              }
            >
              <code>{showValue(v)}</code>
            </Link>
          ))}
        </div>
      )}
      {!!findings.length && (
        <>
          <p className="caption">
            {t(
              'Выбери находку, чтобы посмотреть связанные строки и рекомендации.',
              'Choose a finding for related records and recommendations.',
            )}
          </p>
          <FindingLinks items={findings} props={props} />
        </>
      )}
      <Statistics {...props} />
      <Frequency {...props} />
    </div>
  )
}

function Columns({ props, initialType }: { props: Ready; initialType: string }) {
  const { run, data } = props
  const { n, t, fraction, pct } = useNumbers()
  const [search, query] = useState('')
  const [type, filter] = useState(initialType)
  const [sort, order] = useState('index')
  const [selected, select] = useState<number>()
  const detail = useRef<HTMLDivElement>(null)
  const counts = run.profiles.map((p) => run.findings.filter((f) => f.columns.includes(p.index)).length)
  const visible = run.profiles.filter(
    (p) =>
      (!type || p.type === type) && data.columns[p.index]!.toLowerCase().includes(search.toLowerCase()),
  )
  const list = visible.sort((a, b) =>
    sort === 'name'
      ? data.columns[a.index]!.localeCompare(data.columns[b.index]!)
      : sort === 'missing'
        ? b.missing - a.missing
        : sort === 'issues'
          ? counts[b.index]! - counts[a.index]!
          : sort === 'distinct'
            ? b.distinct - a.distinct
            : a.index - b.index,
  )
  const shown = visible.find((p) => p.index === selected) ?? list[0]
  useFocusedColumn(shown ? 'c' + shown.index : undefined)
  const open = (p: Profile) => {
    select(p.index)
    requestAnimationFrame(() => detail.current?.focus())
  }
  const title = t('Профили столбцов', 'Column profiles')
  return (
    <>
      <div className="qp-block">
        <div className="qp-toolbar">
          <label>
            {t('Поиск по названию', 'Search columns')}
            <input type="search" value={search} onChange={(e) => query(e.target.value)} />
          </label>
          <label>
            {t('Тип данных', 'Data type')}
            <select value={type} onChange={(e) => filter(e.target.value)}>
              <option value="">{t('Все типы', 'All types')}</option>
              {[...new Set(run.profiles.map((p) => p.type))].map((id) => (
                <option key={id} value={id}>
                  {label(id, t)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Порядок', 'Order')}
            <select value={sort} onChange={(e) => order(e.target.value)}>
              <option value="index">{t('Как в CSV', 'CSV order')}</option>
              <option value="name">{t('По названию', 'By name')}</option>
              <option value="missing">{t('Больше пропусков', 'Most missing')}</option>
              <option value="issues">{t('Больше находок', 'Most findings')}</option>
              <option value="distinct">{t('Больше разных значений', 'Most distinct values')}</option>
            </select>
          </label>
        </div>
        {list.length ? (
          <Matrix
            caption={title}
            numeric={[2, 3, 4, 5]}
            labels={[
              t('Столбец', 'Column'),
              t('Тип', 'Type'),
              t('Заполнено', 'Filled'),
              t('Различных', 'Distinct'),
              t('Уникальность', 'Uniqueness'),
              t('Находки', 'Findings'),
            ]}
            rows={list.map((p) => [
              <button
                type="button"
                className="qp-link"
                aria-pressed={p.index === shown?.index}
                onClick={() => open(p)}
              >
                {data.columns[p.index]}
              </button>,
              label(p.type, t),
              fraction(p.filled, data.rows),
              n(p.distinct),
              pct(p.distinct, p.filled),
              n(counts[p.index]),
            ])}
          />
        ) : (
          <p className="caption">
            {t('По этим условиям столбцов нет.', 'No columns match the filters.')}
          </p>
        )}
        <p className="caption">
          {t(
            'Уникальность — число разных значений, делённое на число заполненных ячеек. Открой столбец, чтобы увидеть его профиль.',
            'Uniqueness is the distinct count divided by filled cells. Select a column to view its profile.',
          )}
        </p>
      </div>
      {shown && (
        <div ref={detail} className="qp-focus" tabIndex={-1}>
          <ColumnDetail key={shown.index} p={shown} {...props} />
        </div>
      )}
    </>
  )
}

function Missing(props: Ready) {
  const { run, data, rows } = props
  const { n, t, fraction, pct } = useNumbers()
  const { missing, profiles } = run
  const total = data.rows
  const counts = missing.distribution
    .map((count, i) => ({
      name: n(i),
      value: count,
      open: () =>
        rows({ missingCount: i }, t('Пропусков в записи', 'Missing per record') + ' · ' + n(i)),
    }))
    .filter((item) => item.value)
  const patterns = missing.patterns
  const dictionary = profiles.flatMap((p) => p.tokens.map((token) => ({ column: p.index, ...token })))
  const perColumn = t('Пропуски по столбцам', 'Missing by column')
  const perRow = t('Пропуски по строкам', 'Missing by record')
  const categories = {
    empty: t('Пустые', 'Empty'),
    space: t('Пробелы', 'Whitespace'),
    token: t('Обозначения', 'Markers'),
    service: t('Служебные', 'Special'),
    filled: t('Заполнено', 'Filled'),
  }
  const cat = Object.keys(categories) as (keyof typeof categories)[]
  const empty = profiles.reduce((sum, p) => sum + p.empty, 0)
  const cells = total * profiles.length
  const full = missing.distribution[profiles.length] ?? 0
  const [tokenOffset, move] = useState(0)
  return (
    <>
      <div className="qp-block">
        <h3>{t('Сколько данных пропущено', 'Missing data')}</h3>
        <Facts
          items={[
            [t('Только пустые ячейки', 'Empty cells only'), fraction(empty, cells)],
            [
              t('Пропуски по выбранным правилам', 'Missing under selected rules'),
              fraction(missing.total, cells),
            ],
            [
              t('Строки с пропусками', 'Incomplete records'),
              fraction(total - missing.complete, total),
              total !== missing.complete
                ? () => rows({ category: 'anyMissing' }, t('Строки с пропусками', 'Incomplete records'))
                : undefined,
            ],
            [
              t('Все поля пропущены', 'All fields missing'),
              fraction(full, total),
              full
                ? () =>
                    rows(
                      { missingCount: profiles.length },
                      t('Все поля пропущены', 'All fields missing'),
                    )
                : undefined,
            ],
          ]}
        />
        <div className="qp-two">
          <MissingChart {...props} />
          <Bars
            title={perRow}
            axis={t(
              'Слева — пропусков в одной записи, справа — число таких записей',
              'Left · missing fields per record. Right · record count',
            )}
            items={counts}
            total={total}
          />
        </div>
        <Matrix
          caption={perColumn}
          numeric="afterLabel"
          labels={[
            t('Столбец', 'Column'),
            ...Object.values(categories),
            t('Пропущено по правилам', 'Missing by rule'),
          ]}
          rows={profiles.map((p) => [
            data.columns[p.index],
            ...cat.map((category) => (
              <Link
                open={
                  p[category]
                    ? () =>
                        rows(
                          { category, column: p.index },
                          data.columns[p.index] + ' · ' + categories[category],
                        )
                    : undefined
                }
              >
                {n(p[category])}
              </Link>
            )),
            <Link
              open={
                p.missing
                  ? () =>
                      rows(
                        { column: p.index, category: 'missing' },
                        data.columns[p.index] + ' · ' + perColumn,
                      )
                  : undefined
              }
            >
              {fraction(p.missing, total)}
            </Link>,
          ])}
        />
        <p className="caption">
          {t(
            'Обозначения и служебные значения могут входить в число заполненных ячеек. Итог зависит от выбранных категорий.',
            'Markers and special values may count as filled cells. Totals depend on selected categories.',
          )}
        </p>
        {!!dictionary.length && (
          <details className="qp-info">
            <summary>
              {t('Все найденные обозначения', 'All detected markers')} · {n(dictionary.length)}
            </summary>
            <Matrix
              caption={t('Обозначения', 'Markers')}
              numeric={[2, 3]}
              labels={[
                t('Столбец', 'Column'),
                t('Обозначение', 'Marker'),
                t('Число', 'Count'),
                t('Доля от всех записей', 'Share of all records'),
              ]}
              rows={dictionary
                .slice(tokenOffset, tokenOffset + 20)
                .map((item) => [
                  data.columns[item.column],
                  <Link
                    open={() =>
                      rows(
                        { column: item.column, category: 'marker', value: item.value },
                        data.columns[item.column] + ' · ' + item.value,
                      )
                    }
                  >
                    {showValue(item.value)}
                  </Link>,
                  n(item.count),
                  pct(item.count, total),
                ])}
            />
            <Pages offset={tokenOffset} count={dictionary.length} step={20} move={move} />
          </details>
        )}
      </div>
      <div className="qp-block">
        <Heatmap
          columns={data.columns}
          matrix={missing.heat}
          total={total}
          select={(a, b) => rows({ missingAll: [a, b] }, data.columns[a] + ' × ' + data.columns[b])}
        />
        {!!patterns.length && (
          <>
            <h3>{t('Частые сочетания пропусков', 'Common missing patterns')}</h3>
            <p className="caption">
              {t(
                'До 50 самых частых сочетаний. В остальных столбцах этих записей есть данные.',
                'Up to 50 most common patterns. The remaining fields in those records are filled.',
              )}
            </p>
            <Matrix
              caption={perRow}
              numeric="afterLabel"
              labels={[
                t('В каких столбцах нет данных', 'Missing fields'),
                t('Число записей', 'Records'),
                t('Доля от всех', 'Share of all'),
              ]}
              rows={patterns.map(({ columns, count }) => {
                const title = columns.map((i) => data.columns[i]).join(' + ')
                return [
                  <Link open={() => rows({ pattern: columns }, title)}>{title}</Link>,
                  n(count),
                  pct(count, total),
                ]
              })}
            />
          </>
        )}
      </div>
    </>
  )
}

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

function Duplicates(props: Ready) {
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

function Formats(props: Ready) {
  const { run, data, rows } = props
  const { n, t, fraction, pct } = useNumbers()
  const { profiles, settings } = run
  const { style } = settings
  const pick =
    profiles.find((p) => p.ambiguous.length || p.headerIssues.length || p.formats.length > 1)?.index ??
    0
  const [index, select] = useState(pick)
  useFocusedColumn('c' + index)
  const p = profiles[index]!
  const title = t('Типы и форматы', 'Types and formats')
  const related = run.findings.filter(
    (f) =>
      f.columns.includes(index) &&
      [
        'ambiguous',
        'leading',
        'mixedFormat',
        'mixed',
        'invalid',
        'invisible',
        'case',
        'spaces',
        'header',
        'identifier',
        'precision',
        'units',
        'timezone',
      ].includes(f.code),
  )
  const header = (it: Profile) => it.headerIssues.map((code) => label(code, t)).join(' · ')
  const detail = useRef<HTMLDivElement>(null)
  const open = (i: number) => {
    select(i)
    requestAnimationFrame(() => detail.current?.focus())
  }
  const region = (settings.overrides[index] ?? settings.global).region
  return (
    <>
      <div className="qp-block">
        <h3>
          {t('Названия столбцов', 'Column names')} · {style}
        </h3>
        <p className="caption">
          {t(
            'Исходные заголовки сохранены. Если предложения совпадают, выбери разные названия в «Подготовке».',
            'Original headers are preserved. If suggestions match, choose different names in Preparation.',
          )}
        </p>
        <Matrix
          caption={t('Заголовки', 'Headers')}
          labels={[
            t('Исходное название', 'Original'),
            t('Предложение', 'Suggested'),
            t('Что проверить', 'Check'),
          ]}
          rows={profiles.map((it) => [
            <Link open={() => open(it.index)}>
              <code>{showValue(data.columns[it.index]!)}</code>
            </Link>,
            <code>{it.suggested}</code>,
            <div className="qp-wrap">{header(it) || '—'}</div>,
          ])}
        />
      </div>
      <div className="qp-block">
        <h3>{title}</h3>
        <Matrix
          caption={title}
          numeric={[3, 4]}
          labels={[
            t('Столбец', 'Column'),
            t('Тип', 'Type'),
            t('Роль', 'Role'),
            t('Совпало с форматом', 'Matched'),
            t('Форматов', 'Formats'),
          ]}
          rows={profiles.map((it) => [
            <button
              type="button"
              className="qp-link"
              aria-pressed={it.index === index}
              onClick={() => open(it.index)}
            >
              {data.columns[it.index]}
            </button>,
            label(it.type, t),
            label(it.role, t),
            fraction(it.matched, it.filled),
            n(it.formats.length),
          ])}
        />
        <div className="qp-stack qp-focus" tabIndex={-1} ref={detail}>
          <div className="qp-row">
            <h3>{data.columns[index]}</h3>
            <span>
              {t('Регион', 'Region')} · {region === 'auto' ? t('Авто', 'Auto') : region.toUpperCase()}
            </span>
          </div>
          {!!p.formats.length ? (
            <Matrix
              caption={title}
              numeric="afterLabel"
              labels={[
                t('Формат', 'Format'),
                t('Записей', 'Records'),
                t('Доля среди заполненных', 'Share of filled') + ' · ' + n(p.filled),
              ]}
              rows={p.formats.map((item) => [
                <Link
                  open={() =>
                    rows(
                      { column: index, format: item.name },
                      data.columns[index] + ' · ' + formatName(item.name, t),
                    )
                  }
                >
                  {formatName(item.name, t)}
                </Link>,
                n(item.count),
                pct(item.count, p.filled),
              ])}
            />
          ) : (
            <p className="caption">{t('Нет заполненных значений.', 'No filled values.')}</p>
          )}
          {!!p.ambiguous.length && (
            <>
              <h3>{t('Примеры разных трактовок', 'Examples of ambiguous values')}</h3>
              <Matrix
                caption={t('Варианты', 'Interpretations')}
                labels={[t('Значение', 'Value'), t('Возможные трактовки', 'Possible interpretations')]}
                rows={p.ambiguous.map((item) => [
                  <Link
                    open={() =>
                      rows(
                        { column: index, value: item.value },
                        data.columns[index] + ' · ' + item.value,
                      )
                    }
                  >
                    {showValue(item.value)}
                  </Link>,
                  item.choices.join(t(' или ', ' or ')),
                ])}
              />
              <p className="caption">
                {t(
                  'Чтобы выбрать трактовку для следующего запуска, задай регион этого столбца в настройках выше.',
                  'Set this column’s region above to resolve ambiguous values for the next run.',
                )}
              </p>
            </>
          )}
          {!!related.length && <FindingLinks props={props} items={related} />}
        </div>
      </div>
    </>
  )
}

function Anomalies(props: Ready) {
  const { t, n } = useNumbers()
  const { run, data } = props
  const keys = ['rare', 'dominant', 'short', 'long', 'service', 'zero', 'negative', 'outlier']
  const items = run.findings.filter((f) => [...keys, 'precision', 'units', 'timezone'].includes(f.code))
  const [index, select] = useState(
    run.profiles.find((p) => p.stats?.outliers)?.index ?? run.profiles.find((p) => p.stats)?.index ?? 0,
  )
  const p = run.profiles[index]!
  const selected = items.filter((f) => f.columns.includes(index))
  useFocusedColumn('c' + index)
  const detail = useRef<HTMLDivElement>(null)
  function open(i: number) {
    select(i)
    requestAnimationFrame(() => detail.current?.focus())
  }
  const count = (column: Profile, key: string) => {
    const finding = items.find((f) => f.columns[0] === column.index && f.code === key)
    if (finding) return <Link open={() => props.finding(finding)}>{n(finding.count)}</Link>
    if (
      (['zero', 'negative', 'outlier'].includes(key) && !column.stats) ||
      (key === 'outlier' && column.stats?.lower == null) ||
      (key === 'rare' && column.role !== 'category')
    )
      return '—'
    return '0'
  }
  return (
    <>
      <div className="qp-block">
        <h3>{t('Необычные значения', 'Unusual values')}</h3>
        <p className="caption">
          {t(
            'Числа показывают количество записей. Прочерк означает, что показатель не определён. Нули, отрицательные значения и редкие категории могут быть допустимы.',
            'Counts refer to records. A dash indicates an undefined metric. Zeros, negative values and rare categories may be valid.',
          )}
        </p>
        <Matrix
          caption={t('Аномалии по столбцам', 'Anomalies per column')}
          numeric="afterLabel"
          labels={[t('Столбец', 'Column'), ...keys.map((k) => label(k, t))]}
          rows={run.profiles.map((c) => [
            <button
              type="button"
              className="qp-link"
              aria-pressed={c.index === index}
              onClick={() => open(c.index)}
            >
              {data.columns[c.index]}
            </button>,
            ...keys.map((k) => count(c, k)),
          ])}
        />
      </div>
      <div ref={detail} className="qp-block qp-focus" tabIndex={-1}>
        <div className="qp-row">
          <h2>{data.columns[index]}</h2>
          <span className="caption">
            {label(p.type, t)} · {label(p.role, t)}
          </span>
        </div>
        {!!selected.length && <FindingLinks props={props} items={selected} />}
        {p.stats ? (
          <Statistics {...props} p={p} />
        ) : (
          <>
            <p className="caption">
              {t(
                'Проверка выбросов применяется только к количественным данным. Проверь предполагаемую роль и формат во вкладке «Форматы».',
                'Outlier detection only applies to quantitative data. Review the role and format in Formats.',
              )}
            </p>
            <Frequency key={index} {...props} p={p} />
          </>
        )}
      </div>
    </>
  )
}

function Rules(props: Ready) {
  const { n, t, fraction } = useNumbers()
  const { run, data } = props
  if (!run.settings.rules.length)
    return (
      <p className="caption">
        {t('В этом запуске собственных правил не было.', 'This run did not include any custom rules.')}
      </p>
    )
  return (
    <div className="qp-block">
      <h3>{t('Результаты по условиям запуска', 'Results for rules in this run')}</h3>
      <Matrix
        caption={t('Проверка правил', 'Rule checks')}
        numeric={[5]}
        labels={[
          t('Правило', 'Rule'),
          t('Столбец', 'Column'),
          t('Условие', 'Constraint'),
          t('Важность', 'Severity'),
          t('Если пропуск', 'If missing'),
          t('Нарушения', 'Violations'),
        ]}
        rows={run.settings.rules.map((rule) => {
          const checked = run.rules.find((r) => r.id === rule.id)
          const issue = run.findings.find((f) => f.ruleId === rule.id)
          return [
            <div className="qp-wrap">
              {rule.name}
              {rule.description && <small>{rule.description}</small>}
            </div>,
            data.columns[rule.column],
            <div className="qp-wrap">{describeRule(rule, t, n)}</div>,
            label(rule.severity, t),
            rule.kind === 'required' || rule.missing === 'fail'
              ? t('Нарушение', 'Violation')
              : t('Пропустить', 'Skip'),
            !rule.enabled ? (
              t('Выключено', 'Disabled')
            ) : !checked?.enabled ? (
              t('Не запущено', 'Skipped')
            ) : !checked.checked ? (
              t('Нет данных', 'No data')
            ) : (
              <Link open={issue ? () => props.finding(issue) : undefined}>
                {fraction(checked.count, checked.checked)}
              </Link>
            ),
          ]
        })}
      />
      <p className="caption">
        {t(
          'Доля нарушений рассчитана среди записей, к которым применялось правило. После изменения условий запусти аудит снова.',
          'Violation rates use eligible records. Run the audit again after changing the rules.',
        )}
      </p>
    </div>
  )
}

export function Panels(props: PanelProps) {
  const { t } = useDail()
  const { run, tab, go } = props
  const [columnType, filter] = useState('')
  const related = tab !== 'overview' && tab !== 'columns'
  function view(ready: Ready, section: Tab) {
    switch (section) {
      case 'overview':
        return (
          <Overview
            props={ready}
            filterType={(type) => {
              filter(type)
              go('columns')
            }}
          />
        )
      case 'columns':
        return <Columns props={ready} initialType={columnType} />
      case 'missing':
        return <Missing {...ready} />
      case 'duplicates':
        return <Duplicates {...ready} />
      case 'formats':
        return <Formats {...ready} />
      case 'anomalies':
        return <Anomalies {...ready} />
      case 'rules':
        return <Rules {...ready} />
    }
  }
  return (
    <div className="qp qp-stack">
      {related && <Options key={tab} props={props} topic={tab} expanded={!run || tab === 'rules'} />}
      {run?.state === 'done' ? (
        <div className="qp-stack" key={run.id}>
          {view({ ...props, run }, tab)}
        </div>
      ) : (
        !props.busy && (
          <div className="qp-block">
            <h3>{t('Проверка всей таблицы', 'Full table audit')}</h3>
            <p>
              {t(
                'Нажми «Запустить аудит», чтобы проверить пропуски, дубликаты, названия и форматы. В «Плане проверки» можно изменить правила.',
                'Run the audit to check missing values, duplicates, headers and formats. Customize the rules in Audit plan.',
              )}
            </p>
            <p className="caption">
              {t(
                'Исходные значения останутся без изменений. Все расчёты выполняются на этом компьютере.',
                'Source values stay unchanged. All calculations run on this computer.',
              )}
            </p>
            <Source data={props.data} />
          </div>
        )
      )}
    </div>
  )
}
