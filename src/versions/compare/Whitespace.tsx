import { useDail } from '../../ui.tsx'

export function visible(s: string) {
  return s === ''
    ? '∅'
    : s
        .replaceAll(' ', '␣')
        .replaceAll('\t', '⇥')
        .replaceAll('\r', '␍')
        .replaceAll('\n', '↵')
        .replaceAll('\u00a0', '⍽')
}

export function SpaceGuide({ values }: { values: string[] }) {
  const { t } = useDail()
  const marks = [
    values.some((s) => s.includes(' ')) && t('␣ — пробел', '␣ space'),
    values.some((s) => s.includes('\u00a0')) && t('⍽ — неразрывный пробел', '⍽ non-breaking space'),
    values.some((s) => s.includes('\t')) && t('⇥ — табуляция', '⇥ tab'),
    values.some((s) => /[\r\n]/.test(s)) && t('↵ и ␍ — переносы строк', '↵ and ␍ line endings'),
    values.includes('') && t('∅ — пустая ячейка', '∅ empty cell'),
  ].filter(Boolean)
  return marks.length ? <p className="caption">{marks.join(' · ')}</p> : null
}
