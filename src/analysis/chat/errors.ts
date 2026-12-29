import type { T } from '../../core/demo.ts'
import { failure } from '../../assistant/Codex.tsx'

export function explanation(code: string, t: T) {
  switch (code) {
    case 'preview_stale':
      return t(
        'Срок подтверждения истёк или вопрос изменился. Проверь вопрос и подготовь запрос заново.',
        'Confirmation expired or the question changed. Review the question and prepare a new request.',
      )
    case 'size_limit':
      return t(
        'В запрос не помещаются все сведения о проекте. Начни новый диалог или создай отдельный проект с нужными таблицами.',
        'The project context is too large. Start a new conversation or use a separate project with the relevant tables.',
      )
    case 'unverified':
      return t(
        'Не получилось подтвердить вывод ИИ по рассчитанным значениям. Проверь таблицы расчётов ниже или задай более узкий вопрос.',
        'The calculations could not verify the AI conclusion. Check the results below or ask a more specific question.',
      )
    case 'invalid_reply':
      return t(
        'Codex прислал ответ, который DAIL не смог обработать. Попробуй спросить об одном показателе за раз.',
        'DAIL could not process the Codex response. Try asking about one metric at a time.',
      )
    case 'invalid':
      return t(
        'Проверь, нет ли в вопросе личных данных, контактов и секретных ключей. Вопрос не отправлен.',
        'Check for personal data, contact details or private keys in the question. It was not sent.',
      )
    case 'version_changed':
      return t(
        'Состав или версии таблиц изменились. Подготовь вопрос заново.',
        'The project tables changed. Prepare your question again.',
      )
    case 'sql':
      return t(
        'Не удалось завершить расчёт. Проверь условия вопроса или уточни, какие данные сравнить.',
        'Calculation could not be completed. Check your conditions or clarify what to compare.',
      )
    case 'interrupted':
      return t(
        'Работа прервалась. Можно задать вопрос ещё раз.',
        'Analysis was interrupted. You can ask again.',
      )
    case 'disconnected':
      return t(
        'Соединение с Codex прервалось. Проверь подключение в настройках DAIL.',
        'The Codex connection was interrupted. Check it in DAIL settings.',
      )
    case 'protocol':
      return t(
        'Не получилось прочитать ответ Codex. Проверь подключение в настройках DAIL.',
        'Could not read the Codex response. Check the connection in DAIL settings.',
      )
    default:
      return failure(code, t)
  }
}

export function sqlIssue(error: string, t: T) {
  if (/^Join duplicates measures/i.test(error))
    return t(
      'Расчёт остановлен. После объединения одна сумма могла попасть в расчёт несколько раз. Проверь итоги по каждой таблице отдельно.',
      'This calculation was blocked because the join could count an amount more than once. Check totals for each table separately.',
    )
  if (/^No matching keys/i.test(error))
    return t(
      'Общих значений в выбранных столбцах нет. Проверь написание и формат ключей.',
      'There are no shared values. Check the spelling and format of the keys.',
    )
  if (/^Join exceeds/i.test(error))
    return t(
      'После объединения получилось бы больше двух миллионов строк. Выбери столбцы с меньшим числом повторов.',
      'The join would produce over two million rows. Choose keys with fewer duplicates.',
    )
  if (/^Use one|^Review the join/i.test(error))
    return t(
      'Так связать таблицы за один шаг нельзя. Начни с двух таблиц с общим ключом.',
      'This join could not be run in one step. Start with two tables that share a key.',
    )
  if (/hidden column/i.test(error))
    return t(
      'Выбранный столбец скрыт от ИИ. Используй другой ключ.',
      'This column is hidden from the analyst. Choose another key.',
    )
  if (/memory limit|time limit/i.test(error))
    return t(
      'Расчёт превысил лимит памяти или времени. Сузь период или уменьши число групп.',
      'The calculation exceeded the memory or time limit. Narrow the period or reduce the number of groups.',
    )
  if (/nonfinite/i.test(error))
    return t(
      'В расчёте нет конечного числа. Проверь, есть ли группы с нулевым знаменателем.',
      'The calculation produced a non-finite value. Check for groups with a zero denominator.',
    )
  if (/^Check column|^Unknown table/i.test(error))
    return t(
      'Не удалось сопоставить таблицы, столбцы или их типы. Проверь названия и единицы измерения.',
      'Could not match tables, columns or data types. Check field names and units.',
    )
  if (/at most 20 columns/i.test(error))
    return t(
      'В результате больше 20 столбцов. Выбери меньше показателей.',
      'The result exceeds 20 columns. Choose fewer metrics.',
    )
  return t(
    'DAIL не смог выполнить предложенный запрос. Причина указана под SQL. Этот расчёт не использован в выводах.',
    'DAIL could not execute this calculation. See the SQL details for the reason. This result was excluded.',
  )
}
