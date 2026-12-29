import type { Run } from '../../quality/types.ts'
import { type Missing, type Scope, scopeTitle } from '../actions.ts'
import { blank } from './fields.ts'
import { useCopy } from './useCopy.ts'

export function MissingEditor({
  action,
  run,
  col,
  change,
  disabled,
  inPlan = false,
}: {
  action: Missing
  run: Run | null
  col: string
  change: (next: Missing) => void
  disabled: boolean
  inPlan?: boolean
}) {
  const { t, n, title } = useCopy()
  const { columnId, scope, kind } = action
  const index = Number(columnId.slice(1))
  const profile = run?.profiles[index]
  const policy = run?.settings.overrides[index] ?? run?.settings.global
  const details = []
  if (scope === 'audit' && profile && policy) {
    if (policy.include.includes('empty')) details.push(t('Пустые', 'Empty') + ' · ' + n(profile.empty))
    if (policy.include.includes('space'))
      details.push(t('Из пробелов', 'Whitespace') + ' · ' + n(profile.space))
    if (policy.include.includes('token'))
      details.push(t('Маркеры', 'Markers') + ' · ' + n(profile.token))
    if (policy.include.includes('service'))
      details.push(t('Служебные коды', 'Service codes') + ' · ' + n(profile.service))
  }
  const count =
    profile &&
    (scope === 'audit' ? profile.missing : profile.empty + (scope === 'blank' ? profile.space : 0))
  return (
    <div className="prep-missing">
      {inPlan && (
        <label>
          {t('Как обработать пропуски', 'How to handle missing values')}
          <select
            value={kind}
            disabled={disabled}
            onChange={(e) =>
              change(
                e.target.value === 'normalize_missing'
                  ? { kind: 'normalize_missing', columnId, scope: scope === 'empty' ? 'blank' : scope }
                  : { kind: 'fill_missing', columnId, scope, value: '' },
              )
            }
          >
            <option value="normalize_missing">{title('normalize_missing')}</option>
            <option value="fill_missing">{title('fill_missing')}</option>
          </select>
        </label>
      )}
      <label>
        {t('Что считать пропуском', 'What counts as missing')}
        <select
          value={scope}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.value as Scope
            if (action.kind === 'fill_missing') change({ ...action, scope: next })
            else if (next !== 'empty') change({ ...action, scope: next })
          }}
        >
          {run && <option value="audit">{scopeTitle('audit', t)}</option>}
          {kind === 'fill_missing' && <option value="empty">{scopeTitle('empty', t)}</option>}
          <option value="blank">{scopeTitle('blank', t)}</option>
        </select>
      </label>
      {count != null && (
        <p className="caption">
          {t('Выбрано ячеек', 'Selected cells')} · {n(count)}
          {details.length > 0 && (
            <>
              <br />
              {details.join(' / ')}
            </>
          )}
        </p>
      )}
      {scope === 'audit' &&
        policy &&
        (policy.include.includes('token') || policy.include.includes('service')) && (
          <details className="caption">
            <summary>{t('Какие обозначения заменятся', 'Which markers will be replaced')}</summary>
            {policy.include.includes('token') && (
              <p>
                {t('Маркеры', 'Markers')} · {policy.tokens.join(', ') || '—'}
              </p>
            )}
            {policy.include.includes('service') && (
              <p>
                {t('Служебные коды', 'Service codes')} · {policy.services.join(', ') || '—'}
              </p>
            )}
            <p>
              {policy.caseSensitive
                ? t('Регистр важен.', 'Case-sensitive.')
                : t('Регистр не важен.', 'Case-insensitive.')}
            </p>
          </details>
        )}
      {action.kind === 'fill_missing' && (
        <label>
          {t('Чем заполнить', 'Fill with')}
          <input
            required
            maxLength={120}
            value={action.value}
            disabled={disabled}
            aria-label={t('Чем заполнить', 'Fill with') + ' · ' + col}
            placeholder={t('Введи значение', 'Enter a value')}
            aria-invalid={inPlan && blank(action.value)}
            onChange={(e) => change({ ...action, value: e.target.value })}
          />
        </label>
      )}
      <p className="caption">
        {kind === 'fill_missing'
          ? t(
              'Подстановка может изменить среднее и другие показатели. Проверь результат перед сохранением.',
              'Filling cells can change averages and other metrics. Review the result before saving.',
            )
          : t(
              'Уже пустые ячейки останутся пустыми. Все записи сохранятся.',
              'Existing empty cells stay empty. All records are preserved.',
            )}
      </p>
    </div>
  )
}
