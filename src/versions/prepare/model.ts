import type { Issue } from '../../projects/api.ts'
import type { Missing } from '../actions.ts'

type Delta = { columnId: string; before: string; after: string }

type Counts = { changedCells: number; newEmpty: number; mergedValues: number; mergedGroups: number }

export type Preview = Counts & {
  id: string
  changedRows: number
  changedHeaders: number
  headers: Delta[]
  columns: (Counts & {
    columnId: string
    name: string
    selectedMissing?: number
    replacedMissing?: number
    missingAction?: Missing['kind']
  })[]
  changes: (Delta & { record: number })[]
  offset: number
  total: number
  expiresAt: string
}

export type Created = {
  versionId: number
  version: string
  parentId: number
  sourceRunId: string | null
}

export const outdated = (issue?: Issue) =>
  !!issue && ['preview_expired', 'preview_stale', 'version_changed'].includes(issue.code)
