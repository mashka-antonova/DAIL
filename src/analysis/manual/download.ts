import { numberFormats } from '../formatNumbers.ts'
import { translate, type Language } from '../../core/demo.ts'
import { when, type Dataset } from '../../projects/api.ts'
import type { Entry } from '../types.ts'
import { findings } from '../Findings.tsx'
import { rankingDetails } from './Ranking.tsx'
import { answerDetails, groupName } from './answerDetails.ts'
import { describe, fieldName } from './fields.ts'

// Always create text nodes in the standalone document. A cell or an analyst
// response must never introduce executable markup in the printable file.
function append(parent: Element, tag: string, text = '', className = '') {
  const node = parent.ownerDocument.createElement(tag)
  node.textContent = text
  if (className) node.className = className
  parent.append(node)
  return node
}

function reportDocument(lang: Language) {
  const doc = document.implementation.createHTMLDocument('DAIL')
  doc.documentElement.lang = lang
  append(doc.head, 'meta').setAttribute('charset', 'utf-8')
  const policy = append(doc.head, 'meta')
  policy.setAttribute('http-equiv', 'Content-Security-Policy')
  policy.setAttribute(
    'content',
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  )
  const viewport = append(doc.head, 'meta')
  viewport.setAttribute('name', 'viewport')
  viewport.setAttribute('content', 'width=device-width, initial-scale=1')
  append(doc.head, 'style', printStyles)

  return doc
}

type Section = {
  page: HTMLElement
  data: Dataset
  lang: Language
}

function addFindings({ page, data, lang }: Section, entry: Entry) {
  const { insight, deepening } = entry.result
  const { checks, warning, title, basis, checked, why, additional, additionalStep } = findings(
    data,
    entry.result,
    lang,
  )
  if (warning) append(page, 'p', warning)
  else if (insight?.answer) {
    append(page, 'strong', title)
    append(page, 'p', insight.answer)
    if (insight.limitation) append(page, 'small', insight.limitation)
    if (insight.evidence.length) {
      append(page, 'h2', basis)
      const list = append(page, 'ul')
      for (const line of insight.evidence) append(list, 'li', line)
    }
  }
  if (deepening) {
    append(page, 'h2', why)
    append(page, 'p', deepening.reason)
  }
  if (checks.length) {
    append(page, 'h2', checked)
    for (const [i, check] of checks.entries()) {
      const row = append(page, 'section')
      if (deepening && i >= deepening.fromCheck) append(row, 'strong', additional, 'additional')
      append(row, 'b', check.title + ' · ' + check.value)
      append(row, 'small', check.detail)
      if (check.table) {
        const table = append(row, 'table')
        const header = append(append(table, 'thead'), 'tr')
        for (const name of check.table.headers) append(header, 'th', name).setAttribute('scope', 'col')
        const body = append(table, 'tbody')
        for (const group of check.table.rows) {
          const tr = append(body, 'tr')
          const th = append(tr, 'th', group.label)
          th.setAttribute('scope', 'row')
          if (group.small) append(th, 'small', group.small)
          append(tr, 'td', group.count)
          append(tr, 'td', group.share)
        }
        append(row, 'small', check.table.note)
      }
    }
  }

  return additionalStep
}

function addRanking({ page, data, lang }: Section, ranking: NonNullable<Entry['result']['ranking']>) {
  const { title, method, explanation, groups, unit, notes } = rankingDetails(data, ranking, lang)
  append(page, 'h2', title)
  if (explanation) append(page, 'p', explanation)
  append(page, 'p', method)
  for (const group of groups) {
    const block = append(page, 'section')
    append(block, 'b', group.name + ' · ' + unit)
    const list = append(block, 'ol')
    for (const item of group.items) {
      const row = append(list, 'li', item.name)
      append(row, 'b', item.count)
    }
  }
  append(page, 'small', notes.join(' '))
}

function addDictionary(
  { page, data, lang }: Section,
  grain: NonNullable<Entry['result']['grain']>,
  hasAnswer: boolean,
) {
  const t = translate(lang)
  const n = numberFormats(lang).integer
  const { ai, keys, rows, columns, missing, fields } = grain
  const names = (ids: string[]) => ids.map((id) => '«' + fieldName(data, id) + '»')
  if (!hasAnswer) {
    append(
      page,
      'strong',
      ai ? t('Предположение ИИ', 'AI hypothesis') : t('Предположение DAIL', 'DAIL hypothesis'),
    )
    append(page, 'p', ai?.hypothesis ?? grain.hypothesis[lang])
    if (ai?.limitation) append(page, 'p', ai.limitation)
    const evidence = names(ai?.evidence ?? grain.evidence)
    if (evidence.length) append(page, 'small', t('Основание', 'Evidence') + ' · ' + evidence.join(', '))
  }
  append(page, 'h2', t('Проверка по всем строкам', 'Checks across all rows'))
  append(
    page,
    'p',
    [
      t('Строк', 'Rows') + ' · ' + n(rows),
      t('Столбцов', 'Columns') + ' · ' + n(columns),
      t('Пустых ячеек', 'Empty cells') + ' · ' + n(missing) + t(' из ', ' of ') + n(rows * columns),
      t('Заполнено', 'Filled') + ' · ' + n(rows * columns - missing),
    ].join('   /   '),
  )
  if (keys.length)
    append(
      page,
      'p',
      t('Без пропусков и повторов', 'Complete and unique') +
        ' · ' +
        keys.map((ids) => names(ids).join(' + ')).join(', '),
    )
  else if (rows > 1)
    append(
      page,
      'p',
      t(
        'Среди проверенных полей и сочетаний не найдено уникального ключа.',
        'No unique key was found among the fields and combinations tested.',
      ),
    )
  append(
    page,
    'small',
    t(
      'Уникальность в одной версии не доказывает смысл записи. Пустые и пробельные ячейки считаются пропусками.',
      'Uniqueness in a single version does not prove what a record means. Empty or whitespace-only cells are missing.',
    ),
  )
  append(page, 'h2', t('Словарь данных', 'Data dictionary'))
  for (const f of fields) {
    const row = append(page, 'section')
    append(row, 'b', f.name)
    const suggested = ai?.descriptions[f.columnId]
    const text = f.fromCard ? f.description[lang] : (suggested ?? f.description[lang])
    const source = f.fromCard
      ? t('Из словаря', 'From dictionary')
      : suggested
        ? t('Предположение ИИ', 'AI hypothesis')
        : t('Подсказка DAIL', 'DAIL suggestion')
    append(row, 'p', source + ' · ' + text)
    append(
      row,
      'small',
      t('Пустых', 'Empty') +
        ' · ' +
        n(f.missing) +
        '   /   ' +
        t('Разных непустых значений', 'Distinct nonempty values') +
        ' · ' +
        n(f.distinct),
    )
  }
}

function addCalculations({ page, data, lang }: Section, entry: Entry, additionalStep: string) {
  const t = translate(lang)
  const n = numberFormats(lang).integer
  const { report, insight, deepening } = entry.result
  const steps = [entry, ...(report?.more.map((part) => ({ ...entry, ...part })) ?? [])]
  for (const [i, item] of steps.entries()) {
    const { spec, result: r } = item
    const { n: value, total, summary, scope } = answerDetails(data, item, lang, t)
    const block = append(page, 'article')
    if (deepening && i >= deepening.fromStep) append(block, 'strong', additionalStep, 'additional')
    append(block, 'h2', describe(data, spec, t))
    append(block, 'strong', total, 'total')
    if (summary) append(block, 'p', summary)
    if (scope) append(block, 'small', scope)
    if (item === entry && report && !insight?.answer) {
      append(block, 'p', report.explanation)
      if (report.limitation) append(block, 'small', report.limitation)
    }
    if (r.missing || r.invalid)
      append(
        block,
        'small',
        t('Пропуски', 'Missing') +
          ' · ' +
          n(r.missing) +
          '   /   ' +
          t('Не удалось прочитать как число', 'Non-numeric') +
          ' · ' +
          n(r.invalid),
      )
    if (r.invalidDates)
      append(block, 'small', t('Без даты', 'No valid date') + ' · ' + n(r.invalidDates))
    if (r.precisionWarning)
      append(block, 'small', t('Часть чисел округлена.', 'Some values are rounded.'))
    if (!r.groups.length) continue
    if (r.groups.length < r.groupCount)
      append(
        block,
        'p',
        t('Показано групп ', 'Showing ') +
          n(r.groups.length) +
          t(' из ', ' of ') +
          n(r.groupCount) +
          t('. Итог учитывает все группы.', ' groups. The total includes all groups.'),
      )
    const chart = append(block, 'div', '', 'chart')
    const values = r.groups.map((g) => g.value ?? 0)
    const low = Math.min(0, ...values)
    const scale = 100 / (Math.max(0, ...values) - low || 1)
    for (const group of r.groups) {
      const row = append(chart, 'div', '', 'group')
      const label = append(row, 'span', groupName(group, spec.period, t))
      if (spec.measure)
        append(
          label,
          'small',
          t('В расчёте ', 'Used ') + n(group.valid) + t(' из ', ' of ') + n(group.count),
        )
      const track = append(row, 'div', '', 'track')
      if (low < 0) append(track, 'i', '', 'zero').style.left = -low * scale + '%'
      const amount = group.value ?? 0
      const bar = append(track, 'i', '', amount < 0 ? 'negative' : '')
      bar.style.left = (Math.min(0, amount) - low) * scale + '%'
      bar.style.width = Math.abs(amount) * scale + '%'
      append(row, 'b', value(group.value))
    }
  }
}

// A standalone, printable document built only from the saved result.
// Untrusted questions, model text, field names and labels are text nodes.
// No record fetch, SQL, external fonts, scripts or clickable user-supplied links.
export function download(data: Dataset, entry: Entry, lang: Language) {
  const t = translate(lang)
  const doc = reportDocument(lang)
  const page = doc.body
  const section = { page, data, lang }
  const { grain, checksOnly, ranking, insight } = entry.result
  append(page, 'strong', 'DAIL')
  append(page, 'small', [data.name, data.version, when(entry.time, lang)].join(' · '))
  append(
    page,
    'h1',
    entry.question ||
      (grain ? t('Структура таблицы', 'Table structure') : describe(data, entry.spec, t)),
  )

  const additionalStep = addFindings(section, entry)
  if (ranking) addRanking(section, ranking)
  else if (grain) addDictionary(section, grain, !!insight?.answer)
  else if (!checksOnly) addCalculations(section, entry, additionalStep)

  const link = document.createElement('a')
  link.download = 'DAIL-' + data.version + '-' + entry.id.slice(0, 8) + '.html'
  link.href = URL.createObjectURL(
    new Blob(['<!doctype html>\n', doc.documentElement.outerHTML], { type: 'text/html;charset=utf-8' }),
  )
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

const printStyles = `
body{max-width:900px;margin:auto;padding:clamp(16px,5vw,56px);font:16px/1.5 system-ui,sans-serif;
color:#33261f;background:#fffaf3;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
h1,h2,.total{font:normal clamp(27px,4vw,36px)/1.2 Georgia,serif}
h2{font-size:23px;margin:1.2em 0 .45em}
strong{color:#7140bf} .total{font-size:36px}
small{display:block;color:#625248} p{margin:.5em 0}
table{width:100%;border-collapse:collapse;table-layout:fixed;margin:1em 0;text-align:end}
th,td{padding:6px;border-bottom:1px solid #e6ded2} th:first-child{text-align:start;width:40%;white-space:pre-wrap}
tbody th{font-weight:400} tr{break-inside:avoid}
ol{padding-inline-start:1.75em}ol li{padding:.35em 0;white-space:pre-wrap}
ol li::after{content:"";display:block;clear:both}
ol li b{float:right;padding-inline-start:1em;max-width:60%;text-align:right}
.additional{display:block;font-size:14px}
section,.group{break-inside:avoid;border-top:1px solid #e6ded2;padding:.65em 0}
.chart{margin-top:16px;display:grid;grid-template-columns:30% minmax(0,1fr) max-content;gap:12px}
.group{display:grid;grid-column:1/-1;grid-template-columns:subgrid;align-items:center}
.group b{text-align:right} .group span{white-space:pre-wrap}
.track{height:13px;border-radius:4px;background:#eee6db;position:relative}
i{border-radius:4px;background:#7547be;position:absolute;inset-block:0}
.negative{background:#d66129}.zero{width:1px;background:#625248;inset-block:-3px}
@media(max-width:640px){.chart{grid-template-columns:1fr}.group{gap:4px}.group b{text-align:left}}
@media print{body{padding:0;background:white;print-color-adjust:exact}h1,h2{break-after:avoid}}`
