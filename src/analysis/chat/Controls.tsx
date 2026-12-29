import { useDail } from '../../ui.tsx'
import type { Action, Message } from '../analyst.ts'

export function Controls({
  message,
  busy,
  act,
}: {
  message: Message
  busy: boolean
  act: (action: Action) => void
}) {
  const { t } = useDail()
  const phase = {
    planning: t('Выбираю показатели и способ расчёта…', 'Choosing metrics and an approach…'),
    calculating: t('Выполняю расчёты на компьютере…', 'Calculating on this computer…'),
    reviewing: t(
      'Проверяю результаты и ищу, что стоит уточнить…',
      'Checking results and looking for gaps…',
    ),
    interpreting: t('Готовлю выводы по результатам…', 'Preparing conclusions…'),
  }
  if (message.state === 'running')
    return (
      <div className="qa-actions va-progress">
        <span className="va-pulse" aria-hidden="true" />
        <strong role="status">{phase[message.phase]}</strong>
        <span className="qa-fill" />
        <button className="outline" type="button" disabled={busy} onClick={() => act('stop')}>
          {t('Остановить', 'Stop')}
        </button>
      </div>
    )
  if (message.stale && (message.state === 'join' || message.state === 'extend'))
    return (
      <button className="outline" type="button" disabled={busy} onClick={() => act('stop')}>
        {t('Остановить анализ прежних версий', 'Stop analysis of older versions')}
      </button>
    )
  if (message.state === 'join')
    return (
      <div className="qa-actions va-join">
        <button
          className="primary"
          type="button"
          disabled={busy || !message.links.length}
          onClick={() => act('join')}
        >
          {t('Подтвердить связь', 'Confirm relationship')}
        </button>
        <button className="outline" type="button" disabled={busy} onClick={() => act('finish')}>
          {t('Завершить без объединения', 'Finish without joining')}
        </button>
      </div>
    )
  if (message.state === 'extend')
    return (
      <div className="va-extend">
        <p>
          {t(
            'Лимит на этот вопрос достигнут. Можно отправить результаты в Codex ещё один раз или закончить с уже полученными данными.',
            'This question has reached its limit. Send the results to Codex once more or finish with the available data.',
          )}
        </p>
        <div className="qa-actions">
          <button className="primary" type="button" disabled={busy} onClick={() => act('extend')}>
            {t('Разрешить ещё один запрос', 'Allow one more request')}
          </button>
          <button className="outline" type="button" disabled={busy} onClick={() => act('finish')}>
            {t('Завершить без запроса', 'Finish without another request')}
          </button>
        </div>
      </div>
    )
  return null
}
