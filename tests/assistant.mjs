import assert from 'node:assert/strict'

// Never confirm a live check or send a prompt. Fail closed even if the UI regresses.
export async function assistant(page, shot) {
  const blocked = []
  const deny = async (route) => {
    if (route.request().method() === 'POST') {
      blocked.push(route.request().url())
      await route.abort()
    } else await route.continue()
  }
  const pattern = /\/(?:agent-runs|assistant\/test|analyst\/ask)$/
  await page.route(pattern, deny)
  // Keep the real test server in manual mode even when this test clicks Enable.
  const settings = /\/api\/v1\/assistant$/
  let enabled = false
  let probe = null
  await page.route(settings, (route) => {
    if (route.request().method() === 'POST') enabled = route.request().postDataJSON().enabled
    return route.fulfill({ json: { enabled, busy: false, probe } })
  })
  const button = (name, where = page) =>
    where.getByRole('button', { name, exact: typeof name === 'string' }).first()
  const click = (name, where) => button(name, where).click()
  const panel = page.locator('dialog.ai-panel')
  await click('Главная')
  await click('Выбрать таблицу')
  await click(/^Выбрать/, page.locator('.ai-picker'))
  await click('Пошаговая проверка')
  await page.setViewportSize({ width: 320, height: 670 })
  await shot('home-study-mobile')
  await page.setViewportSize({ width: 1366, height: 768 })
  const task = 'Где чаще погашают купоны — на кассе или онлайн?'
  await page.locator('.composer textarea').fill(task)
  await click('К проверке')
  await page.getByLabel('Вопрос или цель').waitFor()
  assert.equal(await page.locator('.is-new textarea').inputValue(), task)
  await click('Рассчитать всё')
  await page.locator('.is-bars button b').first().waitFor()
  assert.deepEqual(await page.locator('.is-bars button b').allTextContents(), ['4', '3', '1'])
  await click('Таблица', page.locator('.qa-tabs'))
  await page.locator('.data-view table').waitFor()
  await click('Словарь данных')
  const entry = page.locator('.dp-entry[data-column="c4"]')
  await click('Карточка столбца channel', entry)
  await entry.getByLabel('Что означает столбец').fill('Тип взаимодействия')
  await click('Сохранить в словаре', entry)
  await entry.getByText('Сохранено на компьютере').waitFor()
  await shot('dictionary')
  await click('Таблица', page.locator('.qa-tabs'))
  await page.locator('.data-view table').waitFor()
  await click('Спросить DAIL')
  await panel.waitFor()
  await click('Как проверить качество данных?', panel)
  assert.equal(await panel.locator('textarea').first().inputValue(), 'Как проверить качество данных?')
  await shot('assistant-panel')
  await click('Свернуть', panel)
  await click('Развернуть помощника')
  assert.equal(await panel.locator('textarea').first().inputValue(), 'Как проверить качество данных?')
  await click('Закрыть помощника', panel)
  await click('Спросить DAIL')
  assert.equal(await panel.locator('textarea').first().inputValue(), 'Как проверить качество данных?')
  await click('Планы и история проверок', panel)
  await click(/^Новая задача/, panel)
  await click('Включить ИИ', panel)
  await panel.getByLabel('Вопрос помощнику').fill('Как проверить channel?')
  await click(/^Что увидит помощник/, panel)
  await click('Показать запрос', panel)
  await click('Заменить названия метками', panel)
  await click('Показать запрос', panel)
  await button('Отправить в Codex', panel).waitFor()
  await panel.getByText('Точный текст запроса').click()
  const prompt = await panel.locator('pre').last().innerText()
  assert.match(prompt, /column_05/)
  assert.doesNotMatch(prompt, /channel|household_key|Касса|0042|\.csv|Тип взаимодействия/)
  await shot('assistant-preview')
  await click('Отменить отправку', panel)
  await click('Закрыть помощника', panel)
  // Only the local history is stubbed here. No test can reach the turn endpoint.
  const history = /\/agent-runs\?task=/
  await page.route(history, (route) =>
    route.fulfill({
      json: {
        limit: 2,
        used: 2,
        runs: [
          {
            id: 'test',
            state: 'done',
            sent: 1,
            purpose: 'explain',
            time: '2026-01-01T10:00:00Z',
            question: 'Как проверить column_05?',
            info: { tokens: 123 },
            stale: false,
            decision: null,
            reply: {
              kind: 'explanation',
              plan: [],
              clarification: '',
              facts: [{ id: 'f1', metric: 'rows', value: 8 }],
              hypotheses: ['Возможны разные написания.'],
              checks: ['Сверить написание column_05.'],
              limitations: ['Нужна проверка.'],
              future: ['Сопоставить с другой таблицей.'],
            },
          },
        ],
      },
    }),
  )
  await click('Спросить DAIL')
  await click('Планы и история проверок', panel)
  await button('Разрешить ещё одно обращение', panel).waitFor()
  const message = await panel.locator('.ai-message').innerText()
  assert.match(message, /Записи · 8/)
  assert.match(message, /Сверить написание channel/)
  assert.doesNotMatch(message, /column_05/)
  assert.match(message, /Возможные объяснения/)
  assert.match(message, /инструмент пока недоступен/)
  assert.equal(await button('Отправить в Codex', panel).count(), 0)
  await click('Закрыть помощника', panel)
  await page.unroute(history)
  await click('Качество данных')
  await page.locator('.dq-item').filter({ hasText: 'Пробелы по краям' }).first().click()
  await click('Спросить DAIL', page.locator('.dq-modal'))
  await panel.waitFor()
  await click('Как это влияет на анализ?', panel)
  assert.match(await panel.locator('.ai-place').innerText(), /channel/)
  await shot('assistant-finding')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await click('Спросить DAIL')
  await panel.waitFor()
  await shot('assistant-mobile')
  await click('Закрыть помощника', panel)
  await page.setViewportSize({ width: 1366, height: 768 })
  await click('Настройки')
  await click('Проверить подключение')
  await button('Подтвердить и отправить один запрос').waitFor()
  await page.locator('.ai-check summary').click()
  const demo = JSON.parse(await page.locator('.ai-check pre').innerText())
  assert.equal(demo.question, 'Как проверить качество данных?')
  assert.equal(demo.columns.length, 5)
  assert.deepEqual(Object.keys(demo).sort(), ['columns', 'question'])
  await shot('codex-check')
  await click('Отмена', page.locator('.ai-check'))
  // Show and cancel a synthetic device prompt. Never open a login page.
  const device = /\/api\/v1\/assistant\/device\/(start|status|cancel)$/
  const attempts = []
  await page.route(device, (route) => {
    const action = route.request().url().split('/').pop()
    attempts.push(action)
    const json =
      action === 'start'
        ? { id: 'a'.repeat(32) }
        : action === 'status'
          ? { state: 'waiting', code: 'TEST-1234' }
          : { state: 'cancelled' }
    return route.fulfill({ json })
  })
  await click('Войти по коду устройства')
  await page.getByText('TEST-1234').waitFor()
  assert.ok(await button('Проверить подключение').isDisabled())
  const cancellation = page.waitForResponse(/\/assistant\/device\/cancel$/)
  await click('Отменить вход')
  await cancellation
  await page.getByText('Вход отменён.').waitFor()
  assert.equal(await page.getByText('TEST-1234').count(), 0)
  assert.equal(attempts.at(-1), 'cancel')
  await page.unroute(device)
  // Replay the pre-fix diagnostic without contacting the account or sending a prompt.
  probe = 'previous-check'
  const result = /\/api\/v1\/assistant\/test\/previous-check$/
  await page.route(result, (route) =>
    route.fulfill({
      json: {
        id: probe,
        state: 'error',
        error: 'isolation',
        sent: 0,
        info: { cli: 'codex-cli 0.180.0-alpha.5.1', durationMs: 844 },
        time: '2026-01-02T10:00:00Z',
      },
    }),
  )
  await click('Отключить ИИ')
  await button('Включить ИИ').waitFor()
  await page.getByText('Вопрос не отправлялся в Codex.').waitFor()
  const checks = page.locator('.ai-check .ai-row')
  assert.match(await checks.filter({ hasText: 'Защита при запуске' }).innerText(), /Не подтверждено/)
  assert.match(await checks.filter({ hasText: 'Вход через ChatGPT' }).innerText(), /Не проверялось/)
  assert.match(await checks.filter({ hasText: 'Лимит доступен' }).innerText(), /Не проверялось/)
  await shot('codex-diagnostic')
  await page.unroute(result)
  assert.deepEqual(blocked, [])
  await page.unroute(pattern, deny)
  await page.unroute(settings)
  await click('Главная')
  assert.equal(await page.locator('.composer textarea').inputValue(), '')
  console.log(
    'Home selection, dictionary, assistant, minimized draft, aliases, finding, mobile & cancelled synthetic test passed. No live calls.',
  )
}
