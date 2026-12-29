import { sqlLegend, type Message } from '../analyst.ts'

// Export only the rendered report. No input, prompt, application code or live links.
export function saveReport(source: HTMLElement, message: Message) {
  const page = document.implementation.createHTMLDocument('DAIL · ' + message.question)
  const lang = document.documentElement.lang || message.lang
  page.documentElement.lang = lang
  const charset = page.createElement('meta')
  charset.setAttribute('charset', 'utf-8')
  page.head.prepend(charset)
  const viewport = page.createElement('meta')
  viewport.name = 'viewport'
  viewport.content = 'width=device-width, initial-scale=1'
  page.head.append(viewport)
  const policy = page.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
  page.head.append(policy)
  const style = page.createElement('style')
  style.textContent = `
    body{font:16px/1.55 system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 6vw;color:#342824;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
    h2,h3,dd{font:normal 1.45em/1.22 Georgia,serif}h2{font-size:clamp(1.3rem,3vw,1.9rem)}
    .va-report>.qa-actions:first-child{border-bottom:1px solid #dcd3ce;padding-bottom:14px;margin-bottom:20px;align-items:baseline}
    .va-report>.qa-actions .minor:before{content:"DAIL  ·  "}
    .va-report>.qa-actions .minor{font:600 1.22rem Georgia,serif}
    .va-original{margin:1rem 0;padding:12px 16px;border-radius:10px;background:#f8f6f1;font-size:.92em}
    .va-original p{margin:8px 0 0;white-space:pre-wrap}
    small,.qa-caption,.caption,dt{color:#665954}.minor,figcaption,summary{color:#684890;font-weight:600}
    summary{cursor:pointer}.qa-note{background:#fff0df;padding:14px}
    .va-query,.va-links,.va-method,.va-tables>div {border-top:1px solid #dcd3ce;margin-top:24px;padding-top:12px}
    pre,.va-text{white-space:pre-wrap}pre{padding:16px;background:#f8f6f1;word-break:break-word}
    .va-scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:.86em}
    th,td{border-bottom:1px solid #dcd3ce;padding:6px;text-align:left;min-width:5.5em}.va-number{text-align:right}
    .va-kpis,.va-ends{display:flex;flex-wrap:wrap;gap:12px}.va-kpis>div,.va-end{flex:1 1 180px;background:#f4eefc;padding:14px}dd{margin:0}
    .va-bar,.va-trend{display:grid;grid-template-columns:30% auto 20%;align-items:center;gap:8px;margin:8px 0}
    .va-track{height:12px;background:#f4eefc;position:relative}.va-track i{height:100%;position:absolute;background:#8659b4}
    .va-track span{position:absolute;height:100%;border-left:1px solid}.va-track .negative{background:#cf733c}
    .va-bar strong{text-align:right}.va-chart{margin:16px 0;break-inside:avoid}
    .va-trend{grid-template-columns:fit-content(24%) minmax(0,1fr);align-items:stretch;color:#684890}
    .va-scale,.va-endpoints,.qa-actions{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
    .va-scale{flex-direction:column;padding-bottom:24px}.va-scale span:only-child{margin:auto}
    .va-end,.va-tables>div,.va-source{display:grid;gap:6px}
    .va-fields{display:flex;flex-wrap:wrap;gap:8px}.va-fields span{background:#f4eefc;padding:4px 8px;border-radius:4px}
    .va-source {margin:8px 0}.va-source code{color:#684890}
    .va-query details{margin-block:12px}
    .vi-checks details,.vi-actions li,.vi-basis,.vi-highlight{margin:14px 0;padding:14px;background:#f8f6f1;border-radius:10px}
    .vi-verdict,.vi-print{color:#665954;display:block;font-size:.88em}
    .vi-actions li::marker{font-weight:bold;color:#684890}
    @media print{body{margin:0;padding:0;print-color-adjust:exact}pre{max-height:none}.va-scroll{overflow:visible}
      th,td{min-width:0;font-size:10px;padding:3px}tr,.va-bar{break-inside:avoid}.va-chart{break-inside:auto}}
  `
  page.head.append(style)
  const report = page.importNode(source, true)
  // A long research brief can push the whole answer past the first screen.
  // Retain it in full alongside the method, including when printed.
  const answer = report.querySelector('.va-text')
  const question = report.querySelector('.qa-question')
  if (answer && question && message.question.length > 140) {
    const original = page.createElement('details')
    original.className = 'va-original'
    const label = page.createElement('summary')
    label.textContent = lang.startsWith('ru') ? 'Исходный вопрос' : 'Original question'
    const text = page.createElement('p')
    text.textContent = message.question
    original.append(label, text)
    question.remove()
    answer.after(original)
  }
  // Keep the stale warning but omit the full project roster, future chat
  // instructions and account details. Used versions are listed below.
  report
    .querySelectorAll('button,.va-controls,.va-meta,[data-dialog-only],[role="alert"]')
    .forEach((el) => el.remove())
  // The SQL legends already name relevant fields. Avoid bundling the
  // dictionary and schema of every unrelated table in a shareable file.
  const used = new Set(
    message.queries.flatMap((q) => sqlLegend(q.sql, message.tables).map((s) => s.id)),
  )
  const sources = report.querySelector('.va-sources')
  sources?.querySelectorAll<HTMLElement>('.va-source').forEach((entry) => {
    if (!used.has(entry.dataset.table ?? '')) entry.remove()
    else entry.querySelector('.va-fields')?.remove()
  })
  const heading = sources?.querySelector('summary')
  if (!used.size) sources?.remove()
  else if (heading)
    heading.textContent =
      (lang.startsWith('ru') ? 'Таблицы в запросах' : 'Tables in queries') + ' · ' + used.size
  report.querySelectorAll('details').forEach((el) => {
    el.open = true
  })
  page.body.append(report)
  const blob = new Blob(['<!doctype html>\n', page.documentElement.outerHTML], {
    type: 'text/html;charset=utf-8',
  })
  const link = document.createElement('a')
  link.download = 'DAIL-' + message.id.slice(1, 11) + '.html'
  link.href = URL.createObjectURL(blob)
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
