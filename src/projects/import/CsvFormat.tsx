import { useDail } from '../../ui.tsx'
import { separator, type Settings, type Preview } from '../api.ts'

export function CsvFormat({
  settings,
  preview,
  disabled,
  onChange,
}: {
  settings: Settings
  preview?: Preview
  disabled: boolean
  onChange: (value: Settings) => void
}) {
  const { t } = useDail()
  return (
    <div className="format-options">
      <label>
        {t('Кодировка', 'Encoding')}
        <select
          value={settings.encoding}
          disabled={disabled}
          onChange={(e) => onChange({ ...settings, encoding: e.target.value as Settings['encoding'] })}
        >
          <option value="utf-8">UTF-8</option>
          <option value="windows-1251">Windows-1251</option>
        </select>
      </label>
      <label>
        {t('Разделитель', 'Delimiter')}
        <select
          value={settings.delimiter}
          disabled={disabled}
          onChange={(e) => onChange({ ...settings, delimiter: e.target.value })}
        >
          <option value="auto">
            {preview && settings.delimiter === 'auto'
              ? t('Авто · ', 'Auto · ') + separator(preview.delimiter, t)
              : t('Автоматически', 'Automatic')}
          </option>
          {[',', ';', '\t'].map((symbol) => (
            <option key={symbol} value={symbol}>
              {separator(symbol, t)}
            </option>
          ))}
        </select>
      </label>
      <p className="caption">
        {t(
          'Если буквы нечитаемы, смени кодировку. Если столбцы слиплись, смени разделитель.',
          'Change encoding for unreadable letters or delimiter for merged columns.',
        )}
      </p>
    </div>
  )
}
