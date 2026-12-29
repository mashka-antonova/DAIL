import { numericColumns } from '../core/alignment.ts'
import { Icon, useDail } from '../ui.tsx'
export function Modes() {
  const { state, send, t } = useDail()
  return (
    <div className="modes" role="group" aria-label={t('Режим', 'Mode')}>
      <button
        aria-pressed={state.mode === 'research'}
        onClick={() => send({ type: 'mode', mode: 'research' })}
      >
        <Icon>☷</Icon>
        {t('Исследование', 'Research')}
      </button>
      <button
        aria-pressed={state.mode === 'quick'}
        onClick={() => send({ type: 'mode', mode: 'quick' })}
      >
        <Icon>ϟ</Icon>
        {t('Быстрый ответ', 'Quick answer')}
      </button>
    </div>
  )
}

export function ErrorMessage() {
  const { state, send, t } = useDail()
  if (!state.message) return null
  return (
    <div role="alert" className="notice">
      {state.message === 'unsupported'
        ? t(
            'В демо можно ответить только на вопрос о числе записей по каналам погашения купонов. Вернись к примеру, чтобы увидеть расчёт.',
            'This demo only compares coupon redemption records by channel. Use the example question to see the calculation.',
          )
        : state.message === 'source'
          ? t(
              'Выбери демонстрационный файл или возьми готовый пример.',
              'Select the demo source or try the example.',
            )
          : t(
              'Не удалось прочитать данные. Проверь заголовок и формат демонстрационного CSV, затем повтори запуск.',
              'Could not read the data. Check the demo CSV header and formatting, then retry.',
            )}
      {state.message !== 'error' && (
        <button className="link" onClick={() => send({ type: 'example' })}>
          {t('Вернуться к примеру', 'Use example question')}
        </button>
      )}
    </div>
  )
}

export function Table({ rows, label }: { rows: string[][]; label: string }) {
  const values = rows.slice(1)
  const numeric = numericColumns(values)
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
      <table>
        <thead>
          <tr>
            {rows[0]?.map((cell, i) => (
              <th key={i} scope="col" data-number={numeric[i] || undefined}>
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {values.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} data-number={numeric[j] || undefined}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
