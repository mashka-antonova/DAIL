import type { Dataset } from '../../projects/api.ts'
import type { Language, T } from '../../core/demo.ts'

export type Mode = 'quick' | 'research'
export type Kind = 'schema' | 'audit' | 'counts' | 'preview'
type TaskStatus = 'idle' | 'running' | 'done' | 'error' | 'cancelled' | 'clarification' | 'stale'

export type TaskSummary = {
  id: string
  versionId: number
  question: string
  mode: Mode
  status: TaskStatus
  revision: number
  updatedAt: string
}
export type Action = {
  kind: Kind
  columnId: string | null
  trim: boolean
  deduplicate: boolean
}
export type Draft = Action & { id?: string }
export type Step = Action & {
  id: string
  status: 'ready' | 'waiting' | 'running' | 'done' | 'stale' | 'cancelled' | 'error'
  dependsOn: string[]
  run: Run | null
}

type Facts = {
  total: number
  columnId: string | null
  summary: Record<Language, string>
  limitation: Record<Language, string>
}
export type Category = {
  bucket: string
  value: string
  count: number
  repeats: number
  truncated: boolean
}
export type Counts = Facts & {
  trim: boolean
  deduplicate: boolean
  excluded: number
  repeats: number
  categories: Category[]
  other: number
  missing: number
}
export type Audit = Facts & {
  auditId: string
  reused: boolean
  complete: number
  missing: number
  missingByColumn: number[]
  findings: number
  repeats: number | null
  groups: number | null
  participants: number | null
}
export type Run = {
  id: string
  stepId: string
  revision: number
  time: string
  params: Action
} & (
  | { kind: 'schema'; result: Facts & { fields: number } }
  | { kind: 'audit'; result: Audit }
  | { kind: 'counts'; result: Counts }
  | {
      kind: 'preview'
      result: Facts & {
        changedCells: number
        changedRows: number
        newEmpty: number
        mergedValues: number
      }
    }
)

export type Task = TaskSummary & {
  active: boolean
  epoch: number
  columns: string[]
  steps: Step[]
  history: Run[]
  progress: number
  error: string | null
  clarification: 'metric' | 'column' | 'unsupported' | null
}

export function nameOf(kind: Kind, t: T) {
  return {
    schema: t('Структура таблицы', 'Table structure'),
    audit: t('Качество данных', 'Data quality'),
    preview: t('Проверка пробелов', 'Whitespace preview'),
    counts: t('Сравнение групп', 'Compare groups'),
  }[kind]
}

export function columnOf(columns: string[], id: string | null) {
  return id ? columns[Number(id.slice(1))] : undefined
}

export function stateOf(status: TaskStatus | Step['status'], t: T) {
  return {
    idle: t('Запланировано', 'Planned'),
    ready: t('Можно запустить', 'Ready to run'),
    waiting: t('Ждёт предыдущий этап', 'Waiting for an input'),
    running: t('Выполняется', 'Running'),
    done: t('Готово', 'Complete'),
    stale: t('Устарело', 'Out of date'),
    clarification: t('Нужно уточнение', 'Clarification needed'),
    cancelled: t('Остановлено', 'Stopped'),
    error: t('Ошибка', 'Error'),
  }[status]
}

export function methodOf(step: Action, t: T) {
  if (step.kind === 'schema')
    return t(
      'Сверим размер таблицы, названия и порядок столбцов.',
      'Check table size, column names and order.',
    )
  if (step.kind === 'audit')
    return t(
      'Проверим качество по правилам этой версии. Если подходящий аудит уже есть, используем его результаты.',
      'Check quality with this version’s settings. Use a matching audit if one already exists.',
    )
  if (step.kind === 'preview')
    return t(
      'Узнаем, сколько значений изменится, если убрать пробелы по краям. Таблица останется прежней.',
      'See how many values would change after trimming outer whitespace. The table stays intact.',
    )
  return [
    t('Число записей по группам', 'Record count by group'),
    step.trim ? t('Без пробелов по краям', 'Trim outer whitespace') : t('Точный текст', 'Exact text'),
    step.deduplicate
      ? t('По одной записи из каждого полного совпадения', 'One record per exact match')
      : t('Все записи', 'All records'),
  ].join(' · ')
}

export function action(kind: Kind, columnId: string | null = null): Action {
  return { kind, columnId, trim: kind === 'preview', deduplicate: false }
}

export type Source = { data: Dataset; path: string; table: string }
export type Workspace = Source & { task: Task }
