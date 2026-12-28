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
try {
  await start()
  page = await open()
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
