import { locale, type Language } from '../core/demo.ts'

// Keep number formatting identical across audit tables, tooltips and charts.
// A missing-value heatmap alone can display thousands of counts and rates.
export function numberFormatters(lang: Language) {
  const language = locale(lang)
  const numeric = new Intl.NumberFormat(language, { maximumSignificantDigits: 9 })
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 2 })
  const tinyPercent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 6 })

  function n(value: number | null | undefined) {
    return value == null || !Number.isFinite(value) ? '—' : numeric.format(value)
  }

  function pct(value: number, total: number) {
    if (!(total > 0)) return '—'
    const share = value / total
    return (value > 0 && share < 0.0001 ? tinyPercent : percent).format(share)
  }

  function fraction(value: number, total: number) {
    return n(value) + ' / ' + n(total) + ' · ' + pct(value, total)
  }

  return { n, pct, fraction }
}
