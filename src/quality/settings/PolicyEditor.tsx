import { useDail } from '../../ui.tsx'
import { useState } from 'react'
import { Check, toggle, Lines, type Config } from './controls.tsx'
import type { Policy, SettingsData } from '../types.ts'
import { label } from '../words.ts'

export function PolicyEditor({ missing, data, settings: s, change }: Config & { missing: boolean }) {
  const { t } = useDail()
  const [target, setTarget] = useState('')
  const specific = target !== ''
  const override = s.overrides[target]
  const policy = override ?? s.global
  const set = (part: Partial<Policy>) => {
    const full = { ...policy, ...part }
    if (specific) change({ ...s, overrides: { ...s.overrides, [target]: full } })
    else change({ ...s, global: full })
  }
  const reset = () => {
    const overrides = { ...s.overrides }
    delete overrides[target]
    change({ ...s, overrides })
  }
  return (
    <div className="qp-stack">
      <div className="qp-toolbar">
        <label>
          {t('Область действия', 'Scope')}
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">{t('Вся таблица', 'Whole table')}</option>
            {data.columns.map((name, i) => (
              <option key={i} value={i}>
                {name}
                {s.overrides[i] ? ' · ' + t('свои настройки', 'custom') : ''}
              </option>
            ))}
          </select>
        </label>
        {override && (
          <button type="button" className="link" onClick={reset}>
            {t('Вернуть настройки таблицы', 'Use table defaults')}
          </button>
        )}
      </div>
      {specific ? (
        <p className="caption">
          {t(
            'Отдельные настройки столбца сохраняют свой словарь, формат и роль. Возврат к настройкам таблицы сбросит все три.',
            'Custom columns keep their own dictionary, region and role. Returning to table defaults resets all three.',
          )}
        </p>
      ) : (
        !!Object.keys(s.overrides).length && (
          <p className="caption">
            {t(
              'Отдельные настройки имеют приоритет для столбцов',
              'Columns with overrides take precedence',
            )}{' '}
            ·{' '}
            {Object.keys(s.overrides)
              .map((k) => data.columns[Number(k)])
              .join(', ')}
          </p>
        )
      )}
      {missing ? (
        <div className="qp-stack" key={target}>
          <strong>{t('Что учитывать как пропуск', 'Count as missing')}</strong>
          <div className="qp-checks">
            {(['empty', 'space', 'token', 'service'] as const).map((kind, i) => (
              <Check
                key={kind}
                value={policy.include.includes(kind)}
                toggle={() => set({ include: toggle(policy.include, kind) })}
              >
                {
                  [
                    t('Пустые ячейки', 'Empty cells'),
                    t('Только пробелы', 'Whitespace only'),
                    t('Словарь обозначений', 'Missing markers'),
                    t('Служебные значения', 'Special values'),
                  ][i]
                }
              </Check>
            ))}
          </div>
          <div className="qp-fields">
            <Lines
              name={t('Словарь обозначений', 'Missing markers')}
              values={policy.tokens}
              change={(tokens) => set({ tokens })}
            />
            <Lines
              name={t('Возможные служебные значения', 'Potential special values')}
              values={policy.services}
              change={(services) => set({ services })}
            />
          </div>
          <Check value={policy.caseSensitive} toggle={(caseSensitive) => set({ caseSensitive })}>
            {t('Учитывать регистр букв', 'Match case')}
          </Check>
          <p className="caption">
            {t(
              'По одному значению на строку. Удали строку, чтобы исключить обозначение. DAIL подсчитает все категории отдельно. Галочки определяют, какие из них войдут в долю пропусков.',
              'Enter one value per line. Delete a line to exclude a marker. Each category is counted separately. Selected categories contribute to the missing rate.',
            )}
          </p>
        </div>
      ) : (
        <>
          <div className="qp-fields">
            <label>
              {t('Региональный формат данных', 'Data region')}
              <select
                value={policy.region}
                onChange={(e) => set({ region: e.target.value as Policy['region'] })}
              >
                <option value="auto">
                  {t('Авто · показать неоднозначные', 'Auto · flag ambiguous values')}
                </option>
                <option value="ru">
                  {t('Россия · 1 234,56 · ДД/ММ/ГГГГ', 'Russia · 1 234,56 · DD/MM/YYYY')}
                </option>
                <option value="eu">
                  {t('Европа · 1.234,56 · ДД/ММ/ГГГГ', 'Europe · 1.234,56 · DD/MM/YYYY')}
                </option>
                <option value="us">
                  {t('США · 1,234.56 · ММ/ДД/ГГГГ', 'USA · 1,234.56 · MM/DD/YYYY')}
                </option>
              </select>
            </label>
            {specific && (
              <label>
                {t('Смысловая роль', 'Semantic role')}
                <select
                  value={policy.role}
                  onChange={(e) => set({ role: e.target.value as Policy['role'] })}
                >
                  <option value="auto">{t('Определить автоматически', 'Infer automatically')}</option>
                  {['id', 'number', 'category', 'text', 'date'].map((id) => (
                    <option key={id} value={id}>
                      {label(id, t)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t('Стиль заголовков всей таблицы', 'Naming style for all columns')}
              <select
                value={s.style}
                onChange={(e) => change({ ...s, style: e.target.value as SettingsData['style'] })}
              >
                {['snake_case', 'camelCase', 'PascalCase'].map((style) => (
                  <option key={style}>{style}</option>
                ))}
              </select>
            </label>
          </div>
          <p className="caption">
            {t(
              'Регион определяет, как читать спорные даты и числа. Например, в России 01/02 — 1 февраля, а в США — 2 января. Язык интерфейса и исходные значения сохранятся.',
              'The region resolves ambiguous dates and numbers. For example, 01/02 means 1 February in Russia and 2 January in the US. Display language and original values stay unchanged.',
            )}
          </p>
        </>
      )}
    </div>
  )
}
