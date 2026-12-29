import { useMemo, useEffect, useRef, useState, type FormEvent } from 'react'
import { useDail } from '../../ui.tsx'
import { attachNewTable } from '../../assistant/Start.tsx'
import {
  importsPath,
  post,
  prepare,
  problem,
  type Issue,
  type ProjectFields,
  type Saved,
  type Settings,
} from '../api.ts'
import { navigate } from '../library.ts'
import { useCurrentScreen } from '../shared.tsx'
import { draftPath, type ImportDraft, type Slot } from './ImportDrafts.tsx'
type Item = Slot & {
  format: Settings
  error?: Issue
  oneColumn?: boolean
  previous?: string
}

export type Props = {
  draft: ImportDraft
  limit?: number
  cancel: () => void
}

export const missing = (item: Item) => !item.saved && !item.preview && !item.file && !item.previous

function usePageActivity() {
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    const release = () => {
      active.current = false
    }
    const resume = () => {
      active.current = true
    }
    window.addEventListener('pagehide', release)
    window.addEventListener('pageshow', resume)
    return () => {
      window.removeEventListener('pagehide', release)
      window.removeEventListener('pageshow', resume)
      release()
    }
  }, [])

  return active
}

function useDraftFields(draft: ImportDraft, path: string) {
  const [target, setTarget] = useState(draft.target)
  const [fields, edit] = useState({ name: draft.name, description: draft.description })
  const [draftError, report] = useState<Issue>()
  const updates = useRef(Promise.resolve(true))
  const editId = useRef(0)

  function remember(values: ProjectFields, destination: string) {
    edit(values)
    setTarget(destination)
    const revision = ++editId.current
    updates.current = updates.current.then(async () => {
      // Coalesce rapid typing, keep the last destination and name in sequence.
      if (revision !== editId.current) return true
      try {
        await post(path + '/settings', { ...values, target: destination })
        report(undefined)
        return true
      } catch (reason) {
        report(problem(reason))
        return false
      }
    })
  }

  return { target, setTarget, fields, remember, updates, draftError }
}

export function useBatchImport({ draft, limit, cancel }: Props) {
  const { library } = useDail()
  const { scope } = draft
  const path = draftPath + '/' + draft.id
  const [items, setItems] = useState<Item[]>(() =>
    draft.items.map((row) => ({
      ...row,
      format: {
        encoding: row.preview?.encoding ?? 'utf-8',
        delimiter: row.preview?.delimiter ?? 'auto',
      },
    })),
  )
  const [selected, select] = useState(() =>
    Math.max(
      0,
      items.findIndex((i) => !i.saved),
    ),
  )
  const { target, setTarget, fields, remember, updates, draftError } = useDraftFields(draft, path)
  const [saving, busy] = useState(false)
  const [changing, setChanging] = useState(false)
  const [failure, warn] = useState<{ issue: Issue; file: string }>()
  const currentScreen = useCurrentScreen()
  const selectionTitle = useRef<HTMLHeadingElement>(null)
  const confirmation = useRef<HTMLInputElement>(null)
  const active = usePageActivity()
  const locked = changing || saving
  const targetName = library.items.value?.find((p) => p.id === target)?.name
  const next = items.find(
    (item) => !item.saved && !item.preview && !item.error && (item.file || item.previous),
  )
  const tooLarge = limit && next?.file && next.file.size > limit ? limit : undefined
  const current = items[selected]!
  const saved = items.filter((item) => item.saved).length
  const duplicateFiles = useMemo(() => {
    const hashes = items.map((i) => i.preview?.sha256).filter(Boolean)
    return hashes.length > new Set(hashes).size
  }, [items])
  const issueIndex = items.findIndex(
    (item) =>
      !item.saved && (missing(item) || item.error || (item.preview?.singleColumn && !item.oneColumn)),
  )
  const issue = items[issueIndex]
  const ready = !next && !issue
  function showIssue() {
    select(issueIndex)
    requestAnimationFrame(() => {
      const target = confirmation.current ?? selectionTitle.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'center' })
    })
  }
  function change(item: Item, patch: Partial<Item>) {
    setItems((rows) => rows.map((old) => (old.slot === item.slot ? { ...old, ...patch } : old)))
  }
  async function pause(destination: string) {
    if (locked) return
    setChanging(true)
    if (await updates.current) {
      if (currentScreen()) navigate(destination)
    } else setChanging(false)
  }
  // Process one file at a time. Never start multiple large uploads or hold the CSVs in JS memory.
  useEffect(() => {
    if (!next) return
    const request = new AbortController()
    async function read(item: Item) {
      if (!item.name.toLowerCase().endsWith('.csv')) {
        change(item, { error: { code: 'filename' } })
        return
      }
      if (tooLarge) {
        change(item, { error: { code: 'size_limit', limit: tooLarge } })
        return
      }
      try {
        const preview = await prepare(
          item.previous ? { name: item.name } : item.file!,
          scope,
          item.format,
          request.signal,
          {
            batch: draft.id,
            slot: String(item.slot),
            ...(item.previous && { previous: item.previous }),
          },
        )
        if (!request.signal.aborted) change(item, { preview, previous: undefined })
      } catch (e) {
        if (!request.signal.aborted) change(item, { error: problem(e) })
      }
    }
    void read(next)
    return () => request.abort()
  }, [next, scope, tooLarge, draft.id])

  function recheck(format: Settings) {
    change(current, {
      preview: undefined,
      previous: current.preview?.id ?? current.previous,
      error: undefined,
      format,
      oneColumn: false,
    })
    warn(undefined)
  }
  async function remove() {
    if (current.saved || locked) return
    setChanging(true)
    try {
      await post(path + '/drop', { slot: current.slot, token: current.preview?.id ?? current.previous })
      if (!currentScreen()) return
      select(Math.max(0, selected - 1))
      setItems((list) => list.filter((i) => i.slot !== current.slot))
      warn(undefined)
      if (items.length === saved + 1 && saved) navigate('project/' + target)
    } catch (reason) {
      warn({ issue: problem(reason), file: current.name })
    } finally {
      setChanging(false)
    }
  }
  async function leave() {
    if (locked) return
    setChanging(true)
    try {
      await post(path + '/delete', {})
      if (!currentScreen()) return
      if (saved) navigate('project/' + target)
      else cancel()
    } catch (reason) {
      warn({ issue: problem(reason), file: current.name })
      setChanging(false)
    }
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    if (locked || !ready || !active.current) return
    warn(undefined)
    busy(true)
    if (!(await updates.current)) {
      busy(false)
      return
    }
    let projectId = target
    let first = items[0]?.saved
    for (const [index, item] of items.entries()) {
      if (item.saved || !item.preview) continue
      if (!active.current || !currentScreen()) return
      try {
        const result = await post<Saved>(importsPath(scope) + '/' + item.preview.id + '/confirm', {
          ...(projectId ? { projectId } : fields),
          oneColumn: !!item.oneColumn,
        })
        if (!active.current || !currentScreen()) {
          // A confirmation can succeed after the user has left this screen.
          // Refresh the list but never submit the remaining files or redirect.
          library.items.refresh()
          return
        }
        first ??= result
        projectId = result.projectId
        setTarget(projectId)
        change(item, { saved: result })
      } catch (e) {
        if (!active.current || !currentScreen()) {
          library.items.refresh()
          return
        }
        const issue = problem(e)
        select(index)
        busy(false)
        warn({ issue, file: item.name })
        library.items.refresh()
        return
      }
    }
    library.items.refresh()
    if (!active.current || !currentScreen()) return
    if (library.path === 'import/question' && first) attachNewTable(first, items[0]!.name)
    else navigate('project/' + projectId)
  }

  return {
    items,
    selected,
    select,
    target,
    fields,
    saving,
    changing,
    draftError,
    failure,
    selectionTitle,
    confirmation,
    locked,
    targetName,
    next,
    current,
    saved,
    duplicateFiles,
    issue,
    ready,
    showIssue,
    change,
    remember,
    pause,
    recheck,
    remove,
    leave,
    save,
  }
}
