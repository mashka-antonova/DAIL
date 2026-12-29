import { locale, type Language } from '../core/demo.ts'

// Keep output precision specific to the view. Construct one set of formatters
// per language on first use; never retain the values being displayed.
function createFormats(lang: Language) {
  const language = locale(lang)
  const formatter = (options?: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(language, options).format
  const integer = formatter()
  const standard = formatter({ maximumSignificantDigits: 12 })
  const average = formatter({ maximumFractionDigits: 2 })
  const small = formatter({ maximumSignificantDigits: 3 })
  const percent = formatter({ style: 'percent', maximumFractionDigits: 2 })
  const finePercent = formatter({ style: 'percent', maximumFractionDigits: 6 })
  return {
    integer,
    cell: formatter({ maximumSignificantDigits: 17 }),
    ranking: formatter({ maximumFractionDigits: 12 }),
    metric(value: number | null, roundAverage: boolean) {
      if (value == null) return '—'
      if (Number.isSafeInteger(value)) return integer(value || 0)
      if (!roundAverage) return standard(value)
      return Math.abs(value) < 0.1 ? small(value) : average(value)
    },
    change(value: number | null) {
      if (value == null) return '—'
      return Math.abs(value) < 0.0001 ? finePercent(value) : percent(value)
    },
    // Preserve very small differences at either end of the range.
    missingShare(value: number) {
      return value > 0 && (value < 0.0001 || value > 0.9999) ? finePercent(value) : percent(value)
    },
  }
}

const cache: Partial<Record<Language, ReturnType<typeof createFormats>>> = {}
export function numberFormats(lang: Language) {
  return (cache[lang] ??= createFormats(lang))
}
