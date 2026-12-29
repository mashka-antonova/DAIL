import { createContext, useContext, type Dispatch, type ReactNode } from 'react'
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

// Demo dates use Moscow time. Project imports use the computer's local time.
const calendar = {
  weekday: { weekday: 'long' },
  day: { day: 'numeric', month: 'long' },
  date: { day: 'numeric', month: 'long', year: 'numeric' },
  history: { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' },
} satisfies Record<string, Intl.DateTimeFormatOptions>

type CalendarStyle = keyof typeof calendar
const dateFormats: Record<Language, Partial<Record<CalendarStyle, Intl.DateTimeFormat>>> = {
  ru: {},
  en: {},
}

export function dateText(lang: Language, date: Date, style: CalendarStyle) {
  const format = (dateFormats[lang][style] ??= new Intl.DateTimeFormat(locale(lang), {
    timeZone: 'Europe/Moscow',
    ...calendar[style],
  }))
  return format.format(date)
}

export const Icon = ({ children }: { children: ReactNode }) => (
  <span className="glyph" aria-hidden="true">
    {children}
  </span>
)
