import { useDail } from '../../ui.tsx'
import type { Draft } from '../types.ts'
import { overview, type Preview } from './labels.tsx'

type Props = {
  preview: Preview
  draft: Draft
  busy: boolean
  titles: boolean
  share: (value: boolean) => void
  interpret: boolean
  setExplain: (value: boolean) => void
  canDeepen: boolean
  deep: boolean
  setExplore: (value: boolean) => void
  ranking: boolean
  remaining: number
  used: number
  limit: number
}

export function Packet({
  preview: p,
  draft,
  busy,
  titles,
  share,
  interpret,
  setExplain,
  canDeepen,
  deep,
  setExplore,
  ranking,
  remaining,
  used,
  limit,
}: Props) {
  const { t } = useDail()
  const fields = p.payload.columns
  const shared = fields.map((c) => c.title).filter(Boolean)
  return (
    <>
      <strong>{overview(p.payload, interpret, deep, t)}</strong>
      <div className="qa-packet">
        <p>
          {draft.source === 'dictionary_ai'
            ? t(
                'В Codex уйдут задание на описание таблицы, типы полей',
                'Codex will receive a request to describe the table, field types',
              )
            : t('В Codex уйдут вопрос, типы полей', 'Codex will receive your question, field types')}
          {p.payload.facts.length ? t(' и размер таблицы', ' and table size') : ''}
          {fields.some((c) => c.description || c.role || c.unit || c.semantic_type)
            ? t(', разрешённые описания из словаря', ', approved dictionary descriptions')
            : ''}
          {p.payload.previous
            ? t(
                ' и параметры прошлого расчёта без значений фильтров',
                ' and previous settings without filter values',
              )
            : ''}
          . {t('Строки и файл останутся на компьютере.', 'Rows and the file stay on your computer.')}
        </p>
        {draft.source !== 'dictionary_ai' && p.payload.question !== draft.question && (
          <p>
            {t('Вопрос для Codex', 'Question for Codex')} · {p.payload.question}
          </p>
        )}
        {p.payload.previous?.filtered && (
          <p>
            {t(
              'Для всех показателей сохранятся условия отбора из прошлого расчёта.',
              'All measures will keep your previous filters.',
            )}
          </p>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={titles}
            disabled={busy}
            onChange={(e) => share(e.target.checked)}
          />
          {t('Передать названия столбцов', 'Share column names')}
          {titles && ' · ' + shared.length + t(' из ', ' of ') + fields.length}
        </label>
        {shared.length > 0 && <div className="qa-titles">{shared.join(' · ')}</div>}
        {p.warnings?.includes('unsafeMeaning') && (
          <p>
            {t(
              'DAIL скрыл часть описаний из словаря, чтобы не передать личные сведения.',
              'DAIL withheld some descriptions to avoid sharing private details.',
            )}
          </p>
        )}
        {!ranking && remaining >= 2 && (
          <label className="check">
            <input
              type="checkbox"
              className="qa-interpret"
              checked={interpret}
              disabled={busy}
              onChange={(e) => setExplain(e.target.checked)}
            />
            {t('Получить вывод ИИ по результатам', 'Get AI interpretation of results')}
          </label>
        )}
        {!ranking && canDeepen && (
          <label className="check">
            <input
              type="checkbox"
              className="qa-deep"
              checked={deep}
              disabled={busy}
              onChange={(e) => setExplore(e.target.checked)}
            />
            {t('Углубить анализ при необходимости', 'Go deeper if needed')}
          </label>
        )}
        {ranking ? (
          <p>
            {t(
              'Названия групп, позиции рейтинга и итоговые значения останутся на компьютере.',
              'Group names, ranked items and results stay on your computer.',
            )}
          </p>
        ) : interpret ? (
          <p>
            {p.payload.task === 'structure' &&
              t(
                'DAIL сообщит, какие поля вместе отличают каждую строку. Сами коды останутся на компьютере. ',
                'DAIL will share which fields uniquely identify each row. Actual codes stay on your computer. ',
              )}
            {t(
              'Для вывода Codex получит те же сведения и сводные показатели без названий групп и значений фильтров. DAIL может скрыть часть групп. Группы, где меньше пяти строк, скрыты всегда.',
              'For interpretation, Codex receives the same information and aggregates without group names or filter values. Some groups may be hidden, including groups with fewer than five rows.',
            )}
          </p>
        ) : (
          remaining > 0 && (
            <p>
              {remaining === 1 &&
                t('По этому вопросу остался один запрос. ', 'One request remains for this question. ')}
              {t(
                'Результаты расчётов останутся на компьютере. ИИ не будет их объяснять.',
                'Calculation results stay local without AI interpretation.',
              )}
            </p>
          )
        )}
        <details>
          <summary>{t('Что получит Codex', 'What Codex will receive')}</summary>
          <p>{t('Модель', 'Model')} · GPT-6.2 Sol · medium</p>
          <pre tabIndex={0}>
            {p.prompt}
            {deep &&
              p.reviewPrompt &&
              '\n\n' + t('Шаблон второго запроса', 'Second request template') + '\n' + p.reviewPrompt}
            {interpret &&
              p.interpretationPrompt &&
              '\n\n' +
                (deep
                  ? t(
                      'Шаблон третьего запроса при дополнительных проверках',
                      'Third request template if more checks are needed',
                    )
                  : t('Шаблон второго запроса', 'Second request template')) +
                '\n' +
                p.interpretationPrompt}
          </pre>
        </details>
      </div>
      <p className="caption">
        {(!ranking || used > 0) && (
          <>
            {t('Обращения к ИИ', 'AI calls')} · {used} / {deep ? 3 : limit}.{' '}
          </>
        )}
        {remaining > 0 &&
          (deep
            ? t(
                'Ты подтверждаешь до трёх запросов. Третий понадобится только после дополнительных расчётов. ',
                'You approve up to three requests. A third is only needed after additional calculations. ',
              )
            : interpret
              ? t('Ты подтверждаешь до двух запросов. ', 'You approve up to two requests. ')
              : t('Ты подтверждаешь один запрос. ', 'You approve one request. '))}
        {t(
          'Каждый расходует лимит ChatGPT. Если лимит закончится, возможен расход купленных кредитов.',
          'Each uses your ChatGPT allowance. Purchased credits may apply if it runs out.',
        )}
      </p>
    </>
  )
}
