import { useCallback, useEffect, useRef } from 'react'
import { discard, prepare, type Settings } from '../api.ts'

// A single-file preview belongs to this screen until saving takes ownership.
// Batch previews instead belong to a persistent import draft.
export function useCsvPreview(scope?: string) {
  const request = useRef<AbortController | null>(null)
  const token = useRef<string | null>(null)
  const release = useCallback(() => {
    request.current?.abort()
    request.current = null
    if (token.current) void discard(token.current)
    token.current = null
  }, [])
  useEffect(() => {
    window.addEventListener('pagehide', release)
    return () => {
      window.removeEventListener('pagehide', release)
      release()
    }
  }, [release])

  function begin() {
    release()
    const controller = new AbortController()
    request.current = controller
    return controller.signal
  }

  async function load(file: File, format: Settings, signal: AbortSignal) {
    const preview = await prepare(file, scope, format, signal)
    if (signal.aborted) {
      void discard(preview.id)
      return
    }
    token.current = preview.id
    return preview
  }

  function detach() {
    token.current = null
  }

  function retain(id: string) {
    token.current = id
  }

  return { begin, load, release, detach, retain }
}
