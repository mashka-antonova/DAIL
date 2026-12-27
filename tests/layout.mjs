import assert from 'node:assert/strict'

// Wide data tables may scroll inside their own region. The whole page and its
// controls must fit, including at the breakpoint where the side menu appears.
function measure() {
  const issues = []
  const visible = (el) => !!el.clientWidth && !!el.clientHeight
  const label = (el) => el.localName + '.' + el.className + ' ' + el.textContent.trim().slice(0, 40)
  const controls = 'button,summary,.qa-total,.qa-bars button b,.qp-bar b,.is-totals dd,.ai-step b'
  if (document.documentElement.scrollWidth > innerWidth) issues.push('Page too wide')
  for (const el of document.querySelectorAll(controls)) {
    if (!visible(el)) continue
    if (el.scrollWidth > el.clientWidth + 3 || el.scrollHeight > el.clientHeight + 3)
      issues.push('Clipped ' + label(el))
  }
  for (const el of document.querySelectorAll('table [data-number]')) {
    if (visible(el) && getComputedStyle(el).textAlign !== 'right')
      issues.push('Misaligned ' + label(el))
  }
  for (const group of document.querySelectorAll('.qa-bars,.qp-bars,.is-bars,.chart')) {
    if (!visible(group)) continue
    for (const selector of ['.qa-track,.qp-bar-track,.track', 'button > b']) {
      const items = Array.from(group.querySelectorAll(selector)).filter(visible)
      if (items.length < 2) continue
      const first = items[0].getBoundingClientRect()
      for (const item of items.slice(1)) {
        const rect = item.getBoundingClientRect()
        if (
          Math.abs(rect.right - first.right) > 1 ||
          (item.localName !== 'b' && Math.abs(rect.left - first.left) > 1)
        ) {
          issues.push('Uneven chart ' + label(group))
          break
        }
      }
    }
  }
  return issues
}
export async function checkLayout(page, name) {
  const original = page.viewportSize()
  const widths = process.argv.includes('--layout')
    ? [320, 390, 531, 706, 707, 860, 1024, 1280, 1440]
    : []
  // Resizing changes scroll anchoring. Keep the same position for the next
  // interaction, including the keyboard test that closes the report dialog.
  const position = widths.length ? await page.evaluate(() => window.scrollY) : undefined
  for (const width of new Set([original.width, ...widths])) {
    if (width !== original.width) await page.setViewportSize({ width, height: original.height })
    const issues = await page.evaluate(measure)
    assert.deepEqual(issues, [], name + ' · ' + width + 'px')
  }
  if (position !== undefined) {
    await page.setViewportSize(original)
    await page.evaluate((y) => window.scrollTo(0, y), position)
  }
}
