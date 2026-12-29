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
  const insight = page.locator('.qa-insight-answer')
  const guard = /\/(?:agent-runs|analyst\/ask|assistant\/test)$/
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
  await click('Ручной расчёт')
  await shot('analysis-empty')
  const question = 'Сумма выручки по регионам'
  const grain = 'Что представляет собой одна строка из таблицы?'
  await box.fill(grain)
  await box.press('Enter')
  await page.locator('.qa-report .dp-grain').waitFor()
  await shot('grain-local')
  await click(/Новый вопрос/)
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
  await click('ИИ-аналитик')
  const ask = page.locator('.va-compose textarea')
  const current = page.locator('.va-current')
  const answer = current.locator('.va-text')
  const preview = page.locator('.va-consent')
  async function prepare(text) {
    const before = sent
    await ask.fill(text)
    await ask.press('Enter')
    await preview.waitFor()
    assert.equal(before, sent)
    assert.equal(await preview.locator('h2').innerText(), text)
  }
  await prepare(question)
  await button('Включить ИИ и отправить').waitFor()
  assert.match(await preview.locator('pre').textContent(), /Покупки\.csv.*Продажи\.csv/)
  assert.equal(sent, 0)
  await shot('report-confirm')
  await click('Изменить вопрос')
  assert.equal(await ask.inputValue(), question)
  await prepare(question)
  await page.unroute(guard)
  const count = (request) => {
    if (request.method() === 'POST' && guard.test(request.url())) sent++
  }
  page.on('request', count)
  async function send(text) {
    await prepare(text)
    await click('Подтвердить и отправить')
    await preview.waitFor({ state: 'detached' })
    await current.locator('h2').filter({ hasText: text }).waitFor()
  }
  await click('Включить ИИ и отправить')
  await answer.filter({ hasText: 'Восток, выручка 145' }).waitFor()
  assert.deepEqual(await current.locator('.va-bar strong').allInnerTexts(), ['145', '110,5'])
  assert.match(await current.locator('.va-meta').innerText(), /2 \/ 3/)
  assert.equal(sent, 1)
  await shot('analyst-report')
  const download = page.waitForEvent('download')
  await current.locator('.va-download').click()
  const html = await readFile(await (await download).path(), 'utf8')
  assert.match(html, /Восток.*145.*Запад.*110,5/s)
  assert.match(await current.innerText(), /Выручка определяется суммой продаж/)
  const containsMemory = html.includes('Выручка определяется суммой продаж')
  assert.doesNotMatch(html, /<script|\[\[1:|va-meta|ai-usage|Лимит подписки/i)
  const original = page.url()
  await page.reload()
  await answer.waitFor()
  assert.equal(sent, 1)
  await send('А теперь среднее?')
  await answer.filter({ hasText: '51,1' }).waitFor()
  assert.equal(page.url(), original)
  await page.locator('.va-earlier summary').first().click()
  assert.match(await page.locator('.va-earlier .va-text').innerText(), /Восток/)
  await click(/Новый диалог/)
  await send('Как связаны таблицы? Проверь связь по дате.')
  await current.locator('.va-join').waitFor()
  assert.match(
    await current.locator('.va-links').innerText(),
    /Покупки\.csv.*Дата.*Продажи\.csv.*Дата/s,
  )
  assert.match(await current.locator('.va-meta').innerText(), /1 \/ 3/)
  await shot('analyst-join')
  await click('Подтвердить связь')
  await answer.filter({ hasText: 'Результат — 5' }).waitFor()
  assert.equal(sent, 3)
  await send('Проверь ещё один шаг')
  await current.locator('.va-extend').waitFor()
  assert.match(await current.locator('.va-meta').innerText(), /3 \/ 3/)
  await click(/Разрешить ещё один/)
  await answer.waitFor()
  assert.match(await current.locator('.va-meta').innerText(), /4 \/ 4/)
  await send('Где лучше?')
  await answer.filter({ hasText: 'Сравнить суммы' }).waitFor()
  await send('Есть ли лишние дубли?')
  await current.locator('.qa-note').first().waitFor()
  assert.doesNotMatch(await current.innerText(), /Неверный вывод|\[\[1:99/)
  await page.locator('.va-dialogs button').filter({ hasText: question }).click()
  await answer.filter({ hasText: '51,1' }).waitFor()
  assert.equal(page.url(), original)
  await click('Словарь данных', page.locator('.qa-tabs'))
  await click('Описать с ИИ')
  await click('Подтвердить и отправить')
  await insight.filter({ hasText: /Вероятно, это записи о продажах/ }).waitFor()
  await shot('dictionary-agent')
  await page.reload()
  await page.locator('.dp-grain').waitFor()
  await click('Таблица', page.locator('.qa-tabs'))
  await click(/^История версий/)
  await click('Вернуться к V1')
  await page
    .locator('.project-head .minor')
    .filter({ hasText: /Исходные данные.*V1/i })
    .waitFor()
  await click('Анализ', page.locator('.qa-tabs'))
  await page.locator('.va-dialogs button').filter({ hasText: question }).click()
  await current.locator('.va-stale').waitFor()
  const outdated = page.waitForEvent('download')
  await current.locator('.va-download').click()
  const olderHtml = await readFile(await (await outdated).path(), 'utf8')
  assert.match(olderHtml, /Рабочие таблицы изменились/)
  assert.match(olderHtml, /Продажи\.csv/)
  assert.deepEqual(
    { containsMemory, unrelatedTable: olderHtml.includes('Покупки.csv') },
    {
      containsMemory: false,
      unrelatedTable: false,
    },
  )
  const beforeRecalc = sent
  await click(/^Пересчитать/, current)
  await preview.waitFor()
  assert.match(await preview.locator('pre').textContent(), /"recalculate":true/)
  assert.equal(sent, beforeRecalc)
  await click('Подтвердить и отправить')
  await preview.waitFor({ state: 'detached' })
  await answer.filter({ hasText: '51,1' }).waitFor()
  assert.notEqual(page.url(), original)
  assert.equal(await current.locator('.va-stale').count(), 0)
  await shot('analyst-recalculated')
  await click('Ручной расчёт')
  const before = sent
  const picker = page.getByLabel('Таблица для анализа')
  const other = await picker.locator('option').filter({ hasText: 'Покупки.csv' }).getAttribute('value')
  await picker.selectOption(other)
  await page.locator('.qa-history .caption').waitFor()
  assert.equal(await page.locator('.qa-list button').count(), 0)
  await click('Таблица', page.locator('.qa-tabs'))
  await click('Спросить DAIL')
  const panel = page.locator('dialog.ai-panel')
  await panel.getByLabel('Вопрос помощнику').fill(grain)
  await click('Получить отчёт', panel)
  await button('Подтвердить и отправить').waitFor()
  assert.equal(sent, before)
  await click('Изменить вопрос')
  await click('Ручной расчёт')
  await click('Таблица', page.locator('.qa-tabs'))
  await page.locator('.qa-table-question input').fill(question)
  await click('Получить ответ', page.locator('.qa-table-question'))
  await total.waitFor()
  assert.equal(await total.innerText(), '255,5')
  await click('Главная')
  await click('Выбрать таблицу')
  await click(/^Выбрать/, page.locator('.ai-picker'))
  await click('Быстрый ответ')
  await page.locator('.composer textarea').fill(question)
  await click(/^Получить ответ/)
  await total.waitFor()
  assert.equal(await total.innerText(), '255,5')
  assert.equal(sent, before)
  await click('Главная')
  await click('Выбрать таблицу')
  await click(/^Выбрать/, page.locator('.ai-picker'))
  await click('ИИ-аналитик')
  await page.locator('.composer textarea').fill(question)
  await click(/^К аналитику/)
  await preview.waitFor()
  assert.equal(sent, before)
  await click('Ручной расчёт')
  await click('Главная')
  // Two cities, each with fifty records, four genres and a different share
  // of missing incomes. The first ten plays are by the same listener.
  const rows = []
  function city(name, missing, plays) {
    let index = 0
    for (const [genre, count] of Object.entries(plays)) {
      for (let i = 0; i < count; i++) {
        const income = index++ < missing ? '' : 1000 + rows.length
        rows.push([rows.length < 10 ? 1 : rows.length + 1, name, income, genre].join(';'))
      }
    }
  }
  city('Невоград', 15, { Rock: 22, Pop: 14, Soul: 9, Techno: 5 })
  city('Ясенск', 5, { Soul: 26, HipHop: 15, Pop: 8, Rock: 1 })
  await click('Добавить данные')
  await page.locator('input[type=file]').setInputFiles({
    name: 'Анкеты.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['user_id;city;income;genre', ...rows].join('\n')),
  })
  await page.getByLabel('Название проекта').fill('Изучение пропусков')
  await click('Сохранить таблицу')
  await page.locator('.data-view').waitFor()
  await click('Анализ', page.locator('.qa-tabs'))
  await box.fill('Напиши топ-3 жанра для каждого города')
  await box.press('Enter')
  const charts = page.locator('.qa-ranking .qa-rank-group')
  await charts.nth(1).waitFor()
  assert.deepEqual(await charts.locator('h4').allInnerTexts(), ['Невоград', 'Ясенск'])
  assert.deepEqual(await charts.locator('li b').allInnerTexts(), ['14', '13', '9', '26', '15', '8'])
  assert.deepEqual(await charts.locator('li span:last-of-type').allInnerTexts(), [
    'Pop',
    'Rock',
    'Soul',
    'Soul',
    'HipHop',
    'Pop',
  ])
  assert.equal(await page.locator('.qa-blocked').count(), 0)
  assert.equal(sent, before)
  await shot('report-local-ranking')
  const topDownload = page.waitForEvent('download')
  await click('Скачать отчёт')
  const topText = await readFile(await (await topDownload).path(), 'utf8')
  assert.match(topText, /Невоград.*Rock.*Ясенск.*HipHop/s)
  assert.doesNotMatch(topText, /Techno/)
  await page.reload()
  await charts.nth(1).waitFor()
  assert.equal(sent, before)

  await click('ИИ-аналитик')
  await send('Напиши топ-3 жанра для каждого города')
  await answer.waitFor()
  assert.equal(sent, before + 1)
  const numbers = current.locator('.va-bar strong')
  assert.deepEqual(await numbers.allInnerTexts(), ['14', '13', '9', '26', '15', '8'])
  await prepare('Покажи записи с доходом выше 1024')
  assert.match(await preview.locator('pre').textContent(), /1024/)
  await click('Изменить вопрос')
  await send('Насколько полны сведения о доходах?')
  const comparison = /Невоград.*30\s*%.*Ясенск.*10\s*%/
  await answer.filter({ hasText: comparison }).waitFor()
  assert.equal(await current.locator('figcaption').innerText(), 'доля · city')
  assert.match(await current.locator('.va-meta').innerText(), /3 \/ 3/)
  assert.equal(sent, before + 2)
  await shot('report-deep')
  await page.setViewportSize({ width: 390, height: 810 })
  await shot('report-deep-mobile')
  await page.setViewportSize({ width: 1366, height: 768 })
  const deepDownload = page.waitForEvent('download')
  await current.locator('.va-download').click()
  const deepText = await readFile(await (await deepDownload).path(), 'utf8')
  assert.match(deepText.replaceAll('&nbsp;', ' '), comparison)
  assert.match(deepText, /Пропусков 20/)
  assert.match(deepText, /доля · city/)
  assert.doesNotMatch(deepText, /<script|\[\[1:/i)
  await page.reload()
  await answer.filter({ hasText: comparison }).waitFor()
  assert.equal(sent, before + 2)

  // The model maps natural language to unfamiliar field names in a new project.
  // Repeated clients count once, but both invoices contribute to revenue.
  await click('Главная')
  await click('Добавить данные')
  await page.locator('input[type=file]').setInputFiles({
    name: 'Поставки.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'vendor_name;market;billed_amount;client_id',
        'Арка;Восток;80.25;a',
        'Арка;Восток;25.25;a',
        'Кварц;Восток;30;b',
        'Кварц;Восток;30;c',
        'Радиус;Восток;85;d',
        'Радиус;Восток;;e',
        'Арка;Запад;11.4375;a',
        'Кварц;Запад;4;b',
        'Кварц;Запад;3;c',
        'Радиус;Запад;2;d',
        'Радиус;Запад;3;e',
        'Радиус;Запад;1;f',
      ].join('\n'),
    ),
  })
  await page.getByLabel('Название проекта').fill('Отгрузки')
  await click('Сохранить таблицу')
  await page.locator('.data-view').waitFor()
  await click('Анализ', page.locator('.qa-tabs'))
  await prepare('Топ-2 поставщиков в группе Восток')
  await click('Изменить вопрос')
  await send('Напиши топ-2 поставщиков для каждого региона по сумме выручки')
  await answer.waitFor()
  assert.deepEqual(await numbers.allInnerTexts(), ['105,5', '85', '11,4375', '7'])
  assert.match(await current.locator('.va-bars').innerText(), /Восток.*Арка.*Запад.*Кварц/s)
  await shot('report-ranking-sums')
  await send('Топ-2 поставщиков в каждом регионе по числу уникальных клиентов')
  await answer.waitFor()
  assert.deepEqual(await numbers.allInnerTexts(), ['2', '2', '3', '2'])
  assert.equal(sent, before + 4)
  await click('EN')
  await page.setViewportSize({ width: 320, height: 680 })
  await shot('report-ranking-clients-mobile')
  await page.setViewportSize({ width: 1366, height: 768 })
  await click('RU')
  page.off('request', count)
  await click('Ручной расчёт')
  await click('Главная')
  console.log(
    'Manual reports, project conversations, SQL, joins, follow-ups, budget, rankings, adaptive checks, exports, home and mobile passed.',
  )
}
