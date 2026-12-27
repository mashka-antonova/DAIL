import type { Assessment, Comparison } from './analysis.ts'
import { checkout, online } from './analysis.ts'

export const baseSteps = ['data','quality','prepare','compare','conclusion'] as const
export type Step = (typeof baseSteps)[number] | 'extra'
export type Language = 'ru' | 'en'
export const question = {
  ru: 'Где чаще погашают купоны — на кассе или онлайн?',
  en: 'Where are coupons redeemed more often, at checkout or online?',
}
export const source = { name: 'coupons_demo.csv', version: 'V1' } as const

// This provider only recognises the example. There is no model or network call.
export interface Guide {
  plan(request: string): Step[] | null
  explain(comparison: Comparison, finding: Assessment, lang: Language): string
}

export const translate = (lang: Language) => (ru: string, en: string) => lang === 'ru' ? ru : en
export type T = ReturnType<typeof translate>
export const locale = (lang: Language) => lang === 'ru' ? 'ru-RU' : 'en-US'

const normalise = (s: string) => s.trim().toLowerCase().replace(/[-—–,?.!]/gu, ' ').replace(/\s+/gu, ' ').trim()

export const demoGuide: Guide = {
  plan(request) {
    const supported = Object.values(question).some(example => normalise(example) === normalise(request))
    return supported ? [...baseSteps] : null
  },
  explain(comparison, finding, lang) {
    const t = translate(lang)
    if (!comparison.total) return t('Нет записей для сравнения.', 'There are no records to compare.')
    const cash = comparison.buckets.find(b => b.value === checkout)!.count
    const web = comparison.buckets.find(b => b.value === online)!.count
    const lead = finding.leader === 'tie'
      ? t('У кассы и онлайна поровну записей.', 'Checkout and online are tied.')
      : finding.leader === 'checkout'
        ? t('В файле чаще указана касса.', 'Checkout appears more often in the file.')
        : t('В файле чаще указан онлайн.', 'Online appears more often in the file.')
    const note = comparison.method === 'raw' ?
      t('По точным совпадениям названий. Варианты с пробелами посчитаны отдельно.',
        'Exact labels only. Labels with outer spaces count separately.') : ''
    return [lead, t(`Касса — ${cash}, онлайн — ${web}.`, `Checkout — ${cash}, online — ${web}.`), note].filter(Boolean).join(' ')
  },
}
