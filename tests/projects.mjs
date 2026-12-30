import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFile, mkdtemp, mkdir, readFile, realpath, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { quality, qualitySample } from './quality.mjs'
import { versions } from './versions.mjs'
import { study, studyPages } from './study.mjs'
import { assistant } from './assistant.mjs'
import { analysis } from './analysis.mjs'
import { dictionary } from './dictionary.mjs'
import { management } from './management.mjs'
import { checkLayout } from './layout.mjs'
import { analystTools } from './tools.mjs'

const channel = process.env.DAIL_BROWSER || 'chrome'
const snapshots = channel === 'msedge' ? 'projects-edge' : 'projects'
const folder = fileURLToPath(new URL(`../.checks/${snapshots}/`, import.meta.url))
await mkdir(folder, { recursive: true })
const temp = await realpath(tmpdir())
const testDir = await mkdtemp(join(temp, 'dail-e2e-'))
const python = join(
  process.env.LOCALAPPDATA || join(process.env.HOME, '.local', 'share'),
  'DAIL',
  'venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
)
const portFinder = createServer()
portFinder.listen(0, '127.0.0.1')
await once(portFinder, 'listening')
const port = portFinder.address().port
await new Promise((resolve) => portFinder.close(resolve))
const url = `http://127.0.0.1:${port}`
let server
async function start() {
  server = spawn(
    python,
    [
      '-B',
      '-X',
      'utf8',
      '-m',
      'tests.report_server',
      '--port',
      String(port),
      '--data-dir',
      join(testDir, 'Проекты 2026'),
    ],
    { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] },
  )
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) break
    const response = await fetch(url + '/api/v1/health').catch(() => undefined)
    if (response?.ok) return
    await sleep(100)
  }
  throw Error('DAIL did not start')
}
async function stop() {
  if (server && server.exitCode === null) {
    const closed = once(server, 'exit')
    server.kill()
    await closed
  }
}
const browser = await chromium.launch({ channel, headless: true })
const errors = []
async function open() {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    acceptDownloads: true,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7500)
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('request', (req) => {
    if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== url) errors.push('External URL')
  })
  await page.goto(url)
  await page.locator('.landing').waitFor()
  return page
}
let page
const btn = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const click = async (name) => btn(name).click()
const input = () => page.locator('input[type=file]')
async function shot(name) {
  await page.mouse.move(0, 0)
  // Wait for the resize observer and the ensuing paint before taking a full-page screenshot.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  await page.screenshot({ path: join(folder, name + '.png'), fullPage: true, animations: 'disabled' })
  await checkLayout(page, name)
}
const upload = async (name, buffer) => {
  await input().setInputFiles({ name, mimeType: 'text/csv', buffer })
}
const sample = await readFile(new URL('../src/data/coupons_demo.csv', import.meta.url))
async function checkLargeUpload() {
  const file = join(testDir, 'Миллион.csv')
  const header = 'code,channel,note\n'
  const bytes = 100 * 1024 * 1024
  const records = 1_000_000
  const width = Math.floor((bytes - header.length) / records)
  const extra = (bytes - header.length) % records
  const row = (size, code = '0042') => code + ',online,' + 'x'.repeat(size - 13) + '\n'
  await appendFile(file, header)
  for (const [count, line] of [
    [extra, row(width + 1)],
    [records - extra - 1, row(width)],
  ]) {
    for (let i = 0; i < count; i += 10000)
      await appendFile(file, line.repeat(Math.min(10000, count - i)))
  }
  await appendFile(file, row(width, '0099'))
  assert.equal((await stat(file)).size, bytes)
  await click('Добавить данные')
  const start = performance.now()
  await input().setInputFiles(file, { timeout: 60000 })
  await page.locator('.preview table').waitFor({ timeout: 60000 })
  assert.equal(await page.locator('.preview tbody tr').count(), 20)
  const duration = performance.now() - start
  await click('Сохранить таблицу')
  await page.locator('.data-view table').waitFor()
  const pager = page.getByLabel('Страница', { exact: true })
  assert.equal(await pager.getAttribute('max'), '20000')
  await pager.fill('20000')
  await page.keyboard.press('Enter')
  await page.locator('.data-view table').waitFor()
  assert.equal(await page.locator('tbody tr').count(), 50)
  const last = page.locator('tbody tr').last()
  assert.equal((await last.locator('th').textContent()).replace(/\D/g, ''), '1000000')
  assert.equal(await last.locator('td').first().textContent(), '0099')
  await last.scrollIntoViewIfNeeded()
  await shot('large')
  console.log(
    `100 MiB, 1,000,000 rows, 3 fields, preview in ${(duration / 1000).toFixed(2)}s. Page 20,000 OK.`,
  )
  await click('Главная')
  await appendFile(file, ' ')
  await click('Добавить данные')
  await page.locator('.drop-zone small').waitFor()
  await input().setInputFiles(file, { timeout: 60000 })
  assert.match(await page.getByRole('alert').innerText(), /100 МиБ/)
  await click('На главную')
}
async function projectScenarios() {
  await shot('home')
  await click('Справка')
  await page.locator('.help-start').waitFor()
  await shot('help')
  await click('Мои проекты')
  await page.locator('.empty-project').waitFor()
  await click('Главная')
  await click('Новый проект')
  await page.getByLabel('Название проекта').fill('Продажи по месяцам')
  await page.getByLabel('Описание').fill('Январь и февраль. Отдельные таблицы.')
  await shot('new')
  await click('Создать проект')
  await page.locator('.history-list li').first().waitFor()
  await shot('empty')
  await click('Добавить данные')
  await shot('attach')
  await upload('Январь 2026.csv', sample)
  await page.locator('.preview').waitFor()
  assert.equal(await page.locator('.preview tbody tr').count(), 8)
  await shot('preview')
  await click('Сохранить таблицу')
  await page.locator('.data-view table').waitFor()
  assert.equal(await page.locator('tbody tr:nth-child(2) td:nth-child(4)').innerText(), '0042')
  assert.equal(await page.locator('tbody tr:nth-child(4) td:last-child').innerText(), '∅')
  assert.equal(await page.locator('tbody tr:nth-child(5) td:last-child').textContent(), ' Касса ')
  await page.getByLabel('Показать пробелы').check()
  assert.equal(await page.locator('tbody tr:nth-child(5) td:last-child').innerText(), '␣Касса␣')
  await shot('table')
  const question = page.getByLabel('Вопрос по таблице', { exact: true })
  await question.fill('Какие записи повторяются?')
  assert.ok(await page.getByLabel('Показать пробелы').isChecked())
  assert.equal(await page.locator('tbody tr:nth-child(5) td:last-child').innerText(), '␣Касса␣')
  await question.clear()
  assert.equal(await page.getByRole('button', { name: /Сравнить версии/ }).count(), 0)
  assert.equal(await page.locator('.data-view tbody tr:first-child [data-number]').count(), 4)
  await dictionary(page, shot)
  await quality(page, shot)
  await study(page, shot)
  await click(/^Обзор проекта/)
  await click('Добавить данные')
  await upload('Ошибка.csv', Buffer.from('a,b\n1'))
  assert.match(await page.getByRole('alert').innerText(), /Запись № 1/)
  await shot('bad')
  await upload(
    'Февраль.csv',
    Buffer.from(
      'code;comment\r\n' +
        Array.from({ length: 125 }, (_, i) => `${i + 1};"Тест; ${i + 1}"`).join('\r\n'),
    ),
  )
  await page.locator('.preview').waitFor()
  assert.equal(await page.locator('.preview tbody tr').count(), 20)
  await page.setViewportSize({ width: 320, height: 670 })
  await shot('preview-mobile')
  await click('Сохранить таблицу')
  await page.locator('.data-view table').waitFor()
  await shot('pager-mobile')
  await page.setViewportSize({ width: 1366, height: 768 })
  await click('Следующая страница')
  await page.locator('.data-view table').waitFor()
  assert.equal(await page.locator('tbody tr th').first().textContent(), '51')
  await page.getByLabel('Страница', { exact: true }).fill('3')
  await page.keyboard.press('Enter')
  await page.locator('.data-view table').waitFor()
  assert.equal(await page.locator('tbody tr').count(), 25)
  assert.equal(await page.locator('tbody tr th').last().textContent(), '125')
  await studyPages(page, shot)
  await click(/^Обзор проекта/)
  await page.locator('.dataset-list').waitFor()
  assert.equal(await page.locator('.dataset-entry').count(), 2)
  await page.locator('.history-list li').nth(2).waitFor()
  assert.equal(await page.locator('.history-list li').count(), 3)
  await shot('overview')
  const historyFilter = page.getByLabel('История по таблице')
  await historyFilter.selectOption({ index: 2 })
  await page.locator('.history-list li').first().waitFor()
  assert.equal(await page.locator('.history-list li').count(), 1)
  assert.match(await page.locator('.history-list li').textContent(), /Январь/)
  await historyFilter.selectOption({ index: 0 })
  await page.locator('.history-list li').nth(2).waitFor()
  await click('Тёмная')
  await click('EN')
  await shot('overview-dark')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('overview-mobile')
  await click(/^Январь 2026\.csv/)
  await page.locator('.data-view table').waitFor()
  await shot('table-mobile')
  await page.context().close()
  await stop()
  await start()
  page = await open()
  await click(/Продажи по месяцам/)
  await page.locator('.dataset-list').waitFor()
  assert.match(await page.locator('.project-description').textContent(), /Отдельные таблицы/)
  assert.equal(await page.locator('.dataset-entry').count(), 2)
  await click(/^Январь 2026\.csv/)
  await page.locator('.data-view table').waitFor()
  await quality(page, shot, true)
  const pending = page.waitForEvent('download')
  await page.getByRole('link', { name: /Скачать оригинал/ }).click()
  const download = await pending
  assert.equal(download.suggestedFilename(), 'Январь 2026.csv')
  assert.deepEqual(await readFile(await download.path()), sample)
  await page.locator('.table-select select').selectOption({ index: 0 })
  await page.locator('.pager').waitFor()
  await click('Главная')
  await click('Добавить данные')
  const cp = Buffer.from([
    0xca, 0xee, 0xe4, 59, 0xc8, 0xec, 0xff, 10, 48, 48, 55, 59, 0xc0, 0xed, 0xed, 0xe0,
  ])
  await upload('Справочник.csv', cp)
  assert.match(await page.getByRole('alert').innerText(), /кодировк/)
  await page.getByLabel('Кодировка').selectOption('windows-1251')
  await page.locator('.preview table').waitFor()
  assert.match(await page.locator('.preview').innerText(), /Анна/)
  await page.getByLabel('Разделитель').selectOption(',')
  await page.getByLabel(/Подтверждаю/).waitFor()
  assert.ok(await btn('Сохранить таблицу').isDisabled())
  await page.getByLabel('Разделитель').selectOption(';')
  await page.locator('.preview table').waitFor()
  assert.equal(await page.locator('.preview tbody tr td').count(), 2)
  await shot('file-first')
  await page.getByLabel('Название проекта').fill('Справочник')
  await click('Сохранить таблицу')
  await page.locator('.data-view table').waitFor()
  await click('Главная')
  await shot('home-saved')
  await page.setViewportSize({ width: 320, height: 640 })
  await shot('home-saved-mobile')
  await page.setViewportSize({ width: 1366, height: 768 })
  await click('Добавить данные')
  await upload('Один столбец.csv', Buffer.from('Code\n001\n002'))
  await page.locator('.preview').waitFor()
  assert.ok(await btn('Сохранить таблицу').isDisabled())
  await page.getByLabel(/Подтверждаю/).check()
  await page.getByLabel('Куда сохранить').selectOption({ label: 'Справочник' })
  await click('Сохранить таблицу')
  await page.locator('.data-view table').waitFor()
  await click('Проекты')
  await page.locator('.project-items .entry').first().waitFor()
  assert.equal(await page.locator('.project-items .entry').count(), 2)
  await shot('projects')
  await click('Главная')
  await click('Добавить данные')
  await upload('Лишний.csv', sample)
  await page.locator('.preview').waitFor()
  await click('Отмена')
  await page.locator('.landing').waitFor()
  await qualitySample(page, shot)
  await versions(page, shot, sample)
  await assistant(page, shot)
  await analysis(page, shot)
  await checkAmounts()
  await management(page, shot)
  await checkBatchImport()
  await checkDelayedSaves()
  await checkPartialBatch()
  await checkDrafts()
  if (process.argv.includes('--large')) await checkLargeUpload()
  await click('Взять пример')
  await click('Быстрый ответ')
  await click('Получить ответ')
  await page.locator('.chart').waitFor()
  assert.deepEqual(await page.locator('.bar-row b').allTextContents(), ['4', '3', '1'])
  assert.deepEqual(errors, [])
  console.log(
    'Both entry points, multi-table projects, encoding, errors, pagination, restart, exact download, cancel and demo passed.',
  )
}
try {
  await start()
  page = await open()
  if (!process.argv.includes('--tools-only')) await projectScenarios()
  await analystTools(page, shot)
  assert.deepEqual(errors, [])
} catch (error) {
  if (page && !page.isClosed()) {
    console.log((await page.locator('body').innerText()).slice(0, 1300), errors)
    await page.screenshot({ path: join(folder, 'failure.png'), fullPage: true })
  }
  throw error
} finally {
  await browser.close()
  await stop()
  if (dirname(await realpath(testDir)) === temp && basename(testDir).startsWith('dail-e2e-'))
    await rm(testDir, { recursive: true, maxRetries: 3 })
}
async function checkBatchImport() {
  const project = 'Заказы и платежи одним импортом'
  const csv = (name, data) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(data) })
  const files = [
    csv('Заказы.csv', 'order_id,city\n001,Омск\n002,Казань\n'),
    csv('Сбой.csv', 'order_id,amount\n001\n'),
    csv('Платежи.csv', 'order_id;amount;currency\n001;25;RUB\n'),
  ]
  const confirmations = []
  const observe = (request) => {
    if (request.method() === 'POST' && /\/imports\/[^/]+\/confirm$/.test(request.url()))
      confirmations.push(request.postDataJSON())
  }
  page.on('request', observe)
  try {
    await click('Добавить данные')
    await input().setInputFiles(files)
    await page.getByText(/Файлов проверено\s*·\s*3 \/ 3/).waitFor()
    await page.getByLabel('Название проекта').fill(project)
    const items = page.locator('.batch-files button')
    const save = btn(/^Сохранить таблицы/)
    const separator = page.getByLabel('Разделитель')
    const preview = page.locator('.preview tbody td')
    assert.equal(await items.count(), 3)
    assert.ok(await save.isDisabled())
    assert.match(await separator.locator('option:checked').innerText(), /Запятая/)
    assert.deepEqual(await preview.allTextContents(), ['001', 'Омск', '002', 'Казань'])
    await items.filter({ hasText: 'Платежи.csv' }).click()
    assert.match(await separator.locator('option:checked').innerText(), /Точка с запятой/)
    assert.deepEqual(await preview.allTextContents(), ['001', '25', 'RUB'])
    const broken = items.filter({ hasText: 'Сбой.csv' })
    assert.match(await broken.innerText(), /Ошибка чтения/)
    await page.setViewportSize({ width: 320, height: 710 })
    await click('Перейти к файлу')
    assert.equal(await broken.getAttribute('aria-pressed'), 'true')
    assert.match(await page.getByRole('alert').innerText(), /Запись № 1/)
    assert.equal(await preview.count(), 0)
    await shot('batch-import-error')
    await page.setViewportSize({ width: 1366, height: 768 })
    await click('Убрать из списка')
    await broken.waitFor({ state: 'detached' })
    assert.equal(await broken.count(), 0)
    assert.equal(await items.count(), 2)
    assert.ok(await save.isEnabled())
    // A one-column reading of one file must require consent for that file only.
    await items.filter({ hasText: 'Платежи.csv' }).click()
    await separator.selectOption(',')
    const oneColumn = page.getByLabel(/Подтверждаю/)
    await oneColumn.waitFor()
    assert.ok(await save.isDisabled())
    await items.filter({ hasText: 'Заказы.csv' }).click()
    await click('Перейти к файлу')
    await oneColumn.waitFor()
    await oneColumn.check()
    assert.ok(await save.isEnabled())
    await separator.selectOption('auto')
    await preview.nth(2).waitFor()
    assert.equal(await oneColumn.count(), 0)
    assert.deepEqual(await preview.allTextContents(), ['001', '25', 'RUB'])
    await items.filter({ hasText: 'Заказы.csv' }).click()
    assert.deepEqual(await preview.allTextContents(), ['001', 'Омск', '002', 'Казань'])
    assert.equal(confirmations.length, 0)
    await shot('batch-import-ready')
    await save.click()
    await page.getByRole('heading', { name: project, exact: true }).waitFor()
    const projectId = new URL(page.url()).hash.split('/')[1]
    assert.equal(confirmations.length, 2)
    assert.equal(confirmations[0].name, project)
    assert.equal(confirmations[1].projectId, projectId)
    assert.equal(confirmations[1].oneColumn, false)
    await page.reload()
    await page.getByRole('heading', { name: project, exact: true }).waitFor()
    const entries = page.locator('.dataset-list .dataset-entry')
    assert.equal(await entries.count(), 2)
    assert.match(
      await entries.filter({ hasText: 'Заказы.csv' }).innerText(),
      /Строк\s+2 · Столбцов\s+2/,
    )
    assert.match(
      await entries.filter({ hasText: 'Платежи.csv' }).innerText(),
      /Строк\s+1 · Столбцов\s+3/,
    )
    await click('Главная')
    await page.locator('.landing').waitFor()
  } finally {
    page.off('request', observe)
  }
}
// Delay the response only. Every write is performed by the real local service.
async function delayedSave(match, submit, whileWaiting) {
  const gate = Promise.withResolvers()
  const sent = page.waitForRequest((req) => req.method() === 'POST' && match.test(req.url()))
  const handler = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const response = await route.fetch()
    await gate.promise
    await route.fulfill({ response })
  }
  await page.route(match, handler)
  try {
    await click(submit)
    await sent
    await whileWaiting()
    const updated = page.waitForResponse(
      (res) => res.request().method() === 'GET' && res.url().endsWith('/api/v1/projects'),
    )
    gate.resolve()
    await updated
  } finally {
    gate.resolve()
    await page.unroute(match, handler)
  }
}

async function checkDelayedSaves() {
  const name = page.getByLabel('Название проекта')
  const create = 'Новый проект с задержкой'
  await click('Новый проект')
  await name.fill(create)
  await delayedSave(/\/api\/v1\/projects$/, 'Создать проект', async () => {
    assert.ok(await name.isDisabled())
    assert.ok(await btn('Отмена').isDisabled())
    await click('Главная')
    await page.locator('.landing').waitFor()
  })
  await page.locator('.landing .entry').filter({ hasText: create }).waitFor()

  await click('Добавить данные')
  await upload('Первый.csv', sample)
  await delayedSave(/\/confirm$/, 'Сохранить таблицу', async () => {
    assert.ok(await name.isDisabled())
    assert.ok(await page.getByLabel('Куда сохранить').isDisabled())
    await click('Главная')
    await click('Добавить данные')
    await upload('Второй.csv', sample)
    await name.waitFor()
  })
  assert.equal(await name.inputValue(), 'Второй')
  await click('Отмена')
  await click('Добавить данные')
  const project = 'Пакет с задержкой'
  await input().setInputFiles(
    ['Один.csv', 'Два.csv'].map((name) => ({ name, mimeType: 'text/csv', buffer: sample })),
  )
  await name.fill(project)
  await delayedSave(/\/confirm$/, /^Сохранить таблицы/, async () => {
    assert.ok(await name.isDisabled())
    await click('Проекты')
    await page.locator('.project-items .entry').first().waitFor()
  })
  const entry = page.locator('.project-items .entry').filter({ hasText: project })
  await entry.waitFor()
  assert.match(await entry.innerText(), /Таблиц · 1/)
  await click('Главная')
}

async function checkPartialBatch() {
  const project = 'Повторная попытка'
  const match = /\/confirm$/
  const confirmed = []
  const interrupt = async (route) => {
    confirmed.push(route.request().url())
    if (confirmed.length === 2) return route.fulfill({ status: 503, json: { code: 'storage' } })
    await route.continue()
  }
  await page.route(match, interrupt)
  try {
    await click('Добавить данные')
    await input().setInputFiles(
      ['100', '200'].map((value) => ({
        name: 'Продажи.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Месяц,Итог\nИюль,' + value + '\n'),
      })),
    )
    await page.getByLabel('Название проекта').fill(project)
    await click(/^Сохранить таблицы/)
    await page.getByRole('alert').waitFor()
    assert.match(await page.locator('.save-area').innerText(), /Сохранено · 1 \/ 2/)
    await click(/^Сохранить таблицы · 1/)
    await page.getByRole('heading', { name: project, exact: true }).waitFor()
    assert.equal(confirmed.length, 3)
    assert.equal(confirmed[1], confirmed[2])
    assert.notEqual(confirmed[0], confirmed[1])
  } finally {
    await page.unroute(match, interrupt)
  }
  const names = ['1. Продажи.csv', '2. Продажи.csv']
  assert.deepEqual(await page.locator('.dataset-list .dataset-entry b').allTextContents(), names)
  await click('Удалить таблицу ' + names[1])
  assert.equal(await page.locator('.pm-target strong').innerText(), names[1])
  await click('Отмена')
  await page.locator('.dataset-entry').nth(1).click()
  await page.locator('.data-view table').waitFor()
  assert.equal(await page.locator('.project-head h1').innerText(), names[1])
  await click('Словарь данных')
  await page.locator('.qa-head select').waitFor()
  assert.deepEqual(
    await page.locator('.qa-head select option').allTextContents(),
    names.map((name) => name + ' · V1'),
  )
  await click('Главная')
  console.log(
    'Late confirmations, interrupted batch retry and distinguishing duplicate filenames passed.',
  )
}
async function checkDrafts() {
  // The delayed save left a complete second preview and exactly one committed table.
  await page.context().close()
  await stop()
  await start()
  page = await open()
  const pending = page.locator('.import-draft').filter({ hasText: 'Пакет с задержкой' })
  await pending.waitFor()
  assert.match(await pending.innerText(), /В проекте 1.*В черновике 1/)
  await page.setViewportSize({ width: 320, height: 710 })
  await shot('drafts-mobile')
  await pending.getByRole('button', { name: 'Продолжить загрузку' }).click()
  await page.locator('.batch-files').waitFor()
  assert.match(await page.locator('.save-area').innerText(), /Сохранено · 1 \/ 2/)
  await page.setViewportSize({ width: 1366, height: 768 })
  await click(/^Сохранить таблицы · 1/)
  await page.locator('.dataset-list').waitFor()
  assert.equal(await page.locator('.dataset-entry').count(), 2)
  await click('Главная')
  await click('Добавить данные')
  await input().setInputFiles([
    { name: 'Готовый.csv', mimeType: 'text/csv', buffer: sample },
    { name: 'Повторить.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1\n') },
  ])
  await page.getByText(/Файлов проверено\s*·\s*2 \/ 2/).waitFor()
  const settings = page.waitForResponse(/import-drafts\/[^/]+\/settings$/)
  await page.getByLabel('Название проекта').fill('Отложенная загрузка')
  await settings
  await click('Продолжить позже')
  const draft = page.locator('.import-draft').filter({ hasText: 'Отложенная загрузка' })
  await draft.waitFor()
  await draft.getByRole('button', { name: 'Продолжить загрузку' }).click()
  await page.locator('.batch-files').waitFor()
  assert.equal(await page.getByLabel('Название проекта').inputValue(), 'Отложенная загрузка')
  await click('Перейти к файлу')
  await upload('Повторить.csv', sample)
  await page.locator('.preview table').waitFor()
  assert.ok(await btn(/^Сохранить таблицы/).isEnabled())
  await click('Продолжить позже')
  await draft.getByRole('button', { name: 'Удалить черновик' }).click()
  await draft.getByRole('button', { name: 'Да, удалить' }).click()
  await draft.waitFor({ state: 'detached' })
  await click('Главная')
  assert.deepEqual(await (await page.request.get(url + '/api/v1/import-drafts')).json(), [])
  console.log('Draft restart, partial save, missing upload, cancellation and mobile layout passed.')
}

async function checkAmounts() {
  const project = 'Сводный отчёт о продажах и возвратах за ' + '2026'.repeat(12)
  const source = 'Показатели_' + 'выручка'.repeat(10) + '.csv'
  const group = 'Восток'.repeat(12)
  await click('Добавить данные')
  await upload(
    source,
    Buffer.from(
      'Регион;Выручка;Код\n' + group + ';9876543210,75;0001\nЗапад;-1345678901,25;0070\nЮг;0;0042\n',
    ),
  )
  await page.getByLabel('Название проекта').fill(project)
  await click('Сохранить таблицу')
  await page.locator('.data-view table').waitFor()
  await click(/^Обзор проекта/)
  await btn('Анализ таблицы ' + source).waitFor()
  await page.setViewportSize({ width: 320, height: 710 })
  await shot('long-project')
  await click('Анализ таблицы ' + source)
  await click('Ручной расчёт')
  const field = page.locator('.qa-compose textarea')
  await field.fill('Сумма выручки по регионам')
  await field.press('Enter')
  const total = page.locator('.qa-total')
  await total.waitFor()
  assert.equal((await total.innerText()).replace(/\s/g, ''), '8530864309,5')
  assert.deepEqual(
    (await page.locator('.qa-bars button b').allTextContents()).map((n) => n.replace(/\s/g, '')),
    ['9876543210,75', '0', '-1345678901,25'],
  )
  await shot('long-amounts-mobile')
  await page.setViewportSize({ width: 1366, height: 768 })
  await shot('long-amounts')
  await click('Главная')
}
