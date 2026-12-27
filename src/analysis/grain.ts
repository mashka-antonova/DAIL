import type { Field } from '../assistant/Context.tsx'

export type GrainField = {
  columnId: string
  name: string
  missing: number
  distinct: number
  description: { ru: string; en: string }
  semantic: Field['suggestion']
  fromCard: boolean
}

export type Grain = {
  rows: number
  columns: number
  missing: number
  filledPct: number | null
  keys: string[][]
  pairs: { columns: string[]; distinct: number }[]
  hypothesis: { ru: string; en: string }
  evidence: string[]
  fields: GrainField[]
  ai?: {
    hypothesis: string
    descriptions: Record<string, string>
    language: 'ru' | 'en'
    evidence: string[]
    limitation: string
  }
}
