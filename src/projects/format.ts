import { locale, type Language, type T } from '../core/demo.ts'
import type { Metadata } from './api.ts'

function makeFormats(lang: Language) {
  const language = locale(lang)
  return {
    count: new Intl.NumberFormat(language),
    size: new Intl.NumberFormat(language, { maximumFractionDigits: 2 }),
    timestamp: new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
  }
}

// Only cache locale rules. Project names, values and dates stay in their components.
const formats = { ru: makeFormats('ru'), en: makeFormats('en') }
export const number = (n: number, lang: Language) => formats[lang].count.format(n)
export const dimensions = (table: Pick<Metadata, 'rows' | 'columns'>, lang: Language) =>
  (lang === 'ru' ? 'Строк' : 'Rows') +
  ' ' +
  number(table.rows, lang) +
  ' · ' +
  (lang === 'ru' ? 'Столбцов' : 'Columns') +
  ' ' +
  number(table.columns.length, lang)
export const when = (value: string, lang: Language) => formats[lang].timestamp.format(new Date(value))
export function bytes(size: number, lang: Language) {
  const index = size < 1024 ? 0 : size < 1048576 ? 1 : 2
  const unit = (lang === 'ru' ? ['Б', 'КиБ', 'МиБ'] : ['B', 'KiB', 'MiB'])[index]
  return formats[lang].size.format(size / 1024 ** index) + ' ' + unit
}
export const separator = (symbol: string, t: T) =>
  symbol === ','
    ? t('Запятая', 'Comma')
    : symbol === ';'
      ? t('Точка с запятой', 'Semicolon')
      : t('Табуляция', 'Tab')
