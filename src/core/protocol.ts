import type { Dataset, Comparison } from './analysis.ts'
import { demoGuide, locale, translate, type Language } from './demo.ts'
import { lookup, type Project, type Run } from './state.ts'
import {
  advice,
  channelName,
  findings,
  goal,
  limitation,
  listIds,
  missingImpact,
  rule,
  showValue,
  stageName,
  symbols,
  trimLabel,
} from './words.ts'

export type Section = { title: string; paragraphs?: string[]; table?: string[][] }
export type Protocol = { title: string; subtitle: string; sections: Section[]; fileName: string }

// Resolve links captured at execution time, never the current plan or current method.
export function makeProtocol(project: Project, run: Run, lang: Language): Protocol {
  const t = translate(lang)
  const { step, inputs, method } = run
  const get = <K extends Run['step']>(key: K) => lookup(project.runs, inputs, key)
  const data: Dataset = run.step === 'data' ? run.result : get('data')!
  const { source } = project
  const stepIndex = run.plan.indexOf(step) + 1
  const sourceSummary = `${source.name} · ${source.version} · ${data.rows.length} × ${data.fields.length}`
  const num = String(run.id).padStart(3, '0')
  const label = stageName(step, t)
  const when = new Intl.DateTimeFormat(locale(lang), { dateStyle: 'long', timeStyle: 'long' }).format(
    new Date(run.time),
  )
  const report: Protocol = {
    title: t(`DAIL · Протокол этапа «${label}»`, `DAIL · ${label} report`),
    subtitle: t(
      `Демо · Этап ${stepIndex} из ${run.plan.length} · Запуск № ${num}`,
      `Demo · Step ${stepIndex} of ${run.plan.length} · Run ${num}`,
    ),
    fileName: `DAIL-${step}-v1-run-${num}.${lang}.md`,
    sections: [],
  }
  const parameters = [
    [t('Параметр', 'Parameter'), t('Значение', 'Value')],
    [t('Источник', 'Source'), sourceSummary + t(' · синтетические данные', ' · synthetic data')],
    [t('Запуск', 'Started'), when + ' · ' + run.time],
    [
      t('Инициатор', 'Trigger'),
      run.trigger === 'quick'
        ? t('Пользователь · Быстрый ответ', 'User · Quick answer')
        : t('Пользователь · Запустить этап', 'User · Run step'),
    ],
    [t('Редакция плана', 'Plan revision'), String(run.revision)],
    [
      t('Единица анализа', 'Unit'),
      t('Запись после заголовка, нумерация с 1', 'One record after the header, numbered from 1'),
    ],
    [
      t('Исполнение', 'Execution'),
      t(
        'DAIL P0 v0.1.0 · TypeScript в браузере · без модели и БД',
        'DAIL P0 v0.1.0 · TypeScript in the browser · no model or database',
      ),
    ],
    [
      t('Изменения в источнике', 'Source changes'),
      t('Нет. Исходная версия V1 сохранена.', 'None. V1 is unchanged.'),
    ],
  ]
  let ids = data.rows.map((row) => row.id)
  let tool: string
  let summary: string
  const details: Section[] = []
  const decisions: string[] = []
  function tableFor(counts: Comparison, title: string) {
    details.push({
      title,
      table: [
        [t('Канал', 'Channel'), t('Записи', 'Records'), t('Номера в V1', 'V1 rows')],
        ...counts.buckets.map((b) => [channelName(b.value, t), String(b.count), listIds(b.ids)]),
        [t('Всего', 'Total'), String(counts.total), ''],
      ],
    })
  }
  switch (run.step) {
    case 'data':
      tool =
        "readCsv(csv) → csv-parse/browser/esm/sync (UTF-8, bom=true, delimiter=',', quote='\"', cast=false, trim=false, relax_column_count=false)"
      summary = t(
        `Прочитано записей — ${data.rows.length}, полей — ${data.fields.length}. Все значения сохранены как текст.`,
        `Read ${data.rows.length} records and ${data.fields.length} fields. All values were kept as text.`,
      )
      decisions.push(
        t(
          'Фильтров нет. Заголовок не входит в число записей.',
          'No filters. The header does not count as a record.',
        ),
      )
      break
    case 'quality': {
      const audit = run.result
      const flags = findings(audit, lang)
      tool = `auditRows(V1) · [${data.fields.join(', ')}] · value === "" · JSON.stringify(tuple) · channel !== channel.trim()`
      ids = [...new Set(flags.flatMap((f) => f.ids))]
      summary = t(
        `Проверены все поля. Записей с находками — ${ids.length} из ${audit.total}.`,
        `Checked all fields. Flagged ${ids.length} of ${audit.total} records.`,
      )
      if (audit.spaces.length)
        summary += t(
          ' Перед сравнением стоит убрать крайние пробелы в channel.',
          ' Trim outer spaces in channel before comparing labels.',
        )
      if (audit.missing.some((item) => item.field === 'channel' && item.ids.length)) {
        summary += t(
          ' Записи без канала нужно показать отдельно.',
          ' Report records with missing channels separately.',
        )
      }
      details.push({
        title: t('Что проверили', 'Checks'),
        table: [
          [
            t('Проверка', 'Check'),
            t('Поле', 'Field'),
            t('Число и доля', 'Count and share'),
            t('Строки', 'Rows'),
            t('Результат', 'Result'),
          ],
          ...flags.map((f) => [
            f.title,
            f.field,
            `${f.ids.length} / ${audit.total} · ${f.share}`,
            listIds(f.ids),
            f.note,
          ]),
        ],
        paragraphs: [
          t(
            'Пустое поле имеет длину 0. В сравнении совпадений номер записи не участвует. Пробелы проверены в channel.',
            'An empty field has length zero. Record numbers are excluded from matching. Spaces were checked in channel.',
          ),
          ...audit.groups.map((group, i) =>
            t(`Группа ${i + 1} · ${listIds(group)}`, `Group ${i + 1} · ${listIds(group)}`),
          ),
        ],
      })
      decisions.push(
        t(
          'Все совпавшие записи сохранены. Пропуски не заполнены.',
          'All matching records are retained. Missing fields are unchanged.',
        ),
      )
      break
    }
    case 'prepare': {
      const prep = run.result
      tool = `prepareChannels(V1.rows, "${method}")`
      summary = t(
        `Изменений в расчёте — ${prep.changes.length}. Различных непустых названий — ${prep.distinctBefore} → ${prep.distinctAfter}.`,
        `Changes in calculation — ${prep.changes.length}. Distinct nonempty labels — ${prep.distinctBefore} → ${prep.distinctAfter}.`,
      )
      const spaces = get('quality')!.spaces
      ids = spaces
      if (spaces.length)
        details.push({
          title: t('Только в расчёте', 'Calculation only'),
          table: [
            ['№', t('До', 'Before'), t('После', 'After')],
            ...prep.channels
              .filter((c) => spaces.includes(c.id))
              .map((c) => [String(c.id), showValue(c.before), showValue(c.after)]),
          ],
        })
      decisions.push(
        t(
          `Пустые поля channel — ${prep.emptyBefore} → ${prep.emptyAfter}.`,
          `Empty channel values — ${prep.emptyBefore} → ${prep.emptyAfter}.`,
        ),
      )
      break
    }
    case 'compare':
    case 'extra': {
      const counts = run.result
      tool = `groupChannels(prepare #${inputs.prepare}${run.step === 'extra' ? ', [' + counts.omitted.join(', ') + ']' : ''})`
      summary = counts.buckets.map((b) => channelName(b.value, t) + ' — ' + b.count).join(' · ')
      if (run.step === 'extra') {
        tableFor(get('compare')!, t('Основной расчёт', 'Baseline'))
        decisions.push(
          t(
            `Пропущены только в этом сценарии — ${listIds(counts.omitted)}. Основной ответ сохранён.`,
            `Excluded only in this scenario — ${listIds(counts.omitted)}. The baseline is unchanged.`,
          ),
        )
      }
      tableFor(
        counts,
        run.step === 'extra' ? t('Без повторов', 'Without repeats') : t('По каналам', 'By channel'),
      )
      break
    }
    case 'conclusion': {
      const counts = get('compare')!
      tool = `assessComparison(compare #${inputs.compare})`
      summary = demoGuide.explain(counts, run.result, lang) + ' ' + missingImpact(run.result, counts, t)
      tableFor(counts, t('Основание ответа', 'Supporting counts'))
      break
    }
  }
  if (step !== 'quality' && step !== 'data') {
    parameters.push([t('Правило для channel', 'Channel method'), trimLabel(method, t)])
    if (step !== 'extra')
      decisions.push(
        t(
          'В основном расчёте сохранены все совпавшие строки.',
          'The baseline keeps all matching rows.',
        ),
      )
    if (step === 'compare' || step === 'conclusion') {
      decisions.push(
        t(
          'Дополнительный сценарий исключения повторов в основной результат не входит.',
          'The optional exclusion scenario is separate from the baseline.',
        ),
      )
    }
  }
  report.sections.push(
    { title: t('Вопрос исследования', 'Research question'), paragraphs: [run.request] },
    { title: t('Итог', 'Result'), paragraphs: [summary], table: parameters },
    { title: t('Цель и метод', 'Goal and method'), paragraphs: [goal(step, t), rule(step, method, t)] },
    { title: t('Функция и параметры', 'Function and parameters'), paragraphs: [tool] },
    ...details,
  )
  if (ids.length)
    report.sections.push({
      title: t('Исходные записи', 'Source records'),
      paragraphs: [symbols(t)],
      table: [
        ['№', ...data.fields],
        ...data.rows
          .filter((row) => ids.includes(row.id))
          .map((row) => [String(row.id), ...data.fields.map((key) => showValue(row[key]))]),
      ],
    })
  report.sections.push(
    {
      title: t('Решения и ограничения', 'Decisions and limitations'),
      paragraphs: [...decisions, limitation(t)],
    },
    { title: t('Рекомендация · Демо', 'Recommendation · Demo'), paragraphs: [advice(step, t)] },
  )
  return report
}

export function asMarkdown(report: Protocol) {
  const lines = ['# ' + report.title, '', report.subtitle, '']
  for (const section of report.sections) {
    lines.push('## ' + section.title, '')
    for (const p of section.paragraphs ?? []) lines.push(p, '')
    section.table?.forEach((row, i) => {
      const cells = row.map((cell) => cell.replaceAll('|', '\\|').replaceAll('\n', '<br>'))
      lines.push('| ' + cells.join(' | ') + ' |')
      if (!i) lines.push('|' + row.map(() => '---').join('|') + '|')
    })
    if (section.table) lines.push('')
  }
  return lines.join('\n')
}
