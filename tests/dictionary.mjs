import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse } from 'csv-parse/sync'

// Start on the 8-row coupon CSV. Only a local profile and one manual dictionary edit.
export async function dictionary(page, shot) {
  const size = page.viewportSize()
  const click = (name, where = page) => where.getByRole('button', { name, exact: true }).click()
  const tabs = page.locator('.qa-tabs')
  const campaign = page.locator('.dp-entry[data-column="c3"]')
  const description = campaign.getByLabel('Что означает столбец')
  const local = 'Изучить на компьютере'
  const edit = 'Карточка столбца campaign'
  const blocked = []
  const ai = /\/(?:agent-runs|assistant\/test)$/
  const deny = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    blocked.push(route.request().url())
    await route.abort()
  }
  await page.route(ai, deny)
  await click('Словарь данных', tabs)
  await campaign.waitFor()
  await click(local)
  await page.locator('.dp-grain').waitFor()
  // One empty cell among 8 × 5. The padded « Касса » is still a distinct raw value.
  const metrics = await page.locator('.dp-metrics dd').allTextContents()
  assert.deepEqual(metrics, ['8', '5', '1', '97,5%'])
  assert.deepEqual(await page.locator('.dp-distinct b').allTextContents(), ['7', '5', '7', '2', '3'])
  assert.deepEqual(await page.locator('.dp-missing b').allTextContents(), ['0', '0', '0', '0', '1'])
  await shot('dictionary-profile')
  await click(edit)
  assert.ok((await description.inputValue()).length > 0)
  assert.equal(await campaign.getByRole('checkbox').isChecked(), false)
  const custom = 'Код рекламной кампании'
  await description.fill(custom)
  const search = page.getByRole('searchbox')
  await search.fill('channel')
  assert.equal(await campaign.isVisible(), false)
  await search.clear()
  assert.equal(await description.inputValue(), custom)
  await click('Сохранить в словаре', campaign)
  await campaign.getByText('Сохранено на компьютере').waitFor()
  await search.fill('channel')
  const csv = page.waitForEvent('download')
  await click('Скачать словарь CSV')
  const exported = parse(await readFile(await (await csv).path()), { bom: true, delimiter: ';' })
  assert.equal(exported.length, 6)
  assert.equal(exported[4][2], 'campaign')
  assert.deepEqual(exported[4].slice(4, 8), [custom, 'Сохранено', '0', '2'])
  await search.clear()
  await page.setViewportSize({ width: 320, height: 710 })
  await shot('dictionary-profile-mobile')
  await page.setViewportSize(size)
  await click('Таблица', tabs)
  await page.locator('.data-view table').waitFor()
  await click('Словарь данных', tabs)
  await page.locator('.dp-grain').waitFor()
  await click(edit)
  assert.equal(await description.inputValue(), custom)
  assert.equal(await campaign.getByRole('checkbox').isChecked(), false)
  await click('Таблица', tabs)
  await page.locator('.data-view table').waitFor()
  await page.unroute(ai, deny)
  assert.deepEqual(blocked, [])
  console.log(
    'Dictionary profile, raw distinct counts, local descriptions, drafts and reopening passed.',
  )
}
