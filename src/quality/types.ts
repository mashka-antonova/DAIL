import type { Dataset } from '../projects/api.ts'

export type Tab = 'overview' | 'columns' | 'missing' | 'duplicates' | 'formats' | 'anomalies' | 'rules'
export type Severity = 'error' | 'warning' | 'observation'
export type Status = 'review' | 'confirmed' | 'accepted' | 'deferred' | 'resolved'
export type Category = 'empty' | 'space' | 'token' | 'service'
export type Region = 'auto' | 'ru' | 'us' | 'eu'
export type Policy = {
  tokens: string[]
  services: string[]
  caseSensitive: boolean
  include: Category[]
  region: Region
  role: 'auto' | 'id' | 'number' | 'category' | 'text' | 'date'
}
export type Rule = {
  id: string
  name: string
  description: string
  column: number
  kind: 'required' | 'unique' | 'min' | 'max' | 'range' | 'allowed' | 'type' | 'format' | 'length'
  low?: number
  high?: number
  exclusive?: boolean
  values?: string[]
  expected?: string
  severity: Severity
  missing: 'ignore' | 'fail'
  enabled: boolean
}
export type SettingsData = {
  global: Policy
  overrides: Record<string, Policy>
  thresholds: {
    rare: number
    dominant: number
    missing: number
    iqr: number
    short: number
    long: number
  }
  style: 'snake_case' | 'camelCase' | 'PascalCase'
  normalize: ('trim' | 'case' | 'spaces' | 'unicode' | 'invisible' | 'missing')[]
  keys: number[]
  constant: number[]
  rules: Rule[]
  steps: string[]
  question: string
}
export type Finding = {
  id: string
  code: string
  severity: Severity
  columns: number[]
  count: number
  total: number
  ruleId?: string
  param?: string | number
  status?: Status
  repeated?: boolean
  previous?: Pick<Decision, 'status' | 'runId' | 'time'>
}
export type Stats = {
  whiskerMin?: number | null
  whiskerMax?: number | null
  outlierExamples?: number[]
  n: number
  min: number
  max: number
  mean: number
  mode: number | null
  median: number
  variance: number
  std: number
  range: number
  q1: number
  q3: number
  iqr: number
  p1: number
  p5: number
  p95: number
  p99: number
  lower: number | null
  upper: number | null
  outliers: number
  zero: number
  negative: number
  bins: { low: number; high: number; count: number }[]
}
export type Profile = {
  index: number
  type: string
  role: string
  filled: number
  distinct: number
  singletons: number
  missing: number
  empty: number
  space: number
  token: number
  service: number
  tokens: { value: string; count: number }[]
  top: { value: string; count: number; truncated?: boolean }[]
  minLength: number | null
  maxLength: number | null
  meanLength: number | null
  formats: { name: string; count: number }[]
  matched: number
  ambiguous: { value: string; choices: string[] }[]
  stats?: Stats | null
  time?: { min: string; max: string; span: string } | null
  suggested: string
  headerIssues: string[]
  examples: string[]
}
export type Mode = 'exact' | 'normalized' | 'key' | 'conflict'
export type Match = {
  mode: Mode
  groups: number
  participants: number
  repeats: number
  excluded: number
  extra: number
  columns: number[]
}
export type Decision = {
  findingId: string
  status: Status
  comment: string
  reason: string
  time: string
  runId: string
}
export type Summary = {
  id: string
  versionId: number
  sourceRunId: string | null
  time: string
  state: 'queued' | 'running' | 'done' | 'cancelled' | 'error'
  progress: number
  phase: string
  durationMs: number
  revision: number
  error?: string
  algorithm: string
}
export type Run = Summary & {
  data: Dataset
  settings: SettingsData
  profiles: Profile[]
  findings: Finding[]
  matches: Match[]
  rules: { id: string; count: number; checked: number; enabled: boolean }[]
  decisions: Decision[]
  recheck?: {
    id: string
    versionId: number
    time: string
    cleared: Finding[]
    unverified: (Finding & { why: 'methodChanged' | 'notChecked' | 'lessData'; checked?: number })[]
    decisions: Decision[]
    introduced: number
    persistent: number
  }
  missing: {
    total: number
    emptyRows: number
    complete: number
    distribution: number[]
    heat: number[][]
    patterns: { columns: number[]; count: number }[]
  }
}
export type RowFilter = {
  finding?: string
  column?: number
  value?: string
  format?: string
  category?: string
  bin?: number
  missingCount?: number
  missingAll?: number[]
  pattern?: number[]
  mode?: Mode
  group?: number
  flag?: string
}
export type FrequencyPage = {
  items: { value: string; count: number; missing: boolean }[]
  total: number
}
export type GroupPage = { items: { group: number; size: number; first: number }[]; total: number }
export type PanelProps = {
  tab: Tab
  settings: SettingsData
  change: (s: SettingsData) => void
  data: Dataset
  run?: Run
  draft?: Rule
  setDraft: (value: Rule | undefined) => void
  base: string
  rows: (filter: RowFilter, title: string) => void
  finding: (f: Finding) => void
  go: (t: Tab) => void
  start: () => void
  busy: boolean
}

export type Ready = PanelProps & { run: Run }
export type ColumnProps = Ready & { p: Profile }
