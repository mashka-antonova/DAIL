// Presentation only. Never convert the user's strings or infer a storage type.
const numericText =
  /^[+\-−]?(?:(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?(?:\s*%)?$/

export function numericColumns(rows: string[][]): boolean[] {
  return (
    rows[0]?.map((_, i) => {
      let found = false
      for (const row of rows) {
        const value = row[i]?.trim()
        if (!value || value === '∅') continue
        if (!numericText.test(value)) return false
        found = true
      }
      return found
    }) ?? []
  )
}
