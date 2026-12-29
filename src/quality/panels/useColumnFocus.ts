import { useRef } from 'react'
import { useFocusedColumn } from '../../assistant/Ask.tsx'

// Keep the assistant and keyboard focus aligned with the visible profile after filtering.
export function useColumnFocus(index: number | undefined, select: (next: number) => void) {
  const detail = useRef<HTMLDivElement>(null)
  useFocusedColumn(index == null ? undefined : 'c' + index)
  function open(next: number) {
    select(next)
    requestAnimationFrame(() => detail.current?.focus())
  }
  return { open, detail }
}
