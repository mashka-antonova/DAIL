import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { checkLayout } from './layout.mjs'

const folder = new URL('../.checks/', import.meta.url)
const url = new URL('../dist/index.html', import.meta.url).href
await mkdir(folder, { recursive: true })
const file = (name) => fileURLToPath(new URL(name, folder))
const browser = await chromium.launch({
  channel: process.env.DAIL_BROWSER || 'chrome',
  headless: true,
  // Keep the mock and app on the same rasterizer for byte-for-byte canvas comparisons.
  args: ['--disable-accelerated-2d-canvas'],
})
const errors = []
async function open(width = 1366, height = 768) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 2,
    acceptDownloads: true,
  })
  page.setDefaultTimeout(4500)
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push('Unexpected request ' + req.url())
  })
  await page.goto(url)
  await page.locator('.landing').waitFor()
  return page
}
const btn = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const click = (page, name) => btn(page, name).click()
const checkText = async (target, re) => assert.match(await target.innerText(), re)
const keyboard = async (page, name, key = 'Enter') => {
  const button = btn(page, name)
  await button.focus()
  await page.keyboard.press(key)
}
async function screenshot(page, name) {
  await page.mouse.move(0, 0)
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  await page.screenshot({
    path: file(name + '.png'),
    scale: 'css',
    fullPage: true,
    animations: 'disabled',
  })
  await checkLayout(page, name)
}
const runs = async (page) =>
  Number((await page.locator('.study-meta button').innerText()).match(/\d+$/)[0])
const bars = async (page) =>
  page
    .locator('.chart')
    .evaluateAll((figures) =>
      figures.map((figure) =>
        Array.from(figure.querySelectorAll('button b'), (b) => Number(b.innerText)),
      ),
    )
const rows = async (page, ids) => {
  const table = page.locator('dialog.rows')
  await table.waitFor()
  assert.deepEqual(await table.locator('tbody td:first-child').allTextContents(), ids.map(String))
}
const escape = (page) => page.keyboard.press('Escape')

async function waitForLandscape(page) {
  // checkLayout restores the viewport after testing other widths. The CSS box
  // changes before ResizeObserver redraws the canvas at the new pixel size.
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.mountains')
    return (
      canvas.clientWidth > 0 &&
      canvas.clientHeight > 0 &&
      canvas.width === canvas.clientWidth * devicePixelRatio &&
      canvas.height === canvas.clientHeight * devicePixelRatio
    )
  })
}

async function compareHomeScreenshot(page, mock, dark) {
  const name = dark ? 'dark' : 'light'
  const approved = await readFile(new URL(`../DAIL-${name}.webp`, import.meta.url))
  await mock.mouse.move(0, 0)
  const shots = await Promise.all(
    [page, mock].map((p) => p.screenshot({ scale: 'device', animations: 'disabled' })),
  )
  // Compare at the gallery's CSS width regardless of pixel density. The WebP
  // includes a live project list, so keep just the heading, landscape and input.
  const [live, control] = await page.evaluate(
    async (images) => {
      const data = await Promise.all(
        images.map(async (src) => {
          const img = new Image()
          img.src = src
          await img.decode()
          const canvas = document.createElement('canvas')
          canvas.width = 1536
          canvas.height = Math.round((img.height * canvas.width) / img.width)
          const ctx = canvas.getContext('2d')
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
          return ctx.getImageData(221, 52, 1315, 400).data
        }),
      )
      return data.slice(1).map((rendered) => {
        let close = 0
        for (let i = 0; i < data[0].length; i += 4) {
          if (
            Math.abs(data[0][i] - rendered[i]) <= 8 &&
            Math.abs(data[0][i + 1] - rendered[i + 1]) <= 8 &&
            Math.abs(data[0][i + 2] - rendered[i + 2]) <= 8
          )
            close++
        }
        return (4 * close) / data[0].length
      })
    },
    [
      'data:image/webp;base64,' + approved.toString('base64'),
      ...shots.map((shot) => 'data:image/png;base64,' + shot.toString('base64')),
    ],
  )
  console.log(
    `DAIL-${name}.webp · hero and composer · app ${(100 * live).toFixed(2)}%, original HTML ${(100 * control).toFixed(2)}% within 8/255 per RGB channel`,
  )
  // Subpixel font and mesh rasterization differs between rendering engines.
  // Use the approved HTML rendered in the same browser as the control.
  assert.ok(control > 0.75, 'Reference image no longer aligns with the approved HTML')
  assert.ok(live >= control - 0.001)
}

async function homeChecks() {
  const page = await open(1024)
  const sample = await readFile(new URL('../work/dail-start.html', import.meta.url), 'utf8')
  const mock = await browser.newPage({ deviceScaleFactor: 2 })
  const metrics = (frame) =>
    frame.evaluate(() => {
      const selectors = [
        '.signature',
        '.places',
        '.toolbar',
        '.hero h1',
        '.mountains',
        '.composer',
        '.modes',
        'textarea',
        '.controls',
        '.primary',
        '.listtitle',
        '.thumb',
      ]
      const rects = selectors.map((s) => {
        const { x, y, width, height } = document.querySelector(s).getBoundingClientRect()
        return [s, x, y, width, height]
      })
      return { rects, painting: document.querySelector('.mountains').toDataURL() }
    })
  for (const [width, height] of [
    [1024, 768],
    [1366, 768],
    [1440, 900],
    [1536, 788],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height })
    await mock.setViewportSize({ width, height })
    await mock.setContent(
      '<!doctype html><meta charset="utf-8"><body style="margin:0">' + sample + '</body>',
    )
    for (const dark of [false, true]) {
      await click(page, dark ? 'Тёмная' : 'Светлая')
      if (dark) await mock.locator('[data-go="dark"]').click()
      const name = (dark ? 'dark-' : 'light-') + width
      await screenshot(page, name)
      await Promise.all([waitForLandscape(page), waitForLandscape(mock)])
      if (width === 1536) await compareHomeScreenshot(page, mock, dark)
      const ref = await metrics(mock)
      const live = await metrics(page)
      const diff = live.rects.filter(([selector, ...vals], i) =>
        vals.some((v, j) => Math.abs(v - ref.rects[i][j + 1]) > 1),
      )
      console.log(
        name,
        'layout differences >1px:',
        JSON.stringify(diff),
        'canvas matches:',
        ref.painting === live.painting,
      )
      if (width >= 1024) assert.deepEqual(diff, [])
      assert.ok(ref.painting === live.painting, 'Landscape differs from approved HTML')
      assert.equal(await page.locator('.entry').count(), 1)
    }
  }
  await click(page, 'EN')
  await screenshot(page, 'home-en-320')
  await click(page, 'Menu')
  await click(page, 'Projects')
  await checkText(page.locator('.more'), /Coupon performance/)
  await mock.close()
  await page.close()
}
async function research() {
  const page = await open()
  const q = page.getByRole('textbox')
  await q.fill('Какая кампания самая успешная?')
  await click(page, 'Добавить данные')
  await click(page, /coupons_demo.csv/)
  await click(page, 'Составить план')
  await checkText(page.getByRole('alert'), /только на вопрос/)
  assert.equal(await page.locator('.chart').count(), 0)
  await click(page, 'Вернуться к примеру')
  const original = await q.inputValue()
  await click(page, 'EN')
  await click(page, 'RU')
  assert.equal(await q.inputValue(), original)
  await q.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  assert.equal(
    await page
      .locator(':focus')
      .innerText()
      .then((s) => s.includes('Составить план')),
    true,
  )
  await page.keyboard.press('Enter')
  assert.equal(await runs(page), 0)
  await screenshot(page, 'plan')
  await click(page, /Качество Запланирован/)
  await checkText(page.locator('.notice'), /Данные/)
  await click(page, /Перейти · Данные/)
  await keyboard(page, 'Запустить этап', 'Space')
  assert.equal(await runs(page), 1)
  await checkText(page.locator('.stage'), /0042/)
  await screenshot(page, 'data')
  await click(page, 'Далее · Качество')
  await click(page, 'Запустить этап')
  await screenshot(page, 'quality')
  for (const [name, ids] of [
    [/Полные совпадения/, [2, 3]],
    [/Пропуски/, [4]],
    [/Крайние пробелы/, [5]],
  ]) {
    await keyboard(page, name)
    await rows(page, ids)
    if (ids[0] === 5) await checkText(page.locator('dialog'), /␣Касса␣/)
    await escape(page)
  }
  await click(page, 'Быстрый ответ')
  await checkText(page.locator('.paper'), /Завершить расчёт/)
  assert.equal(await runs(page), 2)
  await click(page, 'Тёмная')
  await click(page, 'EN')
  await screenshot(page, 'partial-en')
  await click(page, 'Research')
  await checkText(page.locator('.stage h2'), /Quality/)
  assert.equal(await runs(page), 2)
  await click(page, 'RU')
  await page.setViewportSize({ width: 1024, height: 540 })
  await page.evaluate(() => window.scrollTo(0, 120))
  const prior = await page.evaluate(() => window.scrollY)
  await keyboard(page, 'Протокол этапа')
  await checkText(page.locator('dialog'), /auditRows/)
  await screenshot(page, 'quality-protocol')
  const pending = page.waitForEvent('download')
  await click(page, 'Скачать Markdown')
  const download = await pending
  assert.equal(download.suggestedFilename(), 'DAIL-quality-v1-run-002.ru.md')
  await download.saveAs(file(download.suggestedFilename()))
  const md = await readFile(file(download.suggestedFilename()), 'utf8')
  for (const s of [
    'auditRows',
    '␣Касса␣',
    '0042',
    '№ 2, 3',
    '12,5',
    'V1',
    'Проверены все поля',
    'Крайние пробелы',
  ])
    assert.ok(md.includes(s), s)
  assert.doesNotMatch(md, /python|sql/i)
  await click(page, 'К этапу')
  assert.equal(await page.evaluate(() => window.scrollY), prior)
  assert.ok((await page.locator(':focus').innerText()).includes('Протокол этапа'))
  assert.equal(await runs(page), 2)
  await page.setViewportSize({ width: 1366, height: 768 })
  await click(page, 'Далее · Подготовка')
  await click(page, 'Запустить этап')
  await checkText(page.locator('.stage'), /␣Касса␣/)
  await screenshot(page, 'prepare')
  await click(page, 'Далее · Сравнение')
  await click(page, 'Запустить этап')
  assert.deepEqual(await bars(page), [[4, 3, 1]])
  await click(page, 'Протокол этапа')
  const pendingComparison = page.waitForEvent('download')
  await click(page, 'Скачать Markdown')
  const comparison = await pendingComparison
  await comparison.saveAs(file(comparison.suggestedFilename()))
  const text = await readFile(file(comparison.suggestedFilename()), 'utf8')
  assert.match(text, /groupChannels/)
  assert.match(text, /Касса \| 4 \| № 1, 5, 6, 8/)
  await escape(page)
  await click(page, /^Касса 4/)
  await rows(page, [1, 5, 6, 8])
  await screenshot(page, 'records')
  await escape(page)
  await click(page, /Что изменится без повторов/)
  await click(page, 'Добавить проверку')
  assert.equal(await runs(page), 4)
  await click(page, 'Далее · Без повторов')
  await click(page, 'Запустить этап')
  assert.deepEqual(await bars(page), [
    [4, 3, 1],
    [4, 2, 1],
  ])
  await screenshot(page, 'extra')
  await click(page, 'К основному расчёту')
  assert.deepEqual(await bars(page), [[4, 3, 1]])
  await click(page, 'Изменить план')
  await click(page, 'Убрать проверку')
  await click(page, 'Далее · Выводы')
  await click(page, 'Запустить этап')
  assert.equal(await runs(page), 6)
  await click(page, 'Открыть быстрый ответ')
  await checkText(page.locator('.answer'), /ничья 4 к 4/)
  await page.reload()
  await checkText(page.locator('.answer'), /ничья 4 к 4/)
  assert.equal(await page.locator('.shell').getAttribute('data-dark'), 'true')
  await click(page, 'Главная')
  await click(page, /Эффективность купонов/)
  assert.equal(await runs(page), 6)
  await click(page, 'Открыть исследование')
  await click(page, /Подготовка Готов/)
  await click(page, 'Оставить как в файле')
  assert.equal(await page.locator('.steps .stale').count(), 3)
  await click(page, 'Быстрый ответ')
  assert.equal(await page.locator('.chart').count(), 0)
  await click(page, 'Завершить расчёт')
  assert.equal(await runs(page), 9)
  assert.deepEqual(await bars(page), [[3, 3, 1, 1]])
  await click(page, /История/)
  await click(page, /№ 4 Сравнение/)
  await checkText(page.locator('dialog'), /№ 1, 5, 6, 8/)
  await click(page, 'К истории')
  await escape(page)
  await click(page, 'Настройки')
  await click(page, 'Сбросить пример')
  await click(page, 'Отмена')
  await click(page, 'Вернуться к примеру')
  assert.equal(await runs(page), 9)
  await click(page, 'Настройки')
  await click(page, 'Сбросить пример')
  await click(page.locator('dialog'), 'Сбросить пример')
  assert.equal(await q.inputValue(), '')
  await click(page, 'Купоны')
  assert.equal(await runs(page), 0)
  await page.close()
  console.log('Research, documents, history, persistence, method changes, reset and keyboard passed.')
}
async function quick() {
  const page = await open(1024)
  await click(page, 'Быстрый ответ')
  await keyboard(page, 'Взять пример')
  await click(page, 'Получить ответ')
  assert.deepEqual(await bars(page), [[4, 3, 1]])
  assert.equal(await runs(page), 5)
  await screenshot(page, 'answer')
  await keyboard(page, /Строка № 4/)
  await rows(page, [4])
  await checkText(page.locator('dialog'), /0009/)
  await escape(page)
  await click(page, 'Открыть исследование')
  assert.equal(await page.locator('.steps .done').count(), 5)
  await click(page, 'Быстрый ответ')
  await click(page, 'Как получен ответ')
  await checkText(page.locator('.stage h2'), /Сравнение/)
  await click(page, 'EN')
  await click(page, 'Dark')
  await click(page, 'Quick answer')
  await checkText(page.locator('.answer'), /4–4 tie/)
  await screenshot(page, 'answer-en')
  await page.setViewportSize({ width: 390, height: 844 })
  await screenshot(page, 'answer-mobile')
  await click(page, 'View quality check')
  await screenshot(page, 'quality-mobile')
  await click(page, 'Plan')
  await click(page, /Data Complete/)
  await screenshot(page, 'data-mobile')
  await click(page, 'Step report')
  await screenshot(page, 'report-mobile')
  await escape(page)
  await click(page, 'Quick answer')
  await click(page, /^Online 3/)
  await rows(page, [2, 3, 7])
  await screenshot(page, 'rows-mobile')
  await escape(page)
  await page.reload()
  await checkText(page.locator('.answer'), /Checkout appears more often/)
  assert.equal(await runs(page), 5)
  await page.close()
  console.log('Quick answer, drill-down, English, both themes and narrow layouts passed.')
}
try {
  await homeChecks()
  await research()
  await quick()
  assert.deepEqual(errors, [])
  console.log('No external requests or browser errors.')
} catch (error) {
  for (const ctx of browser.contexts())
    for (const page of ctx.pages()) {
      await page.screenshot({ path: file('failed.png'), scale: 'css', fullPage: true })
      console.log((await page.locator('body').innerText()).slice(0, 1500))
    }
  console.error(errors)
  throw error
} finally {
  await browser.close()
}
