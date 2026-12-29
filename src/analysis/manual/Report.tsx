import { GrainReport } from '../../assistant/DictionaryPage.tsx'
import { navigate } from '../../projects/library.ts'
import { Icon, useDail } from '../../ui.tsx'
import { type Entry } from '../types.ts'
import type { Dataset } from '../../projects/api.ts'
import { Answer } from './Answer.tsx'
import { answerDetails } from './answerDetails.ts'
import { describe } from './fields.ts'
import { Findings } from '../Findings.tsx'
import { RankedGroups } from './Ranking.tsx'
import { download } from './download.ts'

type Props = { data: Dataset; entry: Entry; path: string }

export function Report({ data, entry, path }: Props) {
  const {
    t,
    library,
    state: { lang },
  } = useDail()
  const { grain, report, ranking, checksOnly, insight, deepening } = entry.result
  const step = (index: number) =>
    deepening && index >= deepening.fromStep ? (
      <span className="qa-additional">{t('Дополнительный расчёт', 'Additional calculation')}</span>
    ) : null
  const extra = report?.more.map((part) => ({ ...entry, ...part })) ?? []
  const target = (i: number) => 'qa-' + entry.id + '-' + i
  function go(i: number) {
    const node = document.getElementById(target(i))
    node?.focus({ preventScroll: true })
    node?.scrollIntoView({ block: 'start' })
  }
  return (
    <div className="qa-report">
      <Findings data={data} result={entry.result} />
      {ranking && <RankedGroups data={data} ranking={ranking} />}
      {grain && <GrainReport data={data} grain={grain} interpreted={!!insight?.answer} />}
      {!grain && !checksOnly && !ranking && (
        <>
          {step(0)}
          <Answer data={data} entry={entry} path={path}>
            {!!extra.length && (
              <div className="qa-highlights">
                {extra.map((item, i) => {
                  const { total, summary } = answerDetails(data, item, lang, t)
                  return (
                    <button key={i} type="button" onClick={() => go(i)} aria-controls={target(i)}>
                      <span>
                        {describe(data, item.spec, t)}
                        {item.spec.group && summary && <small>{summary}</small>}
                      </span>
                      <b>{total}</b>
                      <Icon>↓</Icon>
                    </button>
                  )
                })}
              </div>
            )}
            {report && !insight?.answer && (
              <div className="qa-explanation">
                <p>{report.explanation}</p>
                {report.limitation && <p className="caption">{report.limitation}</p>}
              </div>
            )}
          </Answer>
          {extra.map((part, i) => (
            <section
              className="qa-extra"
              id={target(i)}
              key={target(i)}
              tabIndex={-1}
              aria-label={describe(data, part.spec, t)}
            >
              {step(i + 1)}
              <Answer data={data} entry={part} path={path} step={i + 1} />
            </section>
          ))}
        </>
      )}
      <div className="qa-actions">
        <button
          type="button"
          className="outline qa-download"
          title="HTML"
          onClick={() => download(data, entry, lang)}
        >
          {t('Скачать отчёт', 'Download report')} <Icon>↓</Icon>
        </button>
        {grain && (
          <button
            type="button"
            className="link"
            onClick={() => navigate('project/' + library.id + '/' + data.id + '/dictionary')}
          >
            {t('Открыть словарь данных', 'Open data dictionary')} <Icon>→</Icon>
          </button>
        )}
      </div>
    </div>
  )
}
