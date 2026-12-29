import { useDail } from '../../ui.tsx'
import { Check, Lines } from './controls.tsx'
import { kinds, availableTypes, formats, formatName } from '../ruleLabels.ts'
import type { PanelProps, Rule } from '../types.ts'
import { label } from '../words.ts'

export function RuleEditor(props: PanelProps) {
  const { settings: s, change, draft } = props
  const setRules = (rules: Rule[]) =>
    change({
      ...s,
      rules,
      steps: rules.length && !s.steps.includes('rules') ? [...s.steps, 'rules'] : s.steps,
    })
  return draft ? (
    <RuleForm {...props} draft={draft} setRules={setRules} />
  ) : (
    <RuleList {...props} setRules={setRules} />
  )
}

type RuleControls = PanelProps & { setRules: (rules: Rule[]) => void }

function RuleList({ settings: s, data, setDraft, setRules }: RuleControls) {
  const { t } = useDail()
  const options = kinds(t)
  const add = () =>
    setDraft({
      name: '',
      description: '',
      id: crypto.randomUUID().replaceAll('-', ''),
      column: 0,
      kind: 'required',
      exclusive: false,
      values: [],
      expected: '',
      severity: 'error',
      missing: 'fail',
      enabled: true,
    })
  return (
    <div className="qp-stack">
      {s.rules.length === 0 && (
        <p className="caption">
          {t(
            'Добавь условие для конкретного столбца. Например, цена должна быть больше нуля.',
            'Add a constraint for a column. For example, a price must be greater than zero.',
          )}
        </p>
      )}
      {s.rules.map((rule) => (
        <div key={rule.id} className="qp-row qp-rule">
          <Check
            value={rule.enabled}
            toggle={(enabled) =>
              setRules(s.rules.map((r) => (rule.id === r.id ? { ...r, enabled } : r)))
            }
          >
            <strong>{rule.name}</strong>
          </Check>
          <span>
            {data.columns[rule.column]} · {options[rule.kind]} · {label(rule.severity, t)}
          </span>
          <div>
            <button type="button" className="link" onClick={() => setDraft(rule)}>
              {t('Изменить', 'Edit')}
            </button>
            <button type="button" onClick={() => setRules(s.rules.filter((r) => r.id !== rule.id))}>
              {t('Удалить', 'Delete')}
            </button>
          </div>
        </div>
      ))}
      <div>
        <button type="button" className="outline" onClick={add}>
          ＋ {t('Добавить правило', 'Add rule')}
        </button>
      </div>
      <p className="caption">
        {t(
          'Изменения вступят в силу при следующем запуске. Чтобы вернуться к ним позже, сохрани план.',
          'Changes take effect on the next run. Save the plan to use them later.',
        )}
      </p>
    </div>
  )
}

function RuleForm({
  settings: s,
  data,
  run,
  draft,
  setDraft,
  setRules,
}: RuleControls & { draft: Rule }) {
  const { t } = useDail()
  const options = kinds(t)
  const { kind, column } = draft
  const length = kind === 'length'
  const numeric = length || kind === 'min' || kind === 'max' || kind === 'range'
  const update = (v: Partial<Rule>) => setDraft({ ...draft, ...v })
  const optionsFmt =
    kind !== 'format'
      ? []
      : [
          ...new Set([
            ...formats,
            ...(run?.profiles[column]?.formats.map((f) => f.name) ?? []).filter(
              (f) => !f.startsWith('invalid') && !f.includes('|'),
            ),
          ]),
        ]
  const invalid =
    numeric &&
    draft.low != null &&
    draft.high != null &&
    (draft.low > draft.high || (draft.exclusive && draft.low === draft.high))
  const canSave = !invalid && !!draft.name.trim() && (kind !== 'allowed' || !!draft.values?.length)
  return (
    <form
      className="qp-stack qp-editor"
      onSubmit={(e) => {
        e.preventDefault()
        if (!canSave) return
        const saved = { ...draft, name: draft.name.trim() }
        setRules(
          s.rules.some((r) => r.id === saved.id)
            ? s.rules.map((r) => (r.id === saved.id ? saved : r))
            : [...s.rules, saved],
        )
        setDraft(undefined)
      }}
    >
      <div className="qp-fields">
        <label>
          {t('Название правила', 'Rule name')}
          <input
            required
            maxLength={200}
            value={draft.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <label>
          {t('Столбец', 'Column')}
          <select
            aria-label={t('Столбец', 'Column')}
            value={column}
            onChange={(e) => update({ column: Number(e.target.value) })}
          >
            {data.columns.map((name, i) => (
              <option value={i} key={i}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Условие', 'Constraint')}
          <select
            aria-label={t('Условие', 'Constraint')}
            value={kind}
            onChange={(e) => {
              const next = e.target.value as Rule['kind']
              update({
                kind: next,
                low: undefined,
                high: undefined,
                values: [],
                exclusive: false,
                expected: next === 'type' ? 'integer' : next === 'format' ? 'YYYY-MM-DD' : '',
                missing: next === 'required' ? 'fail' : 'ignore',
              })
            }}
          >
            {Object.entries(options).map(([v, name]) => (
              <option key={v} value={v}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Важность', 'Severity')}
          <select
            aria-label={t('Важность', 'Severity')}
            value={draft.severity}
            onChange={(e) => update({ severity: e.target.value as Rule['severity'] })}
          >
            {['error', 'warning', 'observation'].map((key) => (
              <option key={key} value={key}>
                {label(key, t)}
              </option>
            ))}
          </select>
        </label>
        {kind !== 'required' && (
          <label>
            {t('При пропуске', 'If missing')}
            <select
              value={draft.missing}
              onChange={(e) => update({ missing: e.target.value as Rule['missing'] })}
            >
              <option value="ignore">{t('Пропустить запись', 'Skip record')}</option>
              <option value="fail">{t('Считать нарушением', 'Flag violation')}</option>
            </select>
          </label>
        )}
        {numeric &&
          (['low', 'high'] as const).map((field) =>
            kind === (field === 'low' ? 'max' : 'min') ? null : (
              <label key={field}>
                {field === 'low'
                  ? t('Нижняя граница', 'Lower bound')
                  : t('Верхняя граница', 'Upper bound')}
                <input
                  type="number"
                  step={length ? 1 : 'any'}
                  min={length ? 0 : undefined}
                  required={!length || draft[field === 'low' ? 'high' : 'low'] == null}
                  value={draft[field] ?? ''}
                  onChange={(e) =>
                    update({ [field]: e.target.value === '' ? undefined : e.target.valueAsNumber })
                  }
                />
              </label>
            ),
          )}
        {kind === 'allowed' && (
          <Lines
            name={t('Категории · по одной на строку', 'One category per line')}
            values={draft.values ?? []}
            change={(values) => update({ values })}
          />
        )}
        {(kind === 'type' || kind === 'format') && (
          <label>
            {t('Ожидаемое значение', 'Expected value')}
            <select value={draft.expected} onChange={(e) => update({ expected: e.target.value })}>
              {(kind === 'type' ? availableTypes : optionsFmt).map((key) => (
                <option value={key} key={key}>
                  {formatName(key, t)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {numeric && !length && (
        <Check value={!!draft.exclusive} toggle={(exclusive) => update({ exclusive })}>
          {t('Исключить границы из допустимых значений', 'Exclude bounds from allowed values')}
        </Check>
      )}
      {invalid && (
        <p role="alert">{t('Проверь границы диапазона.', 'Check the bounds of the range.')}</p>
      )}
      <label>
        {t('Описание правила', 'Rule description')}
        <textarea
          maxLength={2000}
          rows={2}
          value={draft.description}
          onChange={(e) => update({ description: e.target.value })}
        />
      </label>
      <Check value={draft.enabled} toggle={(enabled) => update({ enabled })}>
        {t('Включить в проверку', 'Enable rule')}
      </Check>
      <div className="actions">
        <button type="submit" className="primary" disabled={!canSave}>
          {t('Сохранить в плане', 'Save to plan')}
        </button>
        <button type="button" onClick={() => setDraft(undefined)}>
          {t('Отмена', 'Cancel')}
        </button>
      </div>
    </form>
  )
}
