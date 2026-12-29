import { number } from '../../projects/api.ts'
import { useDail } from '../../ui.tsx'
import { type Action, actionTitle } from '../actions.ts'

export function useCopy() {
  const {
    t,
    state: { lang },
  } = useDail()
  const n = (v: number) => number(v, lang)
  const title = (kind: Action['kind']) => actionTitle(kind, t)
  return { t, lang, n, title }
}
