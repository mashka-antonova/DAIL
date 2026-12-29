export const semantics = {
  unknown: ['Не определено', 'Unknown'],
  identifier: ['Идентификатор', 'Identifier'],
  category: ['Категория', 'Category'],
  numeric: ['Числовой показатель', 'Numeric measure'],
  monetary_amount: ['Денежная величина', 'Monetary amount'],
  quantity: ['Количество', 'Quantity'],
  percentage: ['Процент', 'Percentage'],
  date: ['Дата', 'Date'],
  datetime: ['Дата и время', 'Date and time'],
  boolean: ['Логический признак', 'Boolean'],
  geography: ['Географический признак', 'Geography'],
  text: ['Текст', 'Text'],
} as const

export const roles = {
  identifier: ['Связь записей', 'Record linkage'],
  measure: ['Показатель', 'Measure'],
  dimension: ['Группировка', 'Grouping'],
  time: ['Временная шкала', 'Time axis'],
  text: ['Описание', 'Description'],
  unknown: ['Не определена', 'Unknown'],
} as const

export type Card = {
  label: string
  semantic: keyof typeof semantics
  description: string
  unit: string
  role: string
  share: boolean
}
export type Field = {
  columnId: string
  alias: string
  type: string
  name: string
  original: string
  suggestion: keyof typeof semantics
  suggestedRole: keyof typeof roles
  sensitive: boolean
  revision: number
  card: Card
}
export type Entries = { fields: Field[]; sample: number; audited: boolean; epoch: number }
