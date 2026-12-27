import type { T } from '../core/demo.ts'
import type { Finding } from './types.ts'

const names: Record<string, [string, string]> = {
  precision: ['Числа за пределами точности', 'Numbers outside precision limits'],
  units: ['Разные единицы измерения', 'Mixed units'],
  timezone: ['Разные правила часовых поясов', 'Mixed time zone conventions'],
  overview: ['Обзор', 'Overview'],
  columns: ['Столбцы', 'Columns'],
  duplicates: ['Дубликаты', 'Duplicates'],
  formats: ['Форматы', 'Formats'],
  anomalies: ['Аномалии', 'Anomalies'],
  rules: ['Правила', 'Rules'],
  profile: ['Профили столбцов', 'Column profiles'],
  save: ['Сохранение', 'Saving'],
  review: ['Требует проверки', 'Needs review'],
  confirmed: ['Подтверждённая ошибка', 'Confirmed issue'],
  accepted: ['Допустимо', 'Accepted'],
  deferred: ['Отложено', 'Deferred'],
  resolved: ['Исправлено', 'Resolved'],
  error: ['Ошибка', 'Error'],
  warning: ['Предупреждение', 'Warning'],
  observation: ['Наблюдение', 'Observation'],
  exact: ['Полные совпадения', 'Exact matches'],
  normalized: ['После нормализации', 'Normalized matches'],
  key: ['Совпадения по ключу', 'Matching keys'],
  conflict: ['Противоречия', 'Conflicts'],
  missingKey: ['Неполный ключ', 'Incomplete key'],
  emptyRows: ['Пустые записи', 'Empty records'],
  header: ['Особенности заголовка', 'Header issues'],
  empty: ['Пустые ячейки', 'Empty cells'],
  space: ['Только пробелы', 'Whitespace only'],
  token: ['Возможные пропуски', 'Missing markers'],
  service: ['Возможные служебные значения', 'Possible placeholders'],
  missing: ['Пропуски', 'Missing values'],
  highMissing: ['Много пропусков', 'High missing rate'],
  emptyColumn: ['Нет заполненных значений', 'No filled values'],
  constant: ['Одно значение', 'Constant'],
  candidateKey: ['Возможный ключ', 'Candidate key'],
  identifier: ['Возможный идентификатор', 'Possible identifier'],
  spaces: ['Пробелы по краям', 'Outer spaces'],
  invisible: ['Невидимые символы', 'Invisible characters'],
  case: ['Различия в регистре', 'Inconsistent case'],
  short: ['Короткие строки', 'Short strings'],
  long: ['Длинные строки', 'Long strings'],
  rare: ['Редкие категории', 'Rare categories'],
  dominant: ['Доминирующая категория', 'Dominant category'],
  zero: ['Нули', 'Zeros'],
  negative: ['Отрицательные значения', 'Negative values'],
  outlier: ['Возможные выбросы', 'Potential outliers'],
  ambiguous: ['Неоднозначные значения', 'Ambiguous values'],
  invalid: ['Некорректный формат', 'Invalid format'],
  leading: ['Нули в начале', 'Leading zeros'],
  mixed: ['Смешанные типы', 'Mixed types'],
  mixedFormat: ['Смешанные форматы', 'Mixed formats'],
  rule: ['Нарушение правила', 'Rule violation'],
  id: ['Идентификатор', 'Identifier'],
  number: ['Количество', 'Quantity'],
  category: ['Категория', 'Category'],
  text: ['Текст', 'Text'],
  date: ['Дата', 'Date'],
  integer: ['Целое число', 'Integer'],
  decimal: ['Десятичное число', 'Decimal'],
  boolean: ['Логический', 'Boolean'],
  time: ['Время', 'Time'],
  datetime: ['Дата и время', 'Date and time'],
  percent: ['Процент', 'Percent'],
  money: ['Сумма', 'Money'],
  unknown: ['Недостаточно данных', 'Insufficient data'],
  duplicate: ['Одинаковые названия', 'Identical names'],
  repeated: ['Повторные пробелы', 'Repeated spaces'],
  collision: ['Совпадение после преобразования', 'Naming collision'],
  style: ['Разные стили', 'Mixed styles'],
  special: ['Особые символы', 'Special characters'],
  scripts: ['Кириллица и латиница', 'Mixed alphabets'],
  generic: ['Типовое название', 'Generic name'],
  reserved: ['Название совпадает со служебным словом SQL', 'Name matches a reserved SQL word'],
  database: ['Риск для имени в базе', 'Database naming risk'],
  required: ['Обязательное поле', 'Required'],
  unique: ['Уникальность', 'Unique'],
  min: ['Минимум', 'Minimum'],
  max: ['Максимум', 'Maximum'],
  range: ['Диапазон', 'Range'],
  allowed: ['Допустимые значения', 'Allowed values'],
  type: ['Тип', 'Type'],
  format: ['Формат', 'Format'],
  length: ['Длина', 'Length'],
  trim: ['Убрать крайние пробелы', 'Trim'],
  unicode: ['Нормализация Unicode', 'Unicode normalization'],
  auto: ['Автоматически', 'Automatic'],
  ru: ['Россия', 'Russia'],
  eu: ['Европа', 'Europe'],
  us: ['США', 'US'],
  'invalid date': ['Невозможная дата', 'Invalid date'],
  'invalid time': ['Невозможное время', 'Invalid time'],
  'invalid number': ['Неверное число', 'Invalid number'],
  done: ['Готово', 'Done'],
  cancelled: ['Отменено', 'Cancelled'],
  queued: ['В очереди', 'Queued'],
  running: ['Выполняется', 'Running'],
}
export function label(code: string, t: T) {
  return Object.hasOwn(names, code) ? t(...names[code]!) : code
}
export function advice(f: Finding, t: T): [string, string, string] {
  const code = f.code
  if (['normalized', 'exact', 'key', 'conflict'].includes(code))
    return [
      t(
        'Повторная выгрузка или разные события с общими признаками.',
        'Repeated exports or different events with shared attributes.',
      ),
      t(
        'Суммы и частоты могут завышаться. Разные значения у одного ключа иногда отражают изменения со временем.',
        'Totals may be overstated. Differences for a single key may reflect changes over time.',
      ),
      t(
        'Сверь идентификатор операции, дату и поля, которые различаются. Совпадение само по себе не доказывает ошибку.',
        'Check event ID, date and differing fields. Matches alone do not prove an error.',
      ),
    ]
  if (
    [
      'empty',
      'space',
      'token',
      'service',
      'missing',
      'highMissing',
      'emptyColumn',
      'missingKey',
      'emptyRows',
    ].includes(code)
  )
    return [
      t(
        'Значение могли не собрать или заменить условным обозначением.',
        'A value may not have been collected or may use a placeholder.',
      ),
      t(
        'При исключении записей изменится основание долей и средних.',
        'Excluding records changes the basis of averages and shares.',
      ),
      t(
        'Проверь словарь для этого поля и сравни заполненность до и после выбора правил.',
        'Check this field’s dictionary and compare completeness before and after the change.',
      ),
    ]
  if (['rule'].includes(code))
    return [
      t(
        'Запись расходится с заданным условием. Возможно исключение из правила.',
        'A record fails the condition. A valid exception is possible.',
      ),
      t(
        'Расчёт, опирающийся на это условие, может быть ненадёжным.',
        'Analyses relying on this constraint may be unreliable.',
      ),
      t(
        'Сверь границы и обработку пропусков с владельцем данных.',
        'Verify the limits and missing value policy with the data owner.',
      ),
    ]
  if (['outlier', 'negative', 'zero', 'short', 'long'].includes(code))
    return [
      t(
        'Возможны особая операция, другая единица измерения или опечатка.',
        'A special transaction, different unit or typo is possible.',
      ),
      t(
        'Крайние значения могут влиять на среднее, а разная длина кодов — на сопоставление.',
        'Extremes may affect the mean. Code length can affect matching.',
      ),
      t(
        'Сравни с соседними значениями, проверь единицы и исходную запись.',
        'Compare nearby values and verify the units and original record.',
      ),
    ]
  if (['candidateKey', 'identifier', 'leading'].includes(code))
    return [
      t(
        'Поле может кодировать объект, даже если состоит из цифр.',
        'A numeric string may identify an entity.',
      ),
      t(
        'Преобразование в число может удалить значимые нули.',
        'Conversion to a number may remove significant zeros.',
      ),
      t(
        'Проверь назначение поля и уникальность по ключу.',
        'Check the field’s role and key uniqueness.',
      ),
    ]
  if (['constant', 'rare', 'dominant'].includes(code))
    return [
      t(
        'Возможна особенность периода или способа отбора данных.',
        'The time period or selection method may affect this distribution.',
      ),
      t(
        'Оценки по небольшим группам могут быть нестабильны.',
        'Estimates for small groups may be unstable.',
      ),
      t(
        'Сверь частоты с ожидаемым составом выборки.',
        'Compare frequencies with the expected population.',
      ),
    ]
  return [
    t(
      'Данные могли прийти из источников с разными правилами записи.',
      'Sources may use different conventions.',
    ),
    t(
      'Один признак может разделиться на несколько категорий или получить неверную трактовку.',
      'A field may split into categories or be misinterpreted.',
    ),
    t(
      'Открой «Форматы» и сравни исходную запись с ожидаемым форматом.',
      'Open Formats and verify the source against the expected format.',
    ),
  ]
}
