import { createContext, useContext, type Dispatch, type ReactNode } from 'react'
import { numericColumns } from './core/alignment.ts'
import { locale, translate, type Language } from './core/demo.ts'
import type { Action, State } from './core/state.ts'
import type { Library } from './projects/library.ts'

export type Overlay =
  | { kind: 'rows'; ids: number[]; title: string }
  | { kind: 'protocol'; id: number; fromHistory?: boolean }
  | { kind: 'history' | 'reset' | 'plan' }

type Session = {
  library: Library
  state: State
  send: Dispatch<Action>
  show: (dialog: Overlay | null) => void
}
export const Context = createContext<Session | null>(null)
export function useDail() {
  const session = useContext(Context)!
  return { ...session, t: translate(session.state.lang) }
}
export function useStudy() {
  const session = useDail()
  return { ...session, p: session.state.project! }
}

export const now = () => new Date().toISOString()
export const dateText = (lang: Language, date: Date, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale(lang), { timeZone: 'Europe/Moscow', ...options }).format(date)
export const Icon = ({ children }: { children: ReactNode }) => (
  <span className="glyph" aria-hidden="true">
    {children}
  </span>
)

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

export function Preferences() {
  const { state, send, t } = useDail()
  return (
    <>
      <div className="theme" role="group" aria-label={t('Тема', 'Theme')}>
        <button aria-pressed={!state.dark} onClick={() => send({ type: 'theme', dark: false })}>
          <Icon>☼</Icon>
          {t('Светлая', 'Light')}
        </button>
        <button aria-pressed={state.dark} onClick={() => send({ type: 'theme', dark: true })}>
          <Icon>☾</Icon>
          {t('Тёмная', 'Dark')}
        </button>
      </div>
      <div className="language" role="group" aria-label={t('Язык', 'Language')}>
        <button
          lang="ru"
          aria-pressed={state.lang === 'ru'}
          onClick={() => send({ type: 'lang', lang: 'ru' })}
        >
          RU
        </button>
        <span aria-hidden="true">/</span>
        <button
          lang="en"
          aria-pressed={state.lang === 'en'}
          onClick={() => send({ type: 'lang', lang: 'en' })}
        >
          EN
        </button>
      </div>
    </>
  )
}

export function Toolbar() {
  const { state } = useDail()
  const date = new Date()
  const day = dateText(state.lang, date, { weekday: 'long' })
  return (
    <div className="toolbar">
      <div className="date">
        <span className="day">
          {day[0]?.toUpperCase()}
          {day.slice(1)}
        </span>
        {dateText(state.lang, date, { day: 'numeric', month: 'long' })}
      </div>
      <div className="spacer" />
      <Preferences />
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
