import {
  checkout,
  online,
  type Audit,
  type Assessment,
  type Comparison,
  type Method,
} from './analysis.ts'
import { locale, translate, type Language, type Step, type T } from './demo.ts'

export const stageName = (step: Step, t: T) =>
  ({
    data: t('Данные', 'Data'),
    quality: t('Качество', 'Quality'),
    prepare: t('Подготовка', 'Preparation'),
    compare: t('Сравнение', 'Comparison'),
    extra: t('Без повторов', 'Without repeats'),
    conclusion: t('Выводы', 'Findings'),
  })[step]
export const extraName = (t: T) => t('Что изменится без повторов?', 'What changes without repeats?')
export const goal = (step: Step, t: T) =>
  ({
    data: t(
      'Проверить структуру файла и понять, что означает одна строка.',
      'Inspect the file structure and identify the unit of analysis.',
    ),
    quality: t(
      'Выяснить, что может повлиять на сравнение каналов.',
      'Identify issues that could affect the channel comparison.',
    ),
    prepare: t(
      'Выбрать, как учитывать пробелы в названиях каналов.',
      'Decide how to handle spaces in channel names.',
    ),
    compare: t(
      'Сравнить число записей по каналам погашения.',
      'Compare record counts by redemption channel.',
    ),
    extra: t(
      'Проверить, как изменятся числа, если оставить по одной записи из каждой группы совпадений.',
      'Check the effect of keeping the first record in each group of exact matches.',
    ),
    conclusion: t(
      'Ответить на вопрос с учётом пропусков и совпадений.',
      'Answer the question while accounting for missing values and exact matches.',
    ),
  })[step]

export const trimLabel = (method: Method, t: T) =>
  method === 'trim'
    ? t('Убрать крайние пробелы', 'Trim outer spaces')
    : t('Оставить как в файле', 'Keep original labels')
export const rule = (step: Step, method: Method, t: T) =>
  ({
    data: t(
      'Прочитать CSV как текст. Сохранить нули в начале кодов и присвоить каждой записи номер после заголовка.',
      'Read CSV values as text. Keep leading zeros and number records from the first row after the header.',
    ),
    quality: t(
      'Проверить пустые поля, полные совпадения исходных значений и пробелы по краям channel.',
      'Check empty fields, exact matches across original values and outer spaces in channel.',
    ),
    prepare:
      trimLabel(method, t) +
      t(
        ' в поле channel только для расчёта. Пустые значения не заполнять.',
        ' in channel for this calculation only. Leave missing values empty.',
      ),
    compare: t(
      'Сгруппировать записи по channel, включая совпадающие строки. Пустой канал показать отдельно.',
      'Group by channel, including matching records. Count missing channels separately.',
    ),
    extra: t(
      'Исключить из расчёта только повторы сверх первой записи по всем исходным полям V1.',
      'Exclude only later matches across all original V1 fields from this scenario.',
    ),
    conclusion: t(
      'Сопоставить результаты по известным каналам и проверить, может ли неизвестный канал изменить ответ.',
      'Compare known channels and check whether missing values could change the answer.',
    ),
  })[step]

export const advice = (step: Step, t: T) =>
  ({
    data: t(
      'Сверь коды купонов и названия каналов. Одна строка соответствует одной записи в файле.',
      'Check coupon codes and channel labels. Each row represents one record in the file.',
    ),
    quality: t(
      'Открой находки и сверь записи. Совпадение всех полей само по себе не доказывает ошибку.',
      'Inspect the flagged records. Matching fields alone do not prove an error.',
    ),
    prepare: t(
      'Для сравнения каналов лучше объединить варианты названия с крайними пробелами.',
      'Trim outer spaces to group spelling variants of the same channel.',
    ),
    compare: t(
      'Нажми на полосу, чтобы сверить записи с оригиналом. Влияние повторов можно проверить отдельно.',
      'Select a bar to check its source rows. You can test repeats separately.',
    ),
    extra: t(
      'Сверь оба сценария с журналом операций. Основной подсчёт сохранён.',
      'Check both scenarios against the transaction log. The baseline is unchanged.',
    ),
    conclusion: t(
      'Для подсчёта уникальных погашений запроси идентификатор операции и уточни пропущенные каналы.',
      'Request transaction IDs to count unique redemptions and verify missing channels.',
    ),
  })[step]

export const limitation = (t: T) =>
  t(
    'В файле нет идентификатора операции. По совпадающим полям нельзя установить, было одно погашение или несколько.',
    'The file has no transaction ID. Matching fields cannot establish whether one or several redemptions took place.',
  )
export const symbols = (t: T) =>
  t(
    '∅ — пустое поле. ␣ — один пробел в оригинале.',
    '∅ means an empty field. ␣ marks one space in the original.',
  )
export const showValue = (value: string) => (value === '' ? '∅' : value.replaceAll(' ', '␣'))
export const listIds = (ids: number[]) => (ids.length ? '№ ' + ids.join(', ') : '—')
const russianPlurals = new Intl.PluralRules('ru')
const percentFormat = (lang: Language) =>
  new Intl.NumberFormat(locale(lang), { style: 'percent', maximumFractionDigits: 1 })
const percentages = { ru: percentFormat('ru'), en: percentFormat('en') }

export const recordCount = (n: number, t: T) => {
  const form = russianPlurals.select(n)
  return t(
    `${n} ${form === 'one' ? 'запись' : form === 'few' ? 'записи' : 'записей'}`,
    `${n} record${n === 1 ? '' : 's'}`,
  )
}
export const percent = (n: number, total: number, lang: Language) =>
  total ? percentages[lang].format(n / total) : '—'
export const channelName = (value: string, t: T) =>
  value === ''
    ? t('Не указан', 'Not specified')
    : value === checkout
      ? t(checkout, 'Checkout')
      : value === online
        ? t(online, 'Online')
        : showValue(value)

export function missingImpact(finding: Assessment, comparison: Comparison, t: T) {
  const empty = comparison.buckets.find((b) => b.value === '')!.count
  const prefix =
    empty === 1
      ? t('В одной записи канал не указан. ', 'One record has no channel. ')
      : t(`Записей без канала — ${empty}. `, `Records with a missing channel — ${empty}. `)
  if (finding.impact === 'none') return t('У всех записей указан канал.', 'Every record has a channel.')
  if (finding.impact === 'tie') {
    const name = finding.leader === 'checkout' ? t('онлайн', 'online') : t('касса', 'checkout')
    const n = Math.max(
      ...comparison.buckets.filter((b) => [checkout, online].includes(b.value)).map((b) => b.count),
    )
    return (
      prefix +
      t(
        `Если это ${name}, получится ничья ${n} к ${n}.`,
        `If assigned to ${name}, the result is a ${n}–${n} tie.`,
      )
    )
  }
  return (
    prefix +
    (finding.impact === 'stable'
      ? t('Этих записей недостаточно, чтобы изменить лидера.', 'These records cannot change the lead.')
      : t(
          'От неизвестного канала зависит, какой канал окажется первым.',
          'The missing channel could determine the leader.',
        ))
  )
}

export function findings(audit: Audit, lang: Language) {
  const t = translate(lang)
  const { missing, groups, participants, repeats, spaces } = audit
  return [
    ...missing
      .filter((item) => item.ids.length || item.field === 'channel')
      .map(({ field, ids }) => ({
        title: t('Пропуски', 'Missing values'),
        field,
        ids,
        note: ids.length
          ? t('Значение неизвестно. Учитываем отдельно.', 'Unknown values count separately.')
          : t('Все значения заполнены.', 'All values are present.'),
      })),
    {
      title: t('Полные совпадения', 'Exact matches'),
      field: t('Все поля', 'All fields'),
      ids: participants,
      note: t(
        `Групп — ${groups.length}, участников — ${participants.length}, повторов сверх первого — ${repeats.length}.`,
        `Groups — ${groups.length}, matching records — ${participants.length}, repeats beyond the first — ${repeats.length}.`,
      ),
    },
    {
      title: t('Крайние пробелы', 'Outer spaces'),
      field: 'channel',
      ids: spaces,
      note: spaces.length
        ? t('Без очистки появятся отдельные категории.', 'Untrimmed labels form separate categories.')
        : t('Лишних пробелов нет.', 'No outer spaces found.'),
    },
  ].map((item) => ({ ...item, share: percent(item.ids.length, audit.total, lang) }))
}
