import { useDail } from '../../ui.tsx'
import { Check, toggle, type Config } from './controls.tsx'
import { normalizationLabels } from '../ruleLabels.ts'
import type { SettingsData } from '../types.ts'

export function Comparisons({ data, settings: s, change }: Config) {
  const { t } = useDail()
  const forms = normalizationLabels(t)
  function update(changeSet: Partial<SettingsData>) {
    const next = { ...s, ...changeSet }
    for (const [key, yes] of [
      ['normalized', changeSet.normalize?.length],
      ['key', changeSet.keys?.length],
      ['conflict', changeSet.constant?.length],
    ] as const) {
      if (yes === undefined) continue
      if (!!yes !== next.steps.includes(key)) next.steps = toggle(next.steps, key)
    }
    change(next)
  }
  return (
    <div className="qp-stack">
      <p>
        {t(
          'Полные совпадения сравниваются по всем исходным значениям. Следующие проверки можно добавить в план.',
          'Exact matches use every original field. Add the following checks to the plan as needed.',
        )}
      </p>
      <Check
        value={s.steps.includes('normalized')}
        disabled={!s.normalize.length}
        toggle={() => change({ ...s, steps: toggle(s.steps, 'normalized') })}
      >
        <strong>
          {t('Сравнить все поля после нормализации', 'Compare all fields after normalization')}
        </strong>
      </Check>
      <p className="caption">
        {t(
          'Выбери различия, которые нужно игнорировать. Изменение набора включает проверку.',
          'Choose which differences to ignore. Editing these options enables this check.',
        )}
      </p>
      <div className="qp-checks">
        {(Object.keys(forms) as (keyof typeof forms)[]).map((k) => (
          <Check
            key={k}
            value={s.normalize.includes(k)}
            toggle={() => update({ normalize: toggle(s.normalize, k) })}
          >
            {forms[k]}
          </Check>
        ))}
      </div>
      <div className="qp-fields">
        {(['keys', 'constant'] as const).map((k) => (
          <fieldset key={k}>
            <legend>
              {k === 'keys'
                ? t('1. Ключ для проверки уникальности', '1. Key for uniqueness')
                : t('2. Что должно совпадать', '2. Fields that must agree')}
            </legend>
            <div className="qp-choices">
              {data.columns.map((name, i) => (
                <Check
                  key={i}
                  value={s[k].includes(i)}
                  disabled={k === 'constant' && (!s.keys.length || s.keys.includes(i))}
                  toggle={() => {
                    const cols = toggle(s[k], i)
                    update(
                      k === 'keys'
                        ? {
                            keys: cols,
                            constant: cols.length
                              ? s.constant.filter((index) => !cols.includes(index))
                              : [],
                          }
                        : { constant: cols },
                    )
                  }}
                >
                  {name}
                </Check>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <p className="caption">
        {t(
          'Первый список задаёт ключ из одного или нескольких полей. Например, для проверки даты рождения у одного клиента выбери номер клиента слева и дату рождения справа. Записи с неполным ключом учитываются отдельно.',
          'Choose one or more key fields on the left. To check for inconsistent dates of birth, choose customer ID on the left and date of birth on the right. Incomplete keys are counted separately.',
        )}
      </p>
    </div>
  )
}
