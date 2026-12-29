import { useDail } from '../ui.tsx'
import type { PanelProps } from './types.ts'
import { Check, toggle, type Config } from './settings/controls.tsx'
import { Comparisons } from './settings/Comparisons.tsx'
import { PolicyEditor } from './settings/PolicyEditor.tsx'
import { RuleEditor } from './settings/RuleEditor.tsx'

type Topic = 'missing' | 'formats' | 'duplicates' | 'anomalies' | 'rules'

function Thresholds({ settings: s, change }: Config) {
  const { t } = useDail()
  const names = {
    rare: t('Редкая категория, меньше %', 'Rare category, below %'),
    dominant: t('Преобладающая, больше %', 'Dominant category, above %'),
    missing: t('Много пропусков, больше %', 'High missing rate, above %'),
    iqr: t('Коэффициент IQR', 'IQR multiplier'),
    short: t('Короче, символов', 'Shorter than, characters'),
    long: t('Длиннее, символов', 'Longer than, characters'),
  }
  return (
    <div className="qp-stack">
      <div className="qp-fields">
        {(Object.keys(names) as (keyof typeof names)[]).map((k) => (
          <label key={k}>
            {names[k]}
            <input
              type="number"
              min={0}
              step={k === 'short' || k === 'long' ? 1 : 'any'}
              max={
                ['rare', 'dominant', 'missing'].includes(k) ? 100 : k === 'iqr' ? 1000000 : 104857600
              }
              value={s.thresholds[k]}
              onChange={(e) => {
                const v = e.target.valueAsNumber
                change({ ...s, thresholds: { ...s.thresholds, [k]: Number.isFinite(v) ? v : 0 } })
              }}
            />
          </label>
        ))}
      </div>
      {s.thresholds.short > s.thresholds.long && (
        <p role="alert">
          {t('Нижняя граница длины больше верхней.', 'The lower length limit exceeds the upper limit.')}
        </p>
      )}
      <p className="caption">
        {t(
          'Доля категории считается среди заполненных значений, доля пропусков — среди всех записей. Эти границы помогают выбрать, что изучить. Выход за них сам по себе не доказывает ошибку.',
          'Category rates use filled cells. Missing rates use all records. Thresholds help prioritize review. Crossing a threshold alone does not establish an error.',
        )}
      </p>
    </div>
  )
}

export function Options({
  topic,
  props,
  expanded = false,
}: {
  topic: Topic
  props: PanelProps
  expanded?: boolean
}) {
  const { t } = useDail()
  const titles = {
    missing: t('Словарь и правила пропусков', 'Dictionary and missing value settings'),
    formats: t('Регион, роли и названия столбцов', 'Region, roles and column names'),
    anomalies: t('Пороги и границы выбросов', 'Thresholds and outlier limits'),
    duplicates: t('Настроить сравнения и ключи', 'Configure comparisons and keys'),
    rules: t('Настроить правила', 'Manage rules'),
  }
  return (
    <details
      className="qp-options"
      open={expanded || (topic === 'rules' && props.draft) ? true : undefined}
    >
      <summary>{titles[topic]}</summary>
      <div className="qp-option-body">
        {topic === 'rules' ? (
          <RuleEditor {...props} />
        ) : topic === 'anomalies' ? (
          <Thresholds {...props} />
        ) : topic === 'duplicates' ? (
          <Comparisons {...props} />
        ) : (
          <PolicyEditor {...props} missing={topic === 'missing'} />
        )}
      </div>
    </details>
  )
}

export function Settings(props: PanelProps) {
  const { settings: s, change } = props
  const { t } = useDail()
  const available: Record<string, string> = {
    profile: t(
      'Профили столбцов, пропуски, форматы и аномалии',
      'Column profiles, missing values, formats and anomalies',
    ),
    exact: t('Полные совпадения', 'Exact matches'),
    normalized: t('Сравнение после нормализации', 'Normalized matching'),
    key: t('Повторяющиеся ключи', 'Repeated keys'),
    conflict: t('Противоречия при одном ключе', 'Conflicts by key'),
    rules: t('Пользовательские правила', 'Custom rules'),
  }
  function move(i: number, by: number) {
    const steps = [...s.steps]
    steps.splice(i + by, 0, ...steps.splice(i, 1))
    change({ ...s, steps })
  }
  return (
    <div className="qp qp-stack">
      <label>
        {t('Цель проверки', 'Audit objective')}
        <input
          value={s.question}
          maxLength={2000}
          onChange={(e) => change({ ...s, question: e.target.value })}
          placeholder={t(
            'Например, можно ли сравнить продажи по регионам?',
            'For example, can I compare sales across regions?',
          )}
        />
      </label>
      <div className="qp-stack">
        <strong>{t('Порядок проверок', 'Check order')}</strong>
        {[...s.steps, ...Object.keys(available).filter((k) => !s.steps.includes(k))].map((k, i) => {
          const index = s.steps.indexOf(k)
          const required = k === 'profile'
          const needed =
            k === 'normalized' && !s.normalize.length
              ? t('Выбери различия', 'Choose normalizations')
              : k === 'key' && !s.keys.length
                ? t('Выбери ключ', 'Choose a key')
                : k === 'conflict' && !s.constant.length
                  ? t('Выбери постоянные поля', 'Choose dependent fields')
                  : k === 'rules' && !s.rules.length
                    ? t('Добавь правило', 'Add a rule')
                    : ''
          return (
            <div className="qp-row qp-step" key={k}>
              <Check
                value={index >= 0}
                disabled={required || (!!needed && index < 0)}
                toggle={() => change({ ...s, steps: toggle(s.steps, k) })}
              >
                {available[k]}
              </Check>
              {needed && <span className="caption">{needed}</span>}
              {index >= 0 && !required && (
                <div>
                  <button
                    type="button"
                    disabled={index <= 1}
                    aria-label={available[k] + ' · ' + t('Выше', 'Move up')}
                    onClick={() => move(i, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={index >= s.steps.length - 1}
                    aria-label={available[k] + ' · ' + t('Ниже', 'Move down')}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <p className="caption">
        {t(
          'Профиль строится первым. Дополнительные сравнения учитывают все записи и могут занять больше времени. Изменения касаются следующего запуска.',
          'Profiling comes first. Additional comparisons include every record and may take longer. Changes apply to the next run.',
        )}
      </p>
      {(['missing', 'formats', 'anomalies', 'duplicates', 'rules'] as const).map((topic) => (
        <Options key={topic} topic={topic} props={props} />
      ))}
    </div>
  )
}
