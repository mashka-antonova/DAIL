import type { T } from '../core/demo.ts'

export type Scope = 'empty' | 'blank' | 'audit'
export type Missing =
  | { kind: 'fill_missing'; columnId: string; scope: Scope; value: string }
  | { kind: 'normalize_missing'; columnId: string; scope: Exclude<Scope, 'empty'> }
export type Action =
  | Missing
  | { kind: 'trim_text'; columnId: string }
  | { kind: 'rename_column'; columnId: string; newName: string }

export function actionTitle(kind: Action['kind'], t: T) {
  switch (kind) {
    case 'trim_text':
      return t('Убрать пробелы по краям', 'Trim outer whitespace')
    case 'rename_column':
      return t('Переименовать столбец', 'Rename column')
    case 'normalize_missing':
      return t('Привести пропуски к пустым ячейкам', 'Standardize missing values as empty cells')
    case 'fill_missing':
      return t('Заполнить пропуски', 'Fill missing values')
  }
}

export function scopeTitle(scope: Scope, t: T) {
  switch (scope) {
    case 'empty':
      return t('Только пустые ячейки', 'Empty cells only')
    case 'blank':
      return t('Пустые и из одних пробелов', 'Empty and whitespace-only cells')
    case 'audit':
      return t('По правилам аудита', 'Use audit rules')
  }
}
