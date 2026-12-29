import type { Page } from '@playwright/test'
import { BRIDGE_HEADERS, DESKTOP, openApp, settle, type AppOptions } from './app.ts'
import { expect, test } from './test.ts'
import { torrentFiles } from '../src/test/fixtures.ts'

/**
 * Everything that can be tapped lights up under the finger (#899, .claude/rules/design.md), seen in
 * the pixels, since a component's own fill or picture can hide the light, which a computed style
 * doesn't say. The light comes from one rule, so the tests press one element of each kind a screen
 * has, a kind being its tag and classes. A `<select>` isn't among them: Chromium opens its list at
 * once, so those are pressed through DevTools. Nor can Chromium show Safari keeping `:active` along a
 * scroll, which the mark of a canceled press is for (src/lib/canceledPress.ts): here the event comes
 * from the test.
 */

/** From here a press on the page does nothing but show: no click, no text selected, no focus moved. */
async function onlyPresses(page: Page): Promise<void> {
  await settle(page)
  await page.evaluate(() => {
    for (const type of ['mousedown', 'click']) {
      window.addEventListener(type, (event) => {
        event.preventDefault()
        event.stopImmediatePropagation()
      }, true)
    }
  })
}

/** Where the element shows, scrolled to the middle, clear of what's pinned at the top and the bottom. */
async function inView(page: Page, selector: string) {
  const element = page.locator(selector).first()
  await element.evaluate((node) => node.scrollIntoView({ block: 'center', inline: 'center' }))
  const box = (await element.boundingBox())!
  const { width, height } = page.viewportSize()!
  const x = Math.max(0, box.x)
  const y = Math.max(0, box.y)
  return { x, y, width: Math.min(width, box.x + box.width) - x, height: Math.min(height, box.y + box.height) - y }
}

/** Presses one of each kind under `scope`: the kinds pressed, and those that look no different for it. */
async function pressEach(page: Page, scope = 'body') {
  const kinds = await page.locator(scope).evaluate((root) => {
    const kinds = new Set<string>()
    for (const element of root.querySelectorAll<HTMLElement>('a, button, label.ks-row-btn')) {
      const kind = `${element.tagName.toLowerCase()}.${[...element.classList].join('.')}`
      // A phone sheet's close button is for screen readers alone, a pixel in size.
      // A press on the selected segment does nothing: it has a test of its own below.
      if (kinds.has(kind) || element.matches(':disabled, .ks-seg > .is-on') || element.offsetWidth <= 1) continue
      kinds.add(kind)
      element.dataset.kind = kind
    }
    return [...kinds]
  })
  const unlit: string[] = []
  for (const kind of kinds) {
    const clip = await inView(page, `[data-kind="${kind}"]`)
    const rest = await page.screenshot({ clip })
    await page.mouse.move(clip.x + clip.width / 2, clip.y + clip.height / 2)
    const hovered = await page.screenshot({ clip })
    await page.mouse.down()
    const pressed = await page.screenshot({ clip })
    await page.mouse.up()
    if (pressed.equals(rest) || pressed.equals(hovered)) unlit.push(kind)
    await page.mouse.move(0, 0)
  }
  return { kinds, unlit }
}

const SCREENS: { name: string; path: string; options?: AppOptions; has: string[]; open?: (page: Page) => Promise<unknown>; scope?: string; desktop?: boolean }[] = [
  { name: 'Downloads’ list', path: '/', has: ['a.ks-dl-main', 'button.ks-chip', 'a.ks-tab'] },
  { name: 'Downloads’ list while selecting', path: '/', open: (page) => page.getByRole('button', { name: 'Выбрать' }).click(), scope: '.downloads-list', has: ['button.ks-check.dl-select.dl-row-check'] },
  { name: 'Downloads’ grid', path: '/', options: { downloadsView: 'grid' }, scope: '.ks-poster-grid', has: ['a.ks-pcard-main'] },
  { name: 'Downloads’ grid while selecting', path: '/', options: { downloadsView: 'grid' }, open: (page) => page.getByRole('button', { name: 'Выбрать' }).click(), scope: '.ks-poster-grid', has: ['button.ks-check.dl-select.dl-card-check'] },
  { name: 'the sort sheet', path: '/', open: (page) => page.getByRole('button', { name: 'Сортировка: Приоритет' }).click(), scope: 'dialog', has: ['label.ks-row-btn.sort-option'] },
  { name: 'the torrent page', path: '/torrent/a2', has: ['button.ks-acc-head', 'button.ks-switch'] },
  { name: 'the title page', path: '/title/tv/126308', has: ['a.title-dl', 'button.title-in-dl'] },
  { name: 'the releases', path: '/title/tv/126308/releases', has: ['button.t-label.rel-name.ks-clamp2', 'a.indexer.indexer-link.touch-line'] },
  { name: 'Settings', path: '/settings', has: ['a.text-link'] },
  { name: 'desktop’s table', path: '/', options: { downloadsView: 'list' }, desktop: true, has: ['a.dl-row-main', 'a.ks-nav', 'button.ks-sort-header'] },
]

for (const { name, path, options, has, open, scope, desktop } of SCREENS) {
  test.describe(name, () => {
    if (desktop) test.use(DESKTOP)
    test('lights up whatever is pressed', async ({ page }) => {
      await openApp(page, path, options)
      // What the screen is opened for has come.
      if (!open) await expect(page.locator(has[0]!).first()).toBeVisible()
      await open?.(page)
      await expect(page.locator(has[0]!).first()).toBeVisible()
      await onlyPresses(page)
      const { kinds, unlit } = await pressEach(page, scope)
      expect(kinds).toEqual(expect.arrayContaining(has))
      expect(unlit).toEqual([])
    })
  })
}

/**
 * Each pressed look, by the element that shows it and what of it changes: a row by its link, a card's
 * picture, a button's own fill with its scale, and the primary button's color with its scale.
 */
const LOOKS: { press: string; shows?: string; pseudo?: string; changes: string[]; options?: AppOptions }[] = [
  { press: '.ks-chip', changes: ['boxShadow', 'transform'] },
  { press: '.ks-btn-primary', changes: ['transform', 'backgroundColor'], options: { installCard: 'prompt' } },
  { press: '.ks-dl-main', shows: '.ks-dl', changes: ['boxShadow'] },
  { press: '.dl-card .ks-pcard-main', shows: '.dl-card .ks-poster', pseudo: '::after', changes: ['backgroundColor'], options: { downloadsView: 'grid' } },
]

for (const { press, shows = press, pseudo, changes, options } of LOOKS) {
  test(`${press} changes its ${changes.join(' and ')} and goes back to rest as the browser takes the press for a scroll, though the finger is still down`, async ({ page }) => {
    await openApp(page, '/', options)
    await expect(page.locator(press).first()).toBeVisible()
    await onlyPresses(page)
    const look = () =>
      page.locator(shows).first().evaluate((node, pseudo) => {
        const { boxShadow, transform, backgroundColor } = getComputedStyle(node, pseudo)
        return { boxShadow, transform, backgroundColor }
      }, pseudo)
    const clip = await inView(page, press)
    await page.mouse.move(clip.x + clip.width / 2, clip.y + clip.height / 2)
    const hovered = await look()
    await page.mouse.down()
    const pressed = await look()
    expect(Object.entries(pressed).filter(([name, value]) => value !== hovered[name as keyof typeof hovered]).map(([name]) => name)).toEqual(changes)
    await page.locator(press).first().dispatchEvent('pointercancel')
    expect(await look()).toEqual(hovered)
  })
}

test('the selected segment keeps its fill and shadow under a press', async ({ page }) => {
  await openApp(page, '/')
  const segment = page.locator('.ks-seg > .is-on')
  await expect(segment).toBeVisible()
  await onlyPresses(page)
  const clip = await inView(page, '.ks-seg > .is-on')
  const rest = await page.screenshot({ clip })
  await page.mouse.move(clip.x + clip.width / 2, clip.y + clip.height / 2)
  await page.mouse.down()
  expect((await page.screenshot({ clip })).equals(rest)).toBe(true)
})

/**
 * Has DevTools hold `:active` on the first element of each selector, and on nothing around it: for a
 * `<select>`, and for what's off, which a mouse can't press. Says how each shows it.
 */
async function hold(page: Page, ...selectors: string[]) {
  const devtools = await page.context().newCDPSession(page)
  await devtools.send('DOM.enable')
  await devtools.send('CSS.enable')
  const { root } = await devtools.send('DOM.getDocument')
  for (const selector of selectors) {
    const { nodeId } = await devtools.send('DOM.querySelector', { nodeId: root.nodeId, selector })
    await devtools.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] })
  }
  return Promise.all(
    selectors.map((selector) =>
      page.locator(selector).first().evaluate((node) => {
        const { boxShadow, transform } = getComputedStyle(node)
        return { lit: boxShadow.includes('100px'), scaled: transform !== 'none' }
      }),
    ),
  )
}

const LIT = { lit: true, scaled: false }
const LIT_AND_SCALED = { lit: true, scaled: true }
const AT_REST = { lit: false, scaled: false }

test('a list lights up', async ({ page }) => {
  await openApp(page, '/settings')
  await expect(page.locator('#settings-category-movie')).toBeEnabled()
  expect(await hold(page, '#settings-category-movie')).toEqual([LIT])
})

// A folder's list has an option that's off, Mixed, while its files differ.
for (const { name, priorities } of [
  { name: 'a file’s or a folder’s priority', priorities: [1, 1] },
  { name: 'the priority of a folder whose files differ', priorities: [1, 6] },
]) {
  test(`${name} lights its chip, not the taller list in it`, async ({ page }) => {
    await openApp(page, '/torrent/a2')
    await page.route('**/api/v2/torrents/files?*', (route) =>
      route.fulfill({ headers: BRIDGE_HEADERS, json: torrentFiles().slice(0, 2).map((file, index) => ({ ...file, priority: priorities[index] })) }),
    )
    await page.getByRole('button', { name: 'Файлы' }).click()
    await expect(page.locator('.tf-priority select').first()).toHaveValue(priorities[0] === priorities[1] ? 'normal' : 'mixed')
    expect(await hold(page, '.tf-priority', '.tf-priority select')).toEqual([LIT_AND_SCALED, AT_REST])
  })
}

test('what’s off stays at rest: a button, a row by its radio, a chip by its list', async ({ page }) => {
  await openApp(page, '/torrent/a2')
  // A change of the category and one of a priority on their way, so both are off.
  await page.route(/\/torrents\/(setCategory|filePrio)$/, () => {})
  await page.getByRole('button', { name: 'Файлы' }).click()
  await page.locator('.tf-priority select').last().selectOption('high')
  await expect(page.locator('.tf-priority select:disabled').first()).toBeVisible()
  expect(await hold(page, '.tf-priority:has(select:disabled)')).toEqual([AT_REST])

  await page.getByRole('button', { name: 'Категория: TV Shows' }).click()
  const sheet = page.getByRole('dialog', { name: 'Категория' })
  await sheet.getByText('Movies', { exact: true }).click()
  await sheet.getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.locator('.category-option:has(input:disabled)').first()).toBeVisible()
  await expect(page.locator('button.torrent-download-row:disabled')).toHaveCount(1)
  expect(await hold(page, '.category-option', 'button.torrent-download-row', '.ks-sheet-foot .ks-btn')).toEqual([AT_REST, AT_REST, AT_REST])
})
