import type { Dataset } from '../../projects/api.ts'
import type { Action } from '../actions.ts'

export const actionId = (a: Action) => ('scope' in a ? 'missing' : a.kind) + '/' + a.columnId

export const original = (data: Dataset, columnId: string) => data.columns[Number(columnId.slice(1))]!

// Match the Python and Arrow definition used by trim_text, including record separators.
export const visible = (s: string) =>
  s === ''
    ? '∅'
    : s.replace(/[\p{White_Space}\u001c-\u001f]/gu, (c) =>
        c === '\t' ? '⇥' : c === '\n' ? '↵' : c === '\r' ? '␍' : c === ' ' ? '␣' : '⍽',
      )

export const displayName = (s: string) =>
  s.replace(/^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$|[\t\n\r]/gu, visible)

export const blank = (s: string) => /^[\p{White_Space}\u001c-\u001f]*$/u.test(s)
