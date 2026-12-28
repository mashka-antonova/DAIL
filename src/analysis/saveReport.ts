import type { Message } from './analyst.ts'

// Export only the rendered report. No input, prompt, application code or live links.
export function saveReport(source: HTMLElement, message: Message) {
  const page = document.implementation.createHTMLDocument('DAIL · ' + message.question)
  page.documentElement.lang = message.lang
  const charset = page.createElement('meta')
  charset.setAttribute('charset', 'utf-8')
  page.head.prepend(charset)
  const policy = page.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
  page.head.append(policy)
  const style = page.createElement('style')
  style.textContent = `
    body{font:16px/1.55 system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 6vw;color:#342824;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
    h2,h3,dd{font:600 1.5em/1.2 Georgia,serif}h2{font-size:2em}
    small,.qa-caption,.caption,dt{color:#665954}.minor,figcaption,summary{color:#684890;font-weight:600}
    summary{cursor:pointer}.qa-note{background:#fff0df;padding:14px}
    .va-query,.va-links,.va-method,.va-tables>div {border-top:1px solid #dcd3ce;margin-top:24px;padding-top:12px}
    pre,.va-text{white-space:pre-wrap}pre{padding:16px;background:#f8f6f1;word-break:break-word}
    .va-scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:.86em}
    th,td{border-bottom:1px solid #dcd3ce;padding:6px;text-align:left}.va-number{text-align:right}
    .va-kpis,.va-ends{display:flex;flex-wrap:wrap;gap:12px}.va-kpis>div,.va-end{flex:1 1 180px;background:#f4eefc;padding:14px}dd{margin:0}
    .va-bar,.va-trend{display:grid;grid-template-columns:30% auto 20%;align-items:center;gap:8px;margin:8px 0}
    .va-track{height:12px;background:#f4eefc;position:relative}.va-track i{height:100%;position:absolute;background:#8659b4}
    .va-track span{position:absolute;height:100%;border-left:1px solid}.va-track .negative{background:#cf733c}
    .va-bar strong{text-align:right}.va-chart{margin:16px 0;break-inside:avoid}
    .va-trend{grid-template-columns:max-content minmax(0,1fr);align-items:stretch;color:#684890}
    .va-scale,.va-endpoints,.qa-actions{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
    .va-scale{flex-direction:column;padding-bottom:24px}.va-scale span:only-child{margin:auto}
    .va-end,.va-tables>div,.va-source,.ai-usage{display:grid;gap:6px}
    @media print{body{margin:0;padding:0;print-color-adjust:exact}pre{max-height:none}.va-scroll{overflow:visible}}
  `
  page.head.append(style)
  const report = page.importNode(source, true)
  report.querySelectorAll('button,.va-controls,[role="alert"]').forEach((el) => el.remove())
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
