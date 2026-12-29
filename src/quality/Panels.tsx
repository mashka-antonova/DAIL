import { useState } from 'react'
import { useDail } from '../ui.tsx'
import type { PanelProps, Ready, Tab } from './types.ts'
import { Options } from './Settings.tsx'
import { Source } from './panels/shared.tsx'
import { Overview } from './panels/Overview.tsx'
import { Columns } from './panels/Columns.tsx'
import { Missing } from './panels/Missing.tsx'
import { Duplicates } from './panels/Duplicates.tsx'
import { Formats } from './panels/Formats.tsx'
import { Anomalies } from './panels/Anomalies.tsx'
import { Rules } from './panels/Rules.tsx'

export function Panels(props: PanelProps) {
  const { t } = useDail()
  const { run, tab, go } = props
  const [columnType, filter] = useState('')
  const related = tab !== 'overview' && tab !== 'columns'
  function view(ready: Ready, section: Tab) {
    switch (section) {
      case 'overview':
        return (
          <Overview
            props={ready}
            filterType={(type) => {
              filter(type)
              go('columns')
            }}
          />
        )
      case 'columns':
        return <Columns props={ready} initialType={columnType} />
      case 'missing':
        return <Missing {...ready} />
      case 'duplicates':
        return <Duplicates {...ready} />
      case 'formats':
        return <Formats {...ready} />
      case 'anomalies':
        return <Anomalies {...ready} />
      case 'rules':
        return <Rules {...ready} />
    }
  }
  return (
    <div className="qp qp-stack">
      {related && <Options key={tab} props={props} topic={tab} expanded={!run || tab === 'rules'} />}
      {run?.state === 'done' ? (
        <div className="qp-stack" key={run.id}>
          {view({ ...props, run }, tab)}
        </div>
      ) : (
        !props.busy && (
          <div className="qp-block">
            <h3>{t('Проверка всей таблицы', 'Full table audit')}</h3>
            <p>
              {t(
                'Нажми «Запустить аудит», чтобы проверить пропуски, дубликаты, названия и форматы. В «Плане проверки» можно изменить правила.',
                'Run the audit to check missing values, duplicates, headers and formats. Customize the rules in Audit plan.',
              )}
            </p>
            <p className="caption">
              {t(
                'Исходные значения останутся без изменений. Все расчёты выполняются на этом компьютере.',
                'Source values stay unchanged. All calculations run on this computer.',
              )}
            </p>
            <Source data={props.data} />
          </div>
        )
      )}
    </div>
  )
}
