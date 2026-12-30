import type { Ref } from 'react'
import { useDail } from '../../ui.tsx'
import { Notice } from '../../projects/shared.tsx'
import type { useConfig } from '../../assistant/Codex.tsx'
import type { Consent, Depth } from '../analyst.ts'
import { Sources } from './Relationships.tsx'
import { DepthChoice } from './DepthChoice.tsx'
import { Rules } from '../../tools/metrics/Rules.tsx'

export type Preview = Consent & { question: string; recalculateId?: string }

type Props = {
  ref: Ref<HTMLElement>
  preview: Preview
  busy: boolean
  config: ReturnType<typeof useConfig>
  changeDepth: (next: Depth) => void
  confirm: () => void
  cancel: () => void
}

export function Confirmation({ ref, preview, busy, config, changeDepth, confirm, cancel }: Props) {
  const { t } = useDail()
  return (
    <section className="paper qa-card va-consent" ref={ref}>
      <div className="qa-actions">
        <span className="minor">{t('Подтверждение', 'Confirmation')}</span>
        <span className="qa-fill" />
        <span className="qa-caption">Codex · {preview.model}</span>
      </div>
      <h2>{preview.question}</h2>
      <DepthChoice depth={preview.depth} disabled={busy} change={changeDepth} />
      {preview.recalculateId && (
        <p className="qa-note">
          {t(
            'ИИ заново выберет метод и проверит вопрос по текущим данным в новом диалоге. Прежний отчёт сохранится.',
            'The analyst will choose a method afresh using the current data in a new conversation. The old report stays available.',
          )}
        </p>
      )}
      <Sources tables={preview.tables} label={t('Рабочие таблицы проекта', 'Project tables')} />
      <Rules rules={preview.businessMetrics} tables={preview.tables} />
      {preview.projectRulesChanged && (
        <p className="qa-note">
          {t(
            'Правила проекта изменились. Старые ответы и договорённости останутся в истории на компьютере. Если нужно, уточни вопрос.',
            'Project rules changed. Previous answers and agreements stay in local history. Clarify your question if needed.',
          )}
        </p>
      )}
      {!!preview.omittedRules && (
        <p className="qa-note">
          {t(
            'Часть правил недоступна для ИИ из-за скрытых полей, личных данных или условий с пустой строкой. Проверь состав запроса. Исключено правил',
            'Some rules contain hidden fields, personal details or exact blank filters. Review the request. Rules excluded',
          )}{' '}
          · {preview.omittedRules}
        </p>
      )}
      <p>
        {t(
          'Codex получит вопрос, часть диалога, названия таблиц и столбцов, разрешённые описания из словаря и сводки.',
          'Codex receives your question, relevant chat history, table and column names, shared dictionary entries and summaries.',
        )}{' '}
        {preview.exampleLimit === 0
          ? t(
              'Чтобы уместить все таблицы, DAIL убрал примеры значений.',
              'DAIL omitted examples to fit all tables.',
            )
          : t(
              `Примеров значений на столбец — до ${preview.exampleLimit ?? 5}.`,
              `Up to ${preview.exampleLimit ?? 5} sample values per column.`,
            )}{' '}
        {t(
          'Далее Codex получит результаты расчётов. Перед объединением таблиц ты увидишь связь.',
          'Codex will also receive calculation results. Review relationships before any join.',
        )}
      </p>
      <details>
        <summary>
          {t('Что получит Codex в первом запросе', 'Preview the first request to Codex')}
        </summary>
        <pre>{preview.prompt}</pre>
      </details>
      <strong>
        {t('По подписке ChatGPT · до ', 'ChatGPT plan · up to ')}
        {preview.limit}
        {t(' обращений на вопрос', ' calls per question')}
      </strong>
      <p className="qa-caption">
        {t(
          'Каждое обращение расходует лимит ChatGPT. API-ключ не используется. Если лимит закончится во время запроса, могут списаться купленные кредиты.',
          'Each call uses your ChatGPT allowance. No API key is used. If the limit is reached during a request, purchased credits may apply.',
        )}
      </p>
      <div className="qa-actions">
        <button
          type="button"
          className="primary"
          disabled={busy || !config.value || !preview.token}
          onClick={confirm}
        >
          {config.value?.enabled
            ? t('Подтвердить и отправить', 'Confirm and send')
            : t('Включить ИИ и отправить', 'Enable AI and send')}
        </button>
        <button type="button" className="outline" disabled={busy} onClick={cancel}>
          {preview.recalculateId ? t('Отмена', 'Cancel') : t('Изменить вопрос', 'Edit question')}
        </button>
      </div>
      {config.error && <Notice error={config.error} retry={config.refresh} />}
    </section>
  )
}
