import { useDail } from '../../ui.tsx'
import type { Dataset } from '../../projects/api.ts'
import { label } from '../../quality/words.ts'
import { roles, semantics, type Card, type Field, type Entries } from './model.ts'

type Details = {
  field: Field
  card: Card
  busy: boolean
  edit: (values: Partial<Card>) => void
}

export function Properties({
  field,
  card,
  busy,
  edit,
  data,
  entries,
}: Details & { data: Dataset; entries: Entries }) {
  const { t, state } = useDail()
  return (
    <>
      <dl className="dict-meta">
        <div>
          <dt>{t('Исходное название', 'Source name')}</dt>
          <dd>{field.original}</dd>
        </div>
        <div>
          <dt>{t('Метка для ИИ', 'Alias for AI')}</dt>
          <dd>
            <code>{field.alias}</code>
          </dd>
        </div>
        <div>
          <dt>{t('Тип значений', 'Value type')}</dt>
          <dd>{label(field.type, t)}</dd>
        </div>
      </dl>
      <p className="dict-note">
        {entries.audited
          ? t(
              'Тип значений определён по аудиту этой версии.',
              'Value type from the audit of this version.',
            )
          : t(
              'Тип оценён по первым записям. Проверено',
              'Type estimated from the first records. Checked',
            ) +
            ' ' +
            entries.sample.toLocaleString(state.lang) +
            ' ' +
            t('из', 'of') +
            ' ' +
            data.rows.toLocaleString(state.lang) +
            '.'}
      </p>
      <label>
        {t('Понятное название', 'Display name')}
        <input
          value={card.label}
          maxLength={120}
          disabled={busy}
          placeholder={t('Видно только тебе', 'Only visible to you')}
          onChange={(e) => edit({ label: e.target.value })}
        />
      </label>
      <div className="dict-pair">
        <label>
          {t('Единица измерения', 'Unit')}
          <input
            value={card.unit}
            disabled={busy}
            maxLength={50}
            onChange={(e) => edit({ unit: e.target.value })}
          />
        </label>
        <label>
          {t('Роль в анализе', 'Role in analysis')}
          <input
            value={card.role}
            disabled={busy}
            maxLength={100}
            onChange={(e) => edit({ role: e.target.value })}
          />
        </label>
      </div>
    </>
  )
}

export function Meaning({
  field,
  card,
  busy,
  edit,
  suggestion,
}: Details & { suggestion?: { text: string; semantic: Card['semantic']; ai: boolean } }) {
  const { t } = useDail()
  const [roleRu, roleEn] = roles[field.suggestedRole]
  const role = t(roleRu, roleEn)
  return (
    <>
      <label>
        {t('Что означает столбец', 'What this column means')}
        <textarea
          value={card.description}
          disabled={busy}
          maxLength={500}
          rows={2}
          placeholder={t(
            'Например, сумма продажи товара',
            'For example, the sale amount for a product',
          )}
          onChange={(e) => edit({ description: e.target.value })}
        />
      </label>
      {suggestion && suggestion.text !== card.description && (
        <div className="dict-caution">
          <b>
            {suggestion.ai
              ? t('Предложение ИИ', 'AI suggestion')
              : t('Предложение DAIL', 'DAIL suggestion')}
          </b>
          <p>{suggestion.text}</p>
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => edit({ description: suggestion.text, share: false })}
          >
            {t('Подставить в черновик', 'Use in draft')}
          </button>
        </div>
      )}
      {(card.semantic === 'quantity' || field.suggestion === 'quantity') && !card.description && (
        <div className="dict-line">
          <span>{t('Что здесь посчитано?', 'What is counted here?')}</span>
          {[
            t('Количество товаров', 'Items purchased'),
            t('Количество заказов', 'Order count'),
            t('Количество дней', 'Day count'),
          ].map((text) => (
            <button
              key={text}
              className="link"
              type="button"
              disabled={busy}
              onClick={() => edit({ description: text })}
            >
              {text}
            </button>
          ))}
        </div>
      )}
      <label>
        {t('Смысловой тип', 'Semantic type')}
        <select
          disabled={busy}
          value={card.semantic}
          onChange={(e) => edit({ semantic: e.target.value as Card['semantic'] })}
        >
          {Object.entries(semantics).map(([key, [ru, en]]) => (
            <option key={key} value={key}>
              {t(ru, en)}
            </option>
          ))}
        </select>
      </label>
      {!suggestion && field.suggestion !== 'unknown' && (
        <p className="dict-note">
          {t('Предположение DAIL', 'DAIL suggestion')} ·{' '}
          {t(semantics[field.suggestion][0], semantics[field.suggestion][1])} · {role}{' '}
          {(field.suggestion !== card.semantic || !card.role) && (
            <button
              className="link"
              disabled={busy}
              type="button"
              onClick={() => edit({ semantic: field.suggestion, role: card.role || role })}
            >
              {t('Использовать', 'Use suggestion')}
            </button>
          )}
        </p>
      )}
    </>
  )
}
