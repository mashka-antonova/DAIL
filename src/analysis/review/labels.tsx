import type { T } from '../../core/demo.ts'
import type { Status } from '../../assistant/Codex.tsx'

export type Preview = {
  blocked: boolean
  localRanking?: boolean
  matchedText?: string
  warnings?: string[]
  prompt: string
  reviewPrompt?: string
  interpretationPrompt?: string
  token: string
  payload: {
    question: string
    rankLimit?: number
    columns: {
      id: string
      title?: string
      type: string
      description?: string
      unit?: string
      role?: string
      semantic_type?: string
    }[]
    facts: { metric: string; value: number }[]
    previous?: { filtered: boolean }
    task: 'structure' | 'analysis'
  }
}

export function blockedReason({ warnings = [], matchedText }: Preview, t: T) {
  if (warnings.includes('tooLong'))
    return t(
      'Сократи вопрос или описания полей в словаре. Вместе они слишком длинные.',
      'Shorten the question or the field descriptions in the dictionary. Together they are too long.',
    )
  if (warnings.includes('numbers'))
    return t(
      'В вопросе есть число, которое может быть значением из таблицы. Размер рейтинга можно указать как «топ-3». Числовые условия задай на компьютере.',
      'A number in your question may be a table value. For rankings, try “top 3”. Set numeric filters locally.',
    )
  if (warnings.includes('cells') && matchedText)
    return (
      <>
        <bdi>«{matchedText}»</bdi>{' '}
        {t(
          'совпадает со значением из таблицы. Замени этот фрагмент или задай условие на компьютере.',
          'matches a value in your table. Rephrase this part or set a filter locally.',
        )}
      </>
    )
  if (warnings.includes('cells'))
    return t(
      'Часть вопроса или описания совпала со значением из таблицы. Попробуй спросить о группах без конкретных значений.',
      'Part of the question or a description matches a cell. Try asking about groups without naming individual values.',
    )
  if (warnings.includes('headers'))
    return t(
      'Название поля в вопросе не удалось скрыть. Опиши задачу своими словами без точного названия столбца.',
      'A field name in the question could not be hidden. Describe the task without the exact column name.',
    )
  if (warnings.includes('sensitive'))
    return t(
      'В вопросе могут быть личные сведения, название файла или проекта. Убери их и попробуй снова.',
      'The question may contain personal details, a file name or a project name. Remove those and try again.',
    )
  if (warnings.includes('unsafeMeaning'))
    return t(
      'В словаре проверь описания, разрешённые для ИИ. В них могут быть личные сведения.',
      'Check the dictionary descriptions shared with AI. They may contain personal information.',
    )
  return t(
    'DAIL не смог проверить текст для отправки. Переформулируй вопрос или выполни расчёт на компьютере.',
    'DAIL could not verify the text for sharing. Rephrase your question or run a local calculation.',
  )
}

export function progress(run: Status | undefined, t: T) {
  if (!run) return t('Проверяю данные…', 'Checking data…')
  if (run.state === 'checking') return t('Проверяю подключение…', 'Checking connection…')
  switch (run.info.phase) {
    case 'reviewing':
      return t('Помощник решает, что ещё стоит проверить…', 'Deciding whether more checks are needed…')
    case 'deepening':
      return t('DAIL выполняет дополнительные проверки…', 'Running additional checks…')
    case 'interpreting':
      return t(
        'Помощник изучает результаты и готовит ответ…',
        'Interpreting results and writing your answer…',
      )
    case 'calculating':
      return t(
        'DAIL проверяет данные и считает показатели…',
        'Checking the data and calculating metrics…',
      )
    default:
      return t('Помощник выбирает проверки и показатели…', 'Selecting checks and metrics…')
  }
}

export function overview(payload: Preview['payload'], interpret: boolean, deep: boolean, t: T) {
  if (payload.rankLimit)
    return t(
      'Помощник выберет поля и объяснит, как сравнить позиции. DAIL составит рейтинг на компьютере.',
      'The assistant will select fields and explain the ranking metric. DAIL will calculate the ranking locally.',
    )
  if (payload.task === 'structure')
    return t(
      'Помощник опишет столбцы и предложит, что означает одна строка. DAIL проверит пропуски и повторы на компьютере.',
      'The assistant will describe the columns and suggest what one row represents. DAIL will check for missing values and duplicates locally.',
    )
  if (deep)
    return t(
      'Помощник изучит первые результаты и, если нужно, назначит дополнительные проверки. DAIL выполнит их на компьютере.',
      'The assistant will review the first results and request more checks if needed. DAIL will run them on your computer.',
    )
  if (interpret)
    return t(
      'Помощник выберет проверки и объяснит результат. DAIL проведёт расчёты на компьютере.',
      'The assistant will select checks, DAIL will run them locally, and the assistant will explain the results.',
    )
  return t(
    'Помощник выберет показатели. DAIL посчитает их по этой версии и откроет отчёт.',
    'The assistant will select metrics. DAIL will calculate them on this version and open your report.',
  )
}
