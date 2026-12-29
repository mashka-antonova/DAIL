import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { get, live, problem, type Issue, type Summary } from './api.ts'

type Resource<T> = { value?: T; error?: Issue; key: string }
export function useResource<T>(
  key: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
  keepWhileRefreshing = false,
) {
  const [resource, setResource] = useState<Resource<T>>({ key })
  const [attempt, retry] = useState(0)
  const refresh = useCallback(() => retry((n) => n + 1), [])
  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    // The first render already shows loading. Clear only a previous response.
    setResource((current) => {
      if (current.key !== key) return { key }
      if (keepWhileRefreshing || (!('value' in current) && !current.error)) return current
      return { key }
    })
    fetcher(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setResource({ key, value })
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResource({ key, error: problem(error) })
      })
    return () => controller.abort()
  }, [key, attempt, keepWhileRefreshing])
  return { ...(resource.key === key ? resource : { key }), refresh }
}

const subscribe = (notify: () => void) => {
  window.addEventListener('hashchange', notify)
  return () => window.removeEventListener('hashchange', notify)
}
const hash = () => (live ? location.hash.slice(1) : '')
export function navigate(path: string) {
  if (live && hash() !== path) location.hash = path
}
export function useLibrary() {
  const path = useSyncExternalStore(subscribe, hash)
  const [screen, projectId, datasetId, section, runId, version] = path.split('/')
  const id = projectId && /^[a-f0-9]{32}$/.test(projectId) ? projectId : undefined
  const table = datasetId && /^[a-f0-9]{32}$/.test(datasetId) ? datasetId : undefined
  const items = useResource<Summary[]>(live ? '/projects' : '', (signal) => get('/projects', signal))
  useEffect(() => {
    if (!live || screen === 'import') return
    window.addEventListener('focus', items.refresh)
    return () => window.removeEventListener('focus', items.refresh)
  }, [screen, items.refresh])
  return { items, screen: screen || '', id, table, section, runId, version, path }
}
export type Library = ReturnType<typeof useLibrary>
