import { useEffect, useRef } from 'react'
import { get } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { mergeConversation, type Conversation } from '../analyst.ts'

// Ask for just the changed tail while the analyst is working. Never merge
// messages from a different conversation or from a cancelled request.
export function useConversation(path: string) {
  const received = useRef<{ path: string; value: Conversation } | null>(null)
  const room = useResource<Conversation>(
    path,
    async (signal) => {
      const previous = received.current?.path === path ? received.current.value : undefined
      const tail = previous?.messages.at(-1)
      const search =
        tail && previous?.revision
          ? '?' + new URLSearchParams({ tail: tail.id, known: previous.revision })
          : ''
      const update = await get<Conversation>(path + search, signal)
      const value = mergeConversation(previous, update)
      if (!signal.aborted) received.current = { path, value }
      return value
    },
    true,
  )
  const running = room.value?.messages.at(-1)?.state === 'running'
  useEffect(() => {
    if (!running) return
    const id = window.setTimeout(room.refresh, 850)
    return () => window.clearTimeout(id)
  }, [running, room.value, room.refresh])

  return room
}
