import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// The paid order with a blank amount and the repeated order are deliberate.
// V2 removes the extra copy of order 1 and fills order 6. The cancelled order
// stays in the ledger, but must never contribute to the business metric.
const header = 'id,amount,region,status,fee\n'
const versions = [
  '1,101,A,paid,1\n1,101,A,paid,1\n2,11,A,paid,1\n',
  '1,101,A,paid,1\n2,11,A,paid,1\n',
].map(
  (first, i) =>
    header +
    first +
    '3,61,B,paid,1\n4,61,B,paid,1\n5,61,B,paid,1\n' +
    (i ? '6,21,B,paid,1\n' : '6,,B,paid,1\n') +
    '7,501,B,void,1\n',
)

async function seed(page, url) {
  async function upload(name, csv, target) {
    const headers = { Origin: url.origin, 'X-DAIL-Client': '1' }
    const path = new URL('/api/v1/imports', url).href
    const preview = await page.request.post(path, {
      headers: { ...headers, 'X-DAIL-Filename': name, 'Content-Type': 'application/octet-stream' },
      data: Buffer.from(csv),
    })
    assert.ok(preview.ok(), await preview.text())
    const { id } = await preview.json()
    const saved = await page.request.post(path + '/' + id + '/confirm', { headers, data: target })
    assert.ok(saved.ok(), await saved.text())
    return saved.json()
  }
  const ledger = await upload(
    'payments.csv',
    'id,amount\n1,40\n1,60\n2,11\n3,61\n4,61\n5,61\n6,21\n7,501\n8,9\n',
    { name: 'Контроль продаж' },
  )
  const orders = await upload('orders.csv', versions[0], { projectId: ledger.projectId })
  return { ledger: ledger.datasetId, orders: orders.datasetId }
}

export async function analystTools(page, shot) {
  const button = (name, root = page) =>
    root.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name, root) => button(name, root).click()
  const screen = (width = 1366) => page.setViewportSize({ width, height: 768 })
  const capture = async (name) => {
    await page.evaluate(() => window.scrollTo(0, 0))
    await shot('tools-' + name)
  }
  const url = new URL('/', page.url())
  const { ledger, orders } = await seed(page, url)
  await screen()
  await page.goto(url.href)
  await click('RU')
  await click('Светлая')
  await click('Главная')
  await page.locator('.landing').waitFor()
  await click('Инструменты')
  await button(/Контроль продаж/).waitFor()
  await capture('projects')
  await click(/Контроль продаж/)
  await page.locator('.tool-menu').waitFor()
  assert.equal(await page.locator('.tool-tile').count(), 6)
  await capture('home')
  await click('Найти закономерности')
  const lead = page
    .locator('.discovery-finding')
    .filter({ hasText: 'Среднее «amount» по группам «region»' })
  await lead.waitFor()
  assert.deepEqual(await lead.locator('.discovery-point strong').allTextContents(), ['171', '71'])
  await lead.locator('summary').click()
  await screen(390)
  await capture('discovery-mobile')
  await screen()
  await click('Инструменты')
  await click('Словарь бизнес-метрик')
  await click('Добавить показатель')
  const title = page.getByLabel('Название показателя')
  await title.fill('Платежи')
  await page.getByLabel('Таблица показателя').selectOption(orders)
  await page.getByLabel('Столбец показателя').selectOption('c1')
  await page.getByLabel('Сравнить группы по').selectOption('c2')
  await click(/Добавить условие/)
  await page.getByLabel('Условие 1').selectOption('c3')
  await page.getByLabel('Точный текст').fill('paid')
  await click('Сохранить показатель')
  // The six known paid amounts sum to 396. Filling the missing amount with
  // their median of 61 changes first place without changing the CSV.
  await click('Рассчитать и проверить')
  const report = page.locator('.metric-report')
  const totals = page.locator('.metric-totals strong')
  assert.equal(await totals.innerText(), '396')
  const median = report.locator('.metric-test').filter({ hasText: 'Подставить общую медиану' })
  await median.locator('summary').click()
  assert.match(await median.innerText(), /457 · \+61/)
  assert.match(await median.innerText(), /Лидер · B/)
  await click('Словарь бизнес-метрик')
  await click('Изменить')
  await title.fill('Чистые платежи')
  await page.getByLabel('Смысл показателя').fill('Без комиссии по оплаченным заказам')
  await page.getByLabel('Вычесть из каждой строки').selectOption('c4')
  await capture('form')
  await click('Сохранить новую редакцию')
  await page.getByRole('heading', { name: 'Чистые платежи' }).waitFor()
  await page.reload()
  await click('История правила')
  await page.getByText(/Платежи · ред\. 1 · V1/).waitFor()
  await page.getByText(/Чистые платежи · ред\. 2 · V1/).waitFor()
  await click('Спросить ИИ')
  const preview = page.locator('.va-consent')
  await preview.getByText(/Правила проекта для ИИ/).click()
  const rule = preview.locator('.va-source').filter({ hasText: 'Чистые платежи' })
  assert.match(await rule.innerText(), /ред\. 2.*orders\.csv/)
  assert.match(await rule.innerText(), /«amount» − «fee».*«status» = «paid».*«region»/)
  assert.match(await preview.locator('pre').textContent(), /Без комиссии по оплаченным заказам/)
  await capture('consent')
  // Leave the preview without enabling Codex or sending the question.
  await click('Изменить вопрос')
  await click('Инструменты')
  await click('Проверить устойчивость')
  await click(/^Проверить →/)
  assert.equal(await totals.innerText(), '390')
  assert.match(await report.innerText(), /Первое место меняется/)
  const duplicates = report.locator('.metric-test').filter({ hasText: 'Оставить по одной' })
  await duplicates.locator('summary').click()
  assert.match(await duplicates.innerText(), /290 · -100/)
  assert.match(await duplicates.innerText(), /Лидер · B/)
  await capture('robustness')
  await click('Влияние качества данных', report)
  await page.getByText('Что влияет на показатель').waitFor()
  assert.equal(await report.getByText(/Убрать одно наибольшее/).count(), 0)
  await click('№ 7', report.locator('.metric-problems'))
  const example = report.locator('.metric-problems tbody tr')
  await example.waitFor()
  assert.deepEqual(await example.locator('td').allTextContents(), ['6', '∅', 'B', 'paid', '1'])
  await click('Тёмная')
  await click('EN')
  await screen(320)
  await report.getByText('What affects this metric').waitFor()
  await capture('impact-en-dark')
  await screen()
  await click('RU')
  await click('Инструменты')
  await click('Что изменилось?')
  await click('Обновить таблицу')
  // Neither accepting a fresh CSV nor opening the comparison should scan it.
  let comparisons = 0
  const countComparisons = (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/tools/metrics/changes')) comparisons++
  }
  page.on('request', countComparisons)
  await page
    .getByLabel('Новый CSV')
    .setInputFiles({ name: 'orders.csv', mimeType: 'text/csv', buffer: Buffer.from(versions[1]) })
  await click('Сохранить новую версию')
  await page.locator('.data-view table').waitFor()
  await click(/^Что изменилось\?/, page.locator('.version-tools'))
  const compare = button(/Сравнить показатели · V1 → V2/)
  await compare.waitFor()
  assert.equal(comparisons, 0)
  await compare.click()
  await page.locator('.metric-change-summary summary').click()
  page.off('request', countComparisons)
  assert.equal(comparisons, 1)
  assert.deepEqual(await totals.allTextContents(), ['390', '310', '-80'])
  assert.deepEqual(await page.locator('.metric-drivers b').allTextContents(), ['0', '-80'])
  assert.match(await page.locator('.metric-groups').innerText(), /Сменился лидер · A → B/)
  assert.deepEqual(await page.locator('.metric-change-summary tbody td').allTextContents(), [
    'amount',
    '1',
    '0',
    '-12,5',
  ])
  await capture('changes-dark')
  await click('Светлая')
  await click('Инструменты')
  await click('Найти расхождения')
  await page.getByLabel('Первая таблица').selectOption(orders)
  await page.getByLabel('Вторая таблица').selectOption(ledger)
  await click('Сверить суммы')
  await page.locator('.rc-difference').waitFor()
  assert.deepEqual(await page.locator('.rc-totals strong').allTextContents(), ['817', '825', '-8'])
  await page.getByLabel('Показать группы').selectOption('amount')
  await click('Строки · 1 + 2')
  await page.locator('.rc-records').waitFor()
  assert.deepEqual(await page.locator('.rc-records .rc-key').allTextContents(), ['101', '40', '60'])
  await capture('reconciliation')
  // The selected reason only filters the screen. The CSV still covers both differences.
  const file = page.waitForEvent('download')
  await click('Скачать расхождения')
  const csv = await readFile(await (await file).path(), 'utf8')
  assert.match(csv, /left_known_sum_v2;right_known_sum_v1/)
  assert.match(csv, /^amount;1;1;2;/m)
  assert.match(csv, /^right_only;8;0;1;/m)
  await click('Главная')
  await page.locator('.landing').waitFor()
  console.log(
    'Analyst tools, metric revisions, AI preview, scenarios, refresh and reconciliation passed.',
  )
}
