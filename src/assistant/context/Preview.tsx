import type { T } from '../../core/demo.ts'
import type { Dataset } from '../../projects/api.ts'
import { useDail } from '../../ui.tsx'
import { factText, type SharedFact } from './facts.ts'

export type Review = {
  payload: { question: string; columns: { id: string; type: string }[]; facts: SharedFact[] }
  blocked: boolean
  warnings: string[]
  replacement?: string | null
  prompt: string
  token: string
}

const hints: Record<string, [string, string]> = {
  withheldGroups: [
    'Разбивка скрыта из-за малых групп или неполного списка.',
    'Breakdown withheld for small groups or an incomplete list.',
  ],
  answerSubset: [
    'Чтобы добавить итог, выбери все поля расчёта.',
    'Select all fields in the calculation to share its summary.',
  ],
  headers: [
    'В вопросе есть названия столбцов. Замени их нейтральными метками или переформулируй вопрос.',
    'The question contains column names. Replace them with neutral aliases or rephrase the question.',
  ],
  sensitive: [
    'Проверь вопрос. Удали числа, названия файлов и проектов, пути, личные данные или секреты. Оставь только метки выбранных полей.',
    'Review the question. Remove numbers, project or file names, paths, personal data and secrets. Keep only selected field aliases.',
  ],
  cells: [
    'В вопросе или описании есть совпадение со значением из таблицы. Переформулируй текст или выбери «Только метки и типы».',
    'A word or phrase matches a table value. Rephrase it or select Aliases and types only.',
  ],
  unsafeMeaning: [
    'Часть описаний скрыта из-за возможных личных сведений, заголовков или чисел.',
    'Parts of descriptions have been omitted due to possible personal data, headers or numbers.',
  ],
  tooLong: [
    'Сократи описания или выбери меньше столбцов.',
    'Shorten the descriptions or select fewer columns.',
  ],
  small: [
    'Скрыты малые группы и связанные с ними итоги, по которым можно восстановить число записей от 1 до 4.',
    'Small groups and related totals that might reveal a count of 1–4 have been withheld.',
  ],
  withheldStats: [
    'Часть статистики скрыта. Проверяются размер выборки, число разных значений и чувствительность поля.',
    'Some statistics are withheld based on sample size, number of distinct values and field sensitivity.',
  ],
  truncated: [
    'В сводке первые 100 показателей. Чтобы изменить состав, выбери меньше столбцов.',
    'The summary includes the first 100 metrics. Select fewer fields to change the selection.',
  ],
  noCounts: [
    'Пока нет завершённого сравнения групп по выбранным столбцам. Его можно запустить в исследовании.',
    'No completed counts for the selected fields yet. Run a group comparison in the study.',
  ],
  noComparison: [
    'Нет сохранённых изменений или результата проверки пробелов.',
    'No saved changes or whitespace preview yet.',
  ],
  noAudit: [
    'Нет готового аудита с этими настройками. Показатели качества и статистика останутся вне запроса.',
    'There is no matching completed audit. Quality metrics and statistics will be omitted.',
  ],
  noDuplicatesCheck: [
    'В этом аудите совпадения не проверялись.',
    'This audit did not check duplicates.',
  ],
  subset: [
    'Проверка совпадений относится ко всей таблице. Для этой сводки выбери все столбцы.',
    'The duplicate check covers the entire table. Select all columns to include it.',
  ],
  unmatched: [
    'Нет двух аудитов с одинаковыми правилами. Доступны только изменения самой таблицы.',
    'There are no two matching audits. Only table changes are available.',
  ],
}

function warning(code: string, t: T) {
  const pair = hints[code]
  return pair
    ? t(...pair)
    : t('Часть сведений скрыта. Проверь текст.', 'Some details are hidden. Review the text.')
}

type Props = {
  data: Dataset
  result: Review
  lock: boolean
  onQuestion: (value: string) => void
  explainAnswer: boolean
}

export function Preview({ data, result, lock, onQuestion, explainAnswer }: Props) {
  const { t } = useDail()
  return (
    <>
      {result.warnings.map((code) => (
        <p key={code} role="status" className="dict-caution">
          {warning(code, t)}
        </p>
      ))}
      {result.replacement && (
        <div>
          <p className="dict-note">{result.replacement}</p>
          <button
            type="button"
            disabled={lock}
            className="link"
            onClick={() => onQuestion(result.replacement!)}
          >
            {t('Заменить названия метками', 'Replace names with aliases')}
          </button>
        </div>
      )}
      {!result.blocked && (
        <>
          <strong>{t('Ожидается подтверждение отправки', 'Awaiting your confirmation')}</strong>
          <p>{result.payload.question}</p>
          <p className="dict-note">
            {t('Столбцов', 'Columns')} · {result.payload.columns.length}
            {' · '}
            {t('Показателей', 'Metrics')} · {result.payload.facts.length}
          </p>
          {explainAnswer && !result.payload.facts.some((f) => f.metric.startsWith('answer_')) && (
            <p className="dict-caution">
              {t(
                'Числа этого расчёта не выбраны или скрыты. ИИ не сможет объяснить конкретный результат.',
                'The calculation is omitted or hidden. AI cannot explain this specific result.',
              )}
            </p>
          )}
          {!!result.payload.facts.length && (
            <details>
              <summary>{t('Показатели с локальными названиями', 'Metrics with local names')}</summary>
              <ul>
                {result.payload.facts.map((f) => (
                  <li key={f.id}>{factText(f, data, t)}</li>
                ))}
              </ul>
            </details>
          )}
          <details>
            <summary>{t('Точный текст запроса', 'Exact request text')}</summary>
            <pre tabIndex={0}>{result.prompt}</pre>
          </details>
          <p className="dict-caution">
            {t(
              'После подтверждения вопрос и выбранные сведения получит Codex. Будет использован лимит подписки.',
              'On confirmation, Codex receives the question and selected information. This uses your plan allowance.',
            )}
          </p>
        </>
      )}
    </>
  )
}
