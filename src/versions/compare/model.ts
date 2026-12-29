export type Snapshot = {
  sourceVersionId: number
  versionId: number
  version: string
  parentId: number | null
  columns: string[]
  rows: number
  createdAt: string
}

export type History = { activeVersionId: number; versions: Snapshot[] }

type Change = { columnId: string; before: string; after: string }

export type Difference = {
  changedCells: number
  changedRows: number
  changedHeaders: number
  newEmpty: number
  headers: Change[]
  changes: (Change & { record: number })[]
  total: number
  offset: number
}

type Category = { bucket: string; value: string; count: number; truncated: boolean }

export type Result = { total: number; missing: number[]; categories: Category[]; other: number }

export type Panel = { snapshot: Snapshot; result: Result }

export type Focus = { snapshot: Snapshot; column: number; bucket: string; title: string }

export type RecordsPage = { total: number; offset: number; rows: { id: number; values: string[] }[] }

export const indexOf = (id: string) => Number(id.slice(1))

export function columnName(a: Snapshot, b: Snapshot, i: number) {
  return a.columns[i] === b.columns[i] ? a.columns[i]! : a.columns[i] + ' → ' + b.columns[i]
}

export function distributionPath(base: string, snapshot: Snapshot) {
  return base + '/' + snapshot.versionId + '/distributions'
}

export type Pair = { a: Snapshot; b: Snapshot; base: string }

export type GraphProps = { panels: Panel[]; show: (focus: Focus) => void }
