import { useDail } from '../../ui.tsx'
import { cellText, type Link, type Message, type Table } from '../analyst.ts'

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

export function Relationships({ message }: { message: Message }) {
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
