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
  const interpret = page.getByLabel('Получить вывод ИИ по результатам')
  const deep = page.locator('.qa-deep')
  const insight = page.locator('.qa-insight-answer')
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
  const grain = 'Что представляет собой одна строка из таблицы?'
  await box.fill(grain)
  await box.press('Enter')
  await button('Включить ИИ и отправить').waitFor()
  await shot('report-confirm')
  assert.equal(sent, 0)
  await click('Посчитать без ИИ')
  await page.locator('.qa-report .dp-grain').waitFor()
  await shot('grain-local')
  await click(/Новый вопрос/)
  await page.getByLabel('С помощником ИИ').uncheck()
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
  await page.getByLabel('С помощником ИИ').check()
  await click(/^Получить ответ/)
  await button('Включить ИИ и отправить').waitFor()
  await page.getByLabel('Передать названия столбцов').uncheck()
  await page.locator('.qa-packet pre').filter({ hasNotText: 'Выручка' }).waitFor({ state: 'attached' })
  assert.equal(sent, 0)
  await click('Изменить вопрос')
  await box.fill('Как различаются продажи?')
  await box.press('Enter')
  await button('Включить ИИ и отправить').waitFor()
  assert.match(await page.locator('.qa-titles').innerText(), /Выручка/)
  assert.equal(sent, 0)
  // Only the transport is a fixture in tests.report_server. The client
  // still obtains a consent token and the worker runs real DuckDB queries.
  await page.unroute(guard)
  let submission
  const count = (request) => {
    if (request.method() === 'POST' && guard.test(request.url())) {
      sent++
      submission = request
    }
  }
  async function checkLastRun(allowed, calls) {
    const body = submission.postDataJSON()
    assert.equal(body.interpret, allowed)
    const history = await page.request.get(submission.url(), {
      params: { task: body.context.taskId },
    })
    assert.equal(history.status(), 200)
    const { runs, used } = await history.json()
    assert.equal(used, calls)
    assert.deepEqual(
      runs.map((r) => [r.state, r.sent]),
      [['done', calls]],
    )
  }
  page.on('request', count)
  assert.ok(await interpret.isChecked())
  const packet = page.locator('.qa-packet pre')
  assert.match(await packet.textContent(), /Шаблон второго запроса/)
  await interpret.uncheck()
  await packet.filter({ hasNotText: 'Шаблон второго запроса' }).waitFor({ state: 'attached' })
  await click('Включить ИИ и отправить')
  await page.locator('.qa-highlights').waitFor()
  assert.deepEqual(await total.allInnerTexts(), ['255,5', '51,1'])
  assert.equal(sent, 1)
  assert.equal(await insight.count(), 0)
  await checkLastRun(false, 1)
  await shot('report-metrics')
  await page.setViewportSize({ width: 390, height: 810 })
  await shot('report-metrics-mobile')
  await page.setViewportSize({ width: 1366, height: 768 })
  await click(/^Запад/, page.locator('.qa-extra'))
  await page.locator('.qa-source tbody th').nth(1).waitFor()
  assert.deepEqual(await page.locator('.qa-source tbody th').allTextContents(), ['2', '5'])
  await page.keyboard.press('Escape')
  const download = page.waitForEvent('download')
  await click('Скачать отчёт')
  const file = await readFile(await (await download).path(), 'utf8')
  assert.match(file, /255,5/)
  assert.match(file, /51,1/)
  assert.doesNotMatch(file, /<script/i)
  await page.reload()
  await page.locator('.qa-highlights').waitFor()
  assert.equal(sent, 1)
  await click(/Обсудить ответ с ИИ/)
  await click('Показать запрос')
  await page.getByText(/Разбивка скрыта из-за малых групп/).waitFor()
  await click('Отменить отправку')
  assert.equal(sent, 1)
  // One confirmation authorizes a plan and a conclusion grounded in the local result.
  await box.fill('Какая общая выручка и есть ли полные повторы?')
  await box.press('Enter')
  await button('Подтвердить и отправить').waitFor()
  assert.ok(await interpret.isChecked())
  assert.equal(sent, 1)
  await click('Подтвердить и отправить')
  const summary = /Сумма составляет 255,5\. Полных повторов — 0\./
  await insight.filter({ hasText: summary }).waitFor()
  assert.equal(sent, 2)
  // The assistant can finish at review even when deeper analysis was allowed.
  assert.equal(submission.postDataJSON().deep, true)
  await checkLastRun(true, 2)
  await page.locator('.qa-insight details > summary').click()
  assert.match(await page.locator('.qa-evidence li').first().innerText(), /255,5/)
  const check = page.locator('.qa-checks > div').first()
  assert.match(await check.innerText(), /Полные повторы строк/)
  assert.match(await check.innerText(), /0 из 5/)
  await shot('report-insight')
  await page.setViewportSize({ width: 390, height: 810 })
  await shot('report-insight-mobile')
  await page.setViewportSize({ width: 1366, height: 768 })
  const reportDownload = page.waitForEvent('download')
  await click('Скачать отчёт')
  const html = await readFile(await (await reportDownload).path(), 'utf8')
  assert.match(html, summary)
  assert.match(html, /Полные повторы строк/)
  assert.match(html, /Сопоставь итог с журналом продаж/)
  assert.doesNotMatch(html, /<script|\[\[f\d+\]\]/i)
  await page.reload()
  await insight.filter({ hasText: summary }).waitFor()
  assert.equal(sent, 2)
  await checkLastRun(true, 2)
  // An ungrounded conclusion leaves the checks accessible, without a bogus default count.
  await box.fill('Есть ли лишние дубли строк?')
  await box.press('Enter')
  await deep.uncheck()
  await packet.filter({ hasNotText: 'Шаблон третьего запроса' }).waitFor({ state: 'attached' })
  await click('Подтвердить и отправить')
  await page
    .locator('.qa-fallback')
    .filter({ hasText: /не смог подтвердить/ })
    .waitFor()
  assert.match(await check.innerText(), /0 из 5/)
  assert.equal(await total.count(), 0)
  assert.doesNotMatch(await page.locator('.qa-report').innerText(), /Неверный вывод|f99999/)
  assert.equal(submission.postDataJSON().deep, false)
  await checkLastRun(true, 2)
  assert.equal(sent, 3)
  await box.fill('Где лучше?')
  await box.press('Enter')
  await click('Подтвердить и отправить')
  await page.getByText('Сравнить выручку или количество продаж?').waitFor()
  await checkLastRun(true, 1)
  await click('Изменить вопрос')
  await box.fill(grain)
  await box.press('Enter')
  await click('Подтвердить и отправить')
  const conclusion = /Вероятно, это записи о продажах/
  await insight.filter({ hasText: conclusion }).waitFor()
  await checkLastRun(true, 2)
  await shot('report-grain')
  await click('Открыть словарь данных')
  await page.locator('.dp-grain').waitFor()
  assert.equal(sent, 5)
  await click('Описать с ИИ')
  await click('Подтвердить и отправить')
  await page.locator('.qa-review').waitFor({ state: 'detached' })
  await insight.filter({ hasText: conclusion }).waitFor()
  assert.equal(submission.postDataJSON().deep, false)
  await checkLastRun(true, 2)
  await shot('dictionary-agent')
  await page.reload()
  await page.locator('.dp-grain').waitFor()
  assert.equal(sent, 6)
  await click('Анализ', page.locator('.qa-tabs'))
  await page.getByLabel('С помощником ИИ').uncheck()
  page.off('request', count)
  sent = 0
  await page.route(guard, (route) => {
    sent++
    return route.abort()
  })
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
  assert.equal(sent, 0)
  await click('Посчитать без ИИ')
  await page.locator('.qa-report .dp-grain').waitFor()
  await page.getByLabel('С помощником ИИ').uncheck()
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
  assert.equal(sent, 0)
  await page.unroute(guard)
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
  await page.getByLabel('С помощником ИИ').check()
  page.on('request', count)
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
  assert.equal(sent, 0)
  await shot('report-local-ranking')
  const topDownload = page.waitForEvent('download')
  await click('Скачать отчёт')
  const topText = await readFile(await (await topDownload).path(), 'utf8')
  assert.match(topText, /Невоград.*Rock.*Ясенск.*HipHop/s)
  assert.doesNotMatch(topText, /Techno/)
  await page.reload()
  await charts.nth(1).waitFor()
  assert.equal(sent, 0)

  // A rank limit is safe. A value from a filter must still stay local.
  await box.fill('Покажи записи с доходом выше 1024')
  await box.press('Enter')
  await page.locator('.qa-blocked').filter({ hasText: /число/ }).waitFor()
  assert.equal(await button('Подтвердить и отправить').count(), 0)
  assert.equal(sent, 0)
  await click('Изменить вопрос')

  // The initial check knows nothing about groups. The second call requests
  // a new calculation and the last call cites both computed percentages.
  await box.fill('Насколько полны сведения о доходах?')
  await box.press('Enter')
  await deep.waitFor()
  assert.ok(await deep.isChecked())
  assert.match(await packet.textContent(), /Шаблон третьего запроса/)
  await click('Подтвердить и отправить')
  const comparison = /Невоград.*30\s*%.*10\s*%.*Ясенск/
  await insight.filter({ hasText: comparison }).waitFor()
  assert.equal(sent, 1)
  assert.equal(submission.postDataJSON().deep, true)
  await checkLastRun(true, 3)
  assert.match(await page.locator('.qa-deepening').innerText(), /Пропусков 20/)
  assert.match(await page.locator('.qa-additional').innerText(), /Дополнительная проверка/i)
  const groups = page.locator('.qa-missing-by tbody tr')
  assert.deepEqual(await groups.locator('th').allInnerTexts(), ['Невоград', 'Ясенск'])
  assert.deepEqual(await groups.locator('td:first-of-type').allInnerTexts(), ['15 из 50', '5 из 50'])
  assert.deepEqual(
    (await groups.locator('b').allInnerTexts()).map((s) => s.replace(/\s/g, '')),
    ['30%', '10%'],
  )
  await shot('report-deep')
  await page.setViewportSize({ width: 390, height: 810 })
  await shot('report-deep-mobile')
  await page.setViewportSize({ width: 1366, height: 768 })
  const deepDownload = page.waitForEvent('download')
  await click('Скачать отчёт')
  const deepText = await readFile(await (await deepDownload).path(), 'utf8')
  assert.match(deepText.replaceAll('&nbsp;', ' '), comparison)
  assert.match(deepText, /Пропусков 20/)
  assert.match(deepText, /15 из 50/)
  assert.doesNotMatch(deepText, /<script|\[\[[fg]\d+\]\]/i)
  await page.reload()
  await insight.filter({ hasText: comparison }).waitFor()
  await checkLastRun(true, 3)
  assert.equal(sent, 1)

  // The model maps natural language to unfamiliar field names in one call.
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
  await box.fill('Топ-2 поставщиков в группе Восток')
  await box.press('Enter')
  await page
    .locator('.qa-blocked')
    .filter({ hasText: /«Восток»/i })
    .waitFor()
  assert.equal(await button('Подтвердить и отправить').count(), 0)
  assert.equal(sent, 1)
  await click('Изменить вопрос')
  async function askForRanking(text) {
    const before = sent
    await box.fill(text)
    await box.press('Enter')
    await button('Подтвердить и отправить').waitFor()
    assert.equal(sent, before)
    assert.equal(await interpret.count(), 0)
    assert.equal(await deep.count(), 0)
    assert.match(await page.locator('.qa-review').innerText(), /один запрос/)
    assert.doesNotMatch(await packet.textContent(), /Арка|Восток|Запад|Кварц|Радиус|Шаблон второго/)
    await click('Подтвердить и отправить')
    await charts.nth(1).waitFor()
    assert.equal(sent, before + 1)
    await checkLastRun(false, 1)
    assert.equal(await total.count(), 0)
    assert.deepEqual(await charts.locator('h4').allInnerTexts(), ['Восток', 'Запад'])
    assert.match(await page.locator('.qa-card .minor').innerText(), /Отчёт с ИИ/i)
    assert.doesNotMatch(await page.locator('.qa-ranking').innerText(), /слушател/i)
  }
  await askForRanking('Напиши топ-2 поставщиков для каждого региона по сумме выручки')
  assert.deepEqual(await charts.locator('li b').allInnerTexts(), ['105,5', '85', '11,4375', '7'])
  assert.deepEqual(await charts.locator('li span:last-of-type').allInnerTexts(), [
    'Арка',
    'Радиус',
    'Арка',
    'Кварц',
  ])
  const reason = await page.locator('.qa-rank-reason').innerText()
  assert.ok(reason.trim())
  assert.match(await page.locator('.qa-ranking .caption').innerText(), /Исключены.*· 1/)
  await shot('report-ranking-sums')
  const rankedDownload = page.waitForEvent('download')
  await click('Скачать отчёт')
  const rankedText = await readFile(await (await rankedDownload).path(), 'utf8')
  assert.ok(rankedText.includes(reason))
  assert.match(rankedText, /Сумма «billed_amount».*Арка.*105,5.*Запад.*11,4375/s)
  assert.doesNotMatch(rankedText, /<script|слушател/i)
  await page.reload()
  await charts.nth(1).waitFor()
  assert.equal(await page.locator('.qa-rank-reason').innerText(), reason)
  assert.equal(sent, 2)
  await askForRanking('Топ-2 поставщиков в каждом регионе по числу уникальных клиентов')
  assert.deepEqual(await charts.locator('li b').allInnerTexts(), ['2', '2', '3', '2'])
  assert.deepEqual(await charts.locator('li span:last-of-type').allInnerTexts(), [
    'Кварц',
    'Радиус',
    'Радиус',
    'Кварц',
  ])
  assert.match(await charts.first().locator('small').innerText(), /Уникальные «client_id»/)
  await click('EN')
  await page.setViewportSize({ width: 320, height: 680 })
  await shot('report-ranking-clients-mobile')
  assert.match(await charts.first().locator('small').innerText(), /Distinct «client_id»/)
  await page.setViewportSize({ width: 1366, height: 768 })
  await click('RU')
  page.off('request', count)
  await page.getByLabel('С помощником ИИ').uncheck()
  await click('Главная')
  console.log(
    'Analysis: V2, totals, rows, CSV, SQL, history, filters, AI gate, local and assisted rankings, adaptive checks, exports, home and mobile passed.',
  )
}
