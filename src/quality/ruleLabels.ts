import type { T } from '../core/demo.ts'
import type { Rule } from './types.ts'
import { label } from './words.ts'

export function normalizationLabels(t: T) {
  return {
    trim: t('Крайние пробелы', 'Outer spaces'),
    case: t('Регистр букв', 'Letter case'),
    spaces: t('Повторяющиеся пробелы', 'Repeated spaces'),
    unicode: t('Варианты Unicode', 'Unicode variants'),
    invisible: t('Невидимые символы', 'Invisible characters'),
    missing: t('Варианты пропусков', 'Missing variants'),
  }
}

export function describeRule(rule: Rule, t: T, n: (v: number) => string) {
  const { kind, values, low, high, expected, exclusive } = rule
  const parts = [kinds(t)[kind]]
  if (kind === 'allowed' && values?.length) parts.push(values.join(' · '))
  if (expected) parts.push(formatName(expected, t))
  if (low != null && high != null && (kind === 'range' || kind === 'length')) {
    parts.push([n(low), 'x', n(high)].join(exclusive ? ' < ' : ' ≤ '))
  } else if (low != null && kind !== 'max') parts.push((exclusive ? '> ' : '≥ ') + n(low))
  else if (high != null) parts.push((exclusive ? '< ' : '≤ ') + n(high))
  return parts.join(' ')
}
export function kinds(t: T) {
  return {
    required: t('Обязательное поле', 'Required'),
    unique: t('Уникальность', 'Unique'),
    min: t('Минимум', 'Minimum'),
    max: t('Максимум', 'Maximum'),
    range: t('Диапазон', 'Range'),
    allowed: t('Допустимые категории', 'Allowed categories'),
    type: t('Тип данных', 'Data type'),
    format: t('Формат', 'Format'),
    length: t('Длина строки', 'Text length'),
  }
}
export const availableTypes = [
  'integer',
  'decimal',
  'text',
  'boolean',
  'date',
  'time',
  'datetime',
  'percent',
  'money',
]
export const formats = [
  'text',
  'boolean',
  '000123',
  '1234',
  '1234.56',
  '1234,56',
  '1 234,56',
  '1,234.56',
  '1.234,56',
  '1.25e-05',
  '(1234.56)',
  '1234%',
  '1234,56%',
  '1234₽',
  '$1234.56',
  '€1234',
  'YYYY-MM-DD',
  'DD.MM.YYYY',
  'DD-MM-YYYY',
  'DD/MM/YYYY',
  'MM/DD/YYYY',
  'YYYYMMDD',
  'DD Month YYYY',
  'HH:MM',
  'HH:MM:SS',
  'YYYY-MM-DD HH:MM:SS',
  'DD.MM.YYYY HH:MM:SS',
  'ISO 8601',
  'ISO 8601 TZ',
]
export function formatName(name: string, t: T) {
  const words: Record<string, string> = {
    'invalid date': t('Невозможная дата', 'Invalid date'),
    'invalid time': t('Невозможное время', 'Invalid time'),
    'invalid number': t('Некорректное число', 'Invalid number'),
    'DD Month YYYY': t('ДД Месяц ГГГГ', 'DD Month YYYY'),
  }
  return availableTypes.includes(name) ? label(name, t) : (words[name] ?? name)
}
