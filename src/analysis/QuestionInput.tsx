import { useImperativeHandle, useRef, useState, type Ref } from 'react'

export type QuestionEditor = {
  focus: () => void
  write: (question: string) => void
  insertColumn: (column: string) => void
}

type Props = {
  ref: Ref<QuestionEditor>
  initial?: string
  onDraft?: (text: string) => void
  submit: (question: string) => void
  busy: boolean
  rows: number
  label: string
  placeholder: string
  hint: string
  action: string
}

// Keep typing local so each keystroke leaves the report, charts and history alone.
// External actions can fill the editor, but only submit requests a calculation.
export function QuestionInput({
  ref,
  initial = '',
  onDraft,
  submit,
  busy,
  rows,
  label,
  placeholder,
  hint,
  action,
}: Props) {
  const box = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(initial)
  function write(value: string) {
    setText(value)
    onDraft?.(value)
  }
  useImperativeHandle(ref, () => ({
    focus: () => box.current?.focus(),
    write,
    insertColumn(column) {
      write((text.trim() + ' «' + column + '» ').trimStart())
      box.current?.focus()
    },
  }))
  return (
    <>
      <textarea
        ref={box}
        aria-label={label}
        maxLength={2000}
        rows={rows}
        value={text}
        disabled={busy}
        onChange={(e) => write(e.target.value)}
        placeholder={placeholder}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit(text)
          }
        }}
      />
      <div className="qa-actions">
        <span className="qa-caption">{hint}</span>
        <span className="qa-fill" />
        <button
          type="button"
          className="primary"
          disabled={busy || !text.trim()}
          onClick={() => submit(text)}
        >
          {action} →
        </button>
      </div>
    </>
  )
}
