import { useState } from 'react'
import { useColumnFocus } from './useColumnFocus.ts'
import { formatName } from '../ruleLabels.ts'
import type { Ready, Profile } from '../types.ts'
import { Matrix, useNumbers } from '../Charts.tsx'
import { Link, FindingLinks, showValue } from './shared.tsx'
import { label } from '../words.ts'

export function Formats(props: Ready) {
  const { run, data, rows } = props
  const { n, t, fraction, pct } = useNumbers()
  const { profiles, settings } = run
  const { style } = settings
  const pick =
    profiles.find((p) => p.ambiguous.length || p.headerIssues.length || p.formats.length > 1)?.index ??
    0
  const [index, select] = useState(pick)
  const { open, detail } = useColumnFocus(index, select)
  const p = profiles[index]!
  const title = t('Типы и форматы', 'Types and formats')
  const related = run.findings.filter(
    (f) =>
      f.columns.includes(index) &&
      [
        'ambiguous',
        'leading',
        'mixedFormat',
        'mixed',
        'invalid',
        'invisible',
        'case',
        'spaces',
        'header',
        'identifier',
        'precision',
        'units',
        'timezone',
      ].includes(f.code),
  )
  const header = (it: Profile) => it.headerIssues.map((code) => label(code, t)).join(' · ')
  const region = (settings.overrides[index] ?? settings.global).region
  return (
    <>
      <div className="qp-block">
        <h3>
          {t('Названия столбцов', 'Column names')} · {style}
        </h3>
        <p className="caption">
          {t(
            'Исходные заголовки сохранены. Если предложения совпадают, выбери разные названия в «Подготовке».',
            'Original headers are preserved. If suggestions match, choose different names in Preparation.',
          )}
        </p>
        <Matrix
          caption={t('Заголовки', 'Headers')}
          labels={[
            t('Исходное название', 'Original'),
            t('Предложение', 'Suggested'),
            t('Что проверить', 'Check'),
          ]}
          rows={profiles.map((it) => [
            <Link open={() => open(it.index)}>
              <code>{showValue(data.columns[it.index]!)}</code>
            </Link>,
            <code>{it.suggested}</code>,
            <div className="qp-wrap">{header(it) || '—'}</div>,
          ])}
        />
      </div>
      <div className="qp-block">
        <h3>{title}</h3>
        <Matrix
          caption={title}
          numeric={[3, 4]}
          labels={[
            t('Столбец', 'Column'),
            t('Тип', 'Type'),
            t('Роль', 'Role'),
            t('Совпало с форматом', 'Matched'),
            t('Форматов', 'Formats'),
          ]}
          rows={profiles.map((it) => [
            <button
              type="button"
              className="qp-link"
              aria-pressed={it.index === index}
              onClick={() => open(it.index)}
            >
              {data.columns[it.index]}
            </button>,
            label(it.type, t),
            label(it.role, t),
            fraction(it.matched, it.filled),
            n(it.formats.length),
          ])}
        />
        <div className="qp-stack qp-focus" tabIndex={-1} ref={detail}>
          <div className="qp-row">
            <h3>{data.columns[index]}</h3>
            <span>
              {t('Регион', 'Region')} · {region === 'auto' ? t('Авто', 'Auto') : region.toUpperCase()}
            </span>
          </div>
          {!!p.formats.length ? (
            <Matrix
              caption={title}
              numeric="afterLabel"
              labels={[
                t('Формат', 'Format'),
                t('Записей', 'Records'),
                t('Доля среди заполненных', 'Share of filled') + ' · ' + n(p.filled),
              ]}
              rows={p.formats.map((item) => [
                <Link
                  open={() =>
                    rows(
                      { column: index, format: item.name },
                      data.columns[index] + ' · ' + formatName(item.name, t),
                    )
                  }
                >
                  {formatName(item.name, t)}
                </Link>,
                n(item.count),
                pct(item.count, p.filled),
              ])}
            />
          ) : (
            <p className="caption">{t('Нет заполненных значений.', 'No filled values.')}</p>
          )}
          {!!p.ambiguous.length && (
            <>
              <h3>{t('Примеры разных трактовок', 'Examples of ambiguous values')}</h3>
              <Matrix
                caption={t('Варианты', 'Interpretations')}
                labels={[t('Значение', 'Value'), t('Возможные трактовки', 'Possible interpretations')]}
                rows={p.ambiguous.map((item) => [
                  <Link
                    open={() =>
                      rows(
                        { column: index, value: item.value },
                        data.columns[index] + ' · ' + item.value,
                      )
                    }
                  >
                    {showValue(item.value)}
                  </Link>,
                  item.choices.join(t(' или ', ' or ')),
                ])}
              />
              <p className="caption">
                {t(
                  'Чтобы выбрать трактовку для следующего запуска, задай регион этого столбца в настройках выше.',
                  'Set this column’s region above to resolve ambiguous values for the next run.',
                )}
              </p>
            </>
          )}
          {!!related.length && <FindingLinks props={props} items={related} />}
        </div>
      </div>
    </>
  )
}
