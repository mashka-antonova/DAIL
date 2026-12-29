import { useDail } from '../../ui.tsx'
import { dimensions, when } from '../api.ts'
import { Back, Grid, Notice, ProjectForm } from '../shared.tsx'
import { CsvFormat } from './CsvFormat.tsx'
import { useBatchImport, missing, type Props } from './useBatchImport.ts'

type Batch = ReturnType<typeof useBatchImport>

function Files({ batch }: { batch: Batch }) {
  const {
    t,
    state: { lang },
  } = useDail()
  const {
    items,
    selected,
    select,
    changing,
    next,
    duplicateFiles,
    selectionTitle,
    confirmation,
    locked,
    current,
    change,
    recheck,
    remove,
  } = batch
  return (
    <>
      {' '}
      <section className="paper import-file">
        <p>
          {t(
            'Выбери файл, чтобы проверить первые строки и формат. Каждый CSV станет отдельной таблицей одного проекта.',
            'Select a file to review its first rows and format. Each CSV becomes a separate table in the same project.',
          )}
        </p>
        <div className="batch-files">
          {items.map((item, i) => (
            <button
              type="button"
              key={item.slot}
              aria-pressed={i === selected}
              disabled={changing}
              onClick={() => select(i)}
            >
              <b>{item.name}</b>
              <span>
                {item.saved
                  ? t('Сохранено', 'Saved')
                  : missing(item)
                    ? t('Выбери файл заново', 'Select file again')
                    : item.error
                      ? t('Ошибка чтения', 'Read error')
                      : item.preview?.singleColumn && !item.oneColumn
                        ? t('Проверь один столбец', 'Check single column')
                        : item.preview
                          ? dimensions(item.preview, lang)
                          : item === next
                            ? t('Читаю…', 'Reading…')
                            : t('В очереди', 'Queued')}
              </span>
            </button>
          ))}
        </div>
        {duplicateFiles && (
          <p className="notice">
            {t(
              'Есть файлы с одинаковым содержимым. Чтобы не считать данные дважды, убери лишние файлы из списка.',
              'Some files are identical. Remove duplicates to avoid counting the same data twice.',
            )}
          </p>
        )}
        <div className="grid-heading">
          <h3 ref={selectionTitle} tabIndex={-1}>
            {current.name}
          </h3>
          {!current.saved && items.length > 1 && (
            <button
              type="button"
              className="link"
              disabled={locked || current === next}
              onClick={remove}
            >
              {t('Убрать из списка', 'Remove from list')}
            </button>
          )}
        </div>
        {missing(current) ? (
          <label>
            {t(
              'Файл ещё не был принят. Выбери его заново.',
              'Upload was interrupted. Select the file again.',
            )}
            <input
              type="file"
              key={current.slot}
              accept=".csv,text/csv"
              disabled={locked}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file)
                  change(
                    current,
                    file.name === current.name
                      ? { file, error: undefined }
                      : { error: { code: 'wrong_file' } },
                  )
                e.target.value = ''
              }}
            />
          </label>
        ) : (
          !current.saved && (
            <CsvFormat
              settings={current.format}
              preview={current.preview}
              disabled={locked || current === next}
              onChange={recheck}
            />
          )
        )}
        {current.error?.code === 'wrong_file' ? (
          <p className="notice" role="alert">
            {t('Нужен файл с именем', 'Select a file named')} «{current.name}».
          </p>
        ) : (
          current.error && <Notice error={current.error} retry={() => recheck(current.format)} />
        )}
      </section>
      {current.preview && (
        <section className="paper preview">
          <Grid
            key={current.preview.id}
            columns={current.preview.columns}
            rows={current.preview.sample}
            label={t('Первые записи', 'First records') + ' · ' + current.preview.sample.length}
          />
          {current.preview.singleColumn && (
            <label className="check notice">
              <input
                type="checkbox"
                ref={confirmation}
                checked={!!current.oneColumn}
                disabled={locked || !!current.saved}
                onChange={(e) => change(current, { oneColumn: e.target.checked })}
              />
              {t(
                'Подтверждаю, что в этом файле один столбец.',
                'This file should have just one column.',
              )}
            </label>
          )}
        </section>
      )}
    </>
  )
}

function Destination({ batch, draft }: { batch: Batch; draft: Props['draft'] }) {
  const {
    library,
    t,
    state: { lang },
  } = useDail()
  const { scope } = draft
  const {
    items,
    target,
    targetName,
    fields,
    remember,
    draftError,
    locked,
    saved,
    issue,
    showIssue,
    failure,
    saving,
    ready,
    pause,
    leave,
  } = batch
  return (
    <section className="paper save-area">
      {!scope && !saved && (
        <label>
          {t('Куда сохранить', 'Save to')}
          <select value={target} onChange={(e) => remember(fields, e.target.value)} disabled={locked}>
            <option value="">{t('Новый проект', 'New project')}</option>
            {library.items.value?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {target ? (
        <strong>
          {t('Проект', 'Project')} · {targetName || fields.name}
        </strong>
      ) : (
        <ProjectForm value={fields} onChange={(value) => remember(value, target)} disabled={locked} />
      )}
      {draftError && <Notice error={draftError} retry={() => remember(fields, target)} />}
      {!scope && !saved && library.items.error && (
        <Notice error={library.items.error} retry={library.items.refresh} />
      )}
      <p className="caption" role="status">
        {t('Черновик доступен в «Проектах» до', 'Draft available in Projects until')}{' '}
        {when(draft.expiresAt, lang)}. {t('Сохранено', 'Saved')} · {saved} / {items.length}
      </p>
      {issue && (
        <div className="notice" role="status">
          <div>
            <b>{issue.name}</b> ·{' '}
            {missing(issue)
              ? t('Выбери файл заново или убери его из списка.', 'Select the file again or remove it.')
              : issue.error
                ? t('Проверь формат или убери файл из списка.', 'Check the format or remove this file.')
                : t(
                    'Подтверди один столбец или выбери другой разделитель.',
                    'Confirm a single column or change the delimiter.',
                  )}{' '}
            <button type="button" className="link" onClick={showIssue}>
              {t('Перейти к файлу', 'Go to file')}
            </button>
          </div>
        </div>
      )}
      {failure && (
        <>
          <p>
            {t('Сохранение прервано на файле', 'Saving stopped at')} <b>{failure.file}</b>.{' '}
            {saved > 0 &&
              t(
                'Уже добавленные таблицы останутся в проекте. Можно повторить сохранение оставшихся файлов.',
                'Saved tables stay in the project. You can retry the remaining files.',
              )}
          </p>
          <Notice error={failure.issue} />
        </>
      )}
      <div className="actions">
        {(saving || saved < items.length) && (
          <button
            type="submit"
            className="primary"
            disabled={locked || !ready || !!draftError || (!target && !fields.name.trim())}
          >
            {saving
              ? t('Сохраняю…', 'Saving…')
              : t('Сохранить таблицы', 'Save tables') + ' · ' + (items.length - saved)}
          </button>
        )}
        <button
          type="button"
          className="outline"
          disabled={locked}
          onClick={() => void pause('projects')}
        >
          {t('Продолжить позже', 'Resume later')}
        </button>
        <button type="button" disabled={locked} onClick={leave}>
          {saved ? t('Отменить оставшиеся', 'Cancel remaining') : t('Отмена', 'Cancel')}
        </button>
      </div>
    </section>
  )
}

export function BatchImport(props: Props) {
  const { t } = useDail()
  const batch = useBatchImport(props)
  const { items, saved, target, locked, pause, save } = batch
  return (
    <>
      <Back onClick={() => void pause(saved ? 'project/' + target : 'projects')} disabled={locked}>
        {saved ? t('Обзор проекта', 'Project overview') : t('К проектам', 'Back to projects')}
      </Back>
      <div className="project-head">
        <div>
          <span className="minor">
            {t('Файлов проверено', 'Files checked')} ·{' '}
            {items.filter((i) => i.preview || i.error || i.saved).length} / {items.length}
          </span>
          <h1>{t('Добавить таблицы', 'Add tables')}</h1>
        </div>
      </div>
      <form className="import-form" onSubmit={save}>
        <Files batch={batch} />
        <Destination batch={batch} draft={props.draft} />
      </form>
    </>
  )
}
