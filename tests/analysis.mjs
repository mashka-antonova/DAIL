import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export async function analysis(page, shot) {
  const button = (name, where = page) =>
    where.getByRole('button', { name, exact: typeof name === 'string' }).first()
  const click = (name, where) => button(name, where).click()
  const source = await readFile(new URL('./fixtures/analysis_sample.csv', import.meta.url))
  const upload = (name) =>
    page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/csv', buffer: source })
  const total = page.locator('.qa-total')
  const box = page.locator('.qa-compose textarea')
  const values = page.locator('.qa-bars button b')
  const guard = /\/(?:agent-runs|assistant\/test)$/
  let sent = 0
  await page.route(guard, (route) => {
    sent++
    return route.abort()
  })
  await click('Добавить данные')
  await upload('Покупки.csv')
  await page.getByLabel('Название проекта').fill('Анализ продаж')
  await click('Сохранить таблицу')
  await click(/^Обзор проекта/)
  await click('Добавить данные')
  await upload('Продажи.csv')
  await click('Сохранить таблицу')
  await page.locator('.data-view').waitFor()
  await shot('analysis-source')
  await click('Подготовка')
  await page.getByRole('combobox', { name: 'Столбец', exact: true }).selectOption('c1')
  await click('Добавить действие')
  await click('Предпросмотр')
  await click('Применить и сохранить')
  await button(/^Анализировать V2/).waitFor()
  await shot('analysis-after-cleaning')
  await click(/^Анализировать V2/)
  await page.locator('.qa-chips button').first().waitFor()
  await shot('analysis-empty')
  const question = 'Сумма выручки по регионам'
  await box.fill(question)
  await box.press('Enter')
  await total.waitFor()
  assert.equal(await total.innerText(), '255,5')
  assert.deepEqual(await values.allInnerTexts(), ['145', '110,5'])
  await shot('analysis-regions')
  await click(/^Восток · 145/)
  await page.locator('.qa-source tbody th').nth(2).waitFor()
  assert.deepEqual(await page.locator('.qa-source tbody th').allTextContents(), ['1', '3', '4'])
  await page.keyboard.press('Escape')
  const downloading = page.waitForEvent('download')
  await click(/^Скачать CSV/)
  assert.match(await readFile(await (await downloading).path(), 'utf8'), /Восток.*145/)
  await page.locator('.qa-method summary').click()
  assert.match(await page.locator('.qa-method pre').first().innerText(), /SELECT/)
  await box.fill('А теперь по месяцам?')
  await click(/^Получить ответ/)
  await values.nth(2).waitFor()
  assert.deepEqual(await values.allInnerTexts(), ['100', '65,5', '90'])
  await page.reload()
  await values.nth(2).waitFor()
  await click('Тёмная')
  await click('EN')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('analysis-months-mobile')
  await page.setViewportSize({ width: 320, height: 680 })
  await shot('analysis-months-320')
  await page.setViewportSize({ width: 1366, height: 768 })
  await click('RU')
  await shot('analysis-months-dark')
  await click('Светлая')
  await page.locator('.qa-list button').filter({ hasText: question }).click()
  await button(/^Восток · 145/).waitFor()
  await click('Изменить расчёт')
  await page.getByLabel('Что посчитать').selectOption('avg')
  await click(/Добавить условие/)
  await page.getByLabel('Если поле').selectOption('c2')
  await page.getByRole('combobox', { name: 'Условие', exact: true }).selectOption('gt')
  await page.getByLabel('Значение', { exact: true }).fill('50')
  await shot('analysis-editor')
  await click(/^Выполнить расчёт/)
  await total.filter({ hasText: '95' }).waitFor()
  await box.fill('Покажи строки, где Выручка > 50')
  await box.press('Enter')
  await page.locator('.qa-records tbody th').nth(1).waitFor()
  assert.deepEqual(await page.locator('.qa-records tbody th').allTextContents(), ['1', '5'])
  await box.fill('Почему упали продажи?')
  await click(/^Получить ответ/)
  await page.locator('.qa-builder .qa-note').waitFor()
  assert.ok(await button(/^Выполнить расчёт/).isDisabled())
  await page.getByLabel(/Подтверждаю выбранный расчёт/).check()
  assert.ok(await button(/^Выполнить расчёт/).isEnabled())
  await box.fill('Сумма выручки по регионам')
  await click(/Спросить ИИ/)
  await page.locator('.qa-ai-body').waitFor()
  await button('Включить ИИ').waitFor()
  await click('Продолжить вручную')
  await page.locator('.qa-builder').waitFor()
  // Use the real local privacy preview and DuckDB, with a browser-only fixture for AI.
  const config = /\/api\/v1\/assistant$/
  const agent = /\/agent-runs(?:\?task=.*|\/fixture\/decision)?$/
  const runs = []
  await page.route(config, (route) =>
    route.fulfill({ json: { enabled: true, busy: false, probe: null } }),
  )
  await page.route(agent, (route) => {
    const request = route.request()
    if (request.method() === 'GET')
      return route.fulfill({ json: { used: runs.length, limit: 2, runs } })
    if (request.url().endsWith('/decision')) {
      runs[0].decision = 'accepted'
      return route.fulfill({ json: { saved: true } })
    }
    const { context, token, purpose } = request.postDataJSON()
    assert.match(token, /^[a-f0-9]{32}$/)
    assert.equal(purpose, 'query')
    assert.match(context.question, /column_03/)
    assert.doesNotMatch(context.question, /Выручка|Регион|Восток|Запад/i)
    runs.push({
      id: 'fixture',
      state: 'done',
      time: new Date().toISOString(),
      sent: 1,
      purpose,
      question: context.question,
      info: {},
      reply: {
        kind: 'query',
        plan: [],
        facts: [],
        hypotheses: [],
        limitations: [],
        checks: [],
        future: [],
        clarification: '',
        query: {
          metric: 'sum',
          measure: 'c2',
          group: 'c1',
          period: 'none',
          sort: 'desc',
          limit: 10,
          filters: [],
        },
      },
    })
    return route.fulfill({ json: { id: 'fixture' } })
  })
  await page.reload()
  await click(/Подставить описание с метками/)
  await click('Показать запрос')
  await button('Отправить в Codex').waitFor()
  assert.equal(runs.length, 0)
  await click('Отправить в Codex')
  await click(/^Проверить параметры/)
  assert.equal(await total.count(), 0)
  await page.locator('.qa-builder').waitFor()
  await shot('analysis-proposal')
  await click(/^Выполнить расчёт/)
  await total.filter({ hasText: '255,5' }).waitFor()
  assert.equal(runs.length, 1)
  await click(/Обсудить ответ с ИИ/)
  await click('Показать запрос')
  await page.getByText(/Разбивка скрыта из-за малых групп/).waitFor()
  await click('Отменить отправку')
  assert.equal(runs.length, 1)
  await page.unroute(agent)
  await page.unroute(config)
  const picker = page.getByLabel('Таблица для анализа')
  const other = await picker.locator('option').filter({ hasText: 'Покупки.csv' }).getAttribute('value')
  await picker.selectOption(other)
  await page.locator('.qa-history .caption').waitFor()
  assert.equal(await page.locator('.qa-list button').count(), 0)
  await click('Таблица', page.locator('.qa-tabs'))
  await page.locator('.qa-table-question input').fill(question)
  await click('Перейти к анализу')
  assert.equal(await box.inputValue(), question)
  await click('Главная')
  await click('Выбрать таблицу')
  await click(/^Выбрать/, page.locator('.ai-picker'))
  await click('Быстрый ответ')
  await page.locator('.composer textarea').fill(question)
  await click(/^Получить ответ/)
  await total.waitFor()
  assert.equal(await total.innerText(), '255,5')
  assert.equal(sent, 0)
  await page.unroute(guard)
  await click('Главная')
  console.log(
    'Analysis: V2, total, bars, rows, CSV, SQL, follow-up, history, filters, AI gate, table switch, home and mobile passed.',
  )
}
