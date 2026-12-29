import { useDail } from '../../ui.tsx'
import { get, type Dataset } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { baseFor } from '../conversation/session.ts'
import type { Entries } from './model.ts'

export function useEntries(data: Dataset, open = true) {
  const { library } = useDail()
  const base = baseFor(library.id!, data)
  const path = base + '/dictionary'
  const state = useResource<Entries>(open ? path : '', (signal) => get(path, signal))
  return { ...state, base, path }
}
