import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { atRest, BRIDGE_HEADERS, DESKTOP, DESKTOP_RAIL, LONG_CATEGORIES, emulateNotch, keepToasts, openApp, settle, showWholePage, type AppOptions } from './app.ts'
import { keyboardArea } from '../src/lib/keyboardInset.ts'
import { TITLES } from './fixtures.ts'
import { TORRENTS } from '../src/test/fixtures.ts'

/** The fixture torrents with Dune started past the queue (qBittorrent's force start). */
const DUNE_FORCED = TORRENTS.map((torrent, index) => (index === 0 ? { ...torrent, state: 'forcedDL' as const, force_start: true } : torrent))

/** The titles of the tagged fixture torrents, in the given language. */
const titles = (lang: 'ru' | 'en') => TITLES.slice(0, 8).map((title) => title[lang])

async function openDownloads(page: Page, options: AppOptions = {}) {
  await openApp(page, '/', options)
  const lang = options.lang ?? 'ru'
  for (const title of titles(lang)) await expect(page.getByText(title, { exact: true }).first()).toBeVisible()
  await settle(page)
}

/**
 * Sets what trackKeyboardInset sets while the on-screen keyboard is open (Chromium has none to open),
 * by its own rule: the page visible above it, `top` pixels down the layout viewport when the
 * browser scrolled to show the field. Once `sheet`, whose field the keyboard is for, is where it opens:
 * a keyboard opened while it still slides in lays it out under a pointer that it's nowhere near at
 * rest, and Chromium now and then keeps the hover (#886).
 */
async function openKeyboard(sheet: Locator, { height, top = 0 }: { height: number; top?: number }) {
  await atRest(sheet)
  const page = sheet.page()
  const layoutHeight = page.viewportSize()!.height
  const area = keyboardArea({ layoutHeight, height, offsetTop: top, scale: 1 })!
  await page.evaluate((area) => {
    const style = document.documentElement.style
    style.setProperty('--keyboard-inset', `${area.inset}px`)
    style.setProperty('--visible-top', `${area.top}px`)
    style.setProperty('--visible-height', `${area.height}px`)
    style.setProperty('--keyboard-open', '1')
  }, area)
}

/** The keyboard gone again, as trackKeyboardInset has it: its area is unset. */
async function closeKeyboard(page: Page) {
  await page.evaluate(() => {
    for (const property of ['--keyboard-inset', '--visible-top', '--visible-height', '--keyboard-open']) document.documentElement.style.removeProperty(property)
  })
}

/**
 * The keyboard over a page with a touch screen as the app itself hears of it: the visual viewport
 * shrinks to `height`, or is back with `null`, once the field has lost focus. So `trackKeyboardInset` and `holdPage` both answer.
 */
async function resizeViewport(page: Page, height: number | null) {
  await page.evaluate((height) => {
    const viewport = window.visualViewport!
    if (height === null) {
      ;(document.activeElement as HTMLElement).blur()
      Reflect.deleteProperty(viewport, 'height')
    } else Object.defineProperty(viewport, 'height', { value: height, configurable: true })
    viewport.dispatchEvent(new Event('resize'))
  }, height)
}

/** Each part goes one way only, from where it was still at the first step, and through halfway. */
function expectGlide(places: Awaited<ReturnType<typeof placesAlong>>) {
  for (const part of ['title', 'end', 'edge'] as const) {
    const along = places.map((each) => Math.round(each[part]))
    const up = along.at(-1)! < along[0]
    expect(along, `the ${part}, step by step`).toEqual([...along].sort((a, b) => (up ? b - a : a - b)))
    expect(along[1], `the ${part} at the first step`).toBe(along[0])
    // Neither there nor through halfway.
    expect(new Set([along[0], along[4], along.at(-1)]).size).toBe(3)
  }
}

/**
 * Where the sheet's title row starts, its last control or row ends and the sheet itself does, cut off
 * over the keyboard or on below the screen, before `act` opens or closes the keyboard, along the sheet's move after it, step by step, and once it's still. The move is slowed down
 * to a minute and set to each step, so a loaded machine sees the same ones.
 */
async function placesAlong(sheet: Locator, act: () => Promise<void>) {
  const place = () =>
    sheet.evaluate((dialog) => ({
      title: dialog.querySelector('.ks-sheet-handle')!.getBoundingClientRect().top,
      end: [...dialog.querySelectorAll('.ks-sheet-foot > *, .ks-sheet-content > *')].at(-1)!.getBoundingClientRect().bottom,
      edge: dialog.getBoundingClientRect().bottom - Number(/^inset\(\S+ \S+ ([\d.]+)px/.exec(getComputedStyle(dialog).clipPath)?.[1] ?? 0),
    }))
  const places = [await place()]
  const last = (duration: string) =>
    sheet.evaluate((dialog, duration) => {
      for (const element of [dialog, ...dialog.querySelectorAll<HTMLElement>('*')]) {
        // Not an element with none: its property is `all`, so any duration would have it glide too.
        if (getComputedStyle(element).transitionDuration !== '0s') element.style.transitionDuration = duration
      }
    }, duration)
  await last('60s')
  await act()
  for (const step of [0, 0.02, 0.1, 0.3, 0.6, 1]) {
    await sheet.evaluate(async (dialog, step) => {
      for (const animation of dialog.getAnimations({ subtree: true })) {
        animation.pause()
        animation.currentTime = step * Number(animation.effect!.getComputedTiming().duration)
        if (step === 1) animation.finish()
      }
      await new Promise(requestAnimationFrame)
    }, step)
    places.push(await place())
  }
  await last('')
  return places
}

/**
 * Does `act` and holds the dialog's slide forward (`forward`) or off the screen (`off`) that it starts
 * at its first frame, with every animation and transition on the dialog and on the sheet in it: the
 * dialog steps back by a translate and its sheet by the scale (#773). It looks at every frame from
 * before `act`, so the slide is held in the first frame it has, however late the test hears that
 * `act` is through: looking only then, a loaded machine found the slide over (#790).
 */
async function holdFirstFrame(dialog: Locator, which: 'forward' | 'off', act: () => Promise<void>) {
  const watch = await dialog.evaluateHandle((element, which) => {
    const seen = { held: false }
    const moving = () => [element, ...element.querySelectorAll(':scope > .ks-sheet-inner')].flatMap((each) => each.getAnimations())
    const started = () =>
      moving().some((animation) =>
        which === 'forward'
          ? animation.id === 'ks-sheet-forward'
          : (animation.effect as KeyframeEffect | null)?.getKeyframes().at(-1)?.transform === 'translateY(100%)',
      )
    const look = () => {
      if (!started()) return void requestAnimationFrame(look)
      for (const animation of moving()) {
        animation.pause()
        animation.currentTime = 0
      }
      seen.held = true
    }
    look()
    return seen
  }, which)
  await act()
  await expect.poll(() => watch.evaluate(({ held }) => held), { message: `the ${which} slide starts` }).toBe(true)
}

/**
 * Opens Dune's More menu and, over it, `item`, once the menu has stepped back. `top` is where the
 * sheet in the menu's dialog stands, which the dialog's translate and the sheet's scale move (#773).
 */
async function openOverMenu(page: Page, item: string) {
  await openDownloads(page, { downloadsView: 'grid' })
  await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
  const menu = page.getByRole('dialog', { name: 'Дюна: Часть вторая' })
  await menu.getByRole('button', { name: item, exact: true }).click()
  await expect(menu).toHaveClass(/is-behind/)
  await menu.evaluate((element) =>
    Promise.all([element, ...element.querySelectorAll(':scope > .ks-sheet-inner')].flatMap((each) => each.getAnimations()).map((animation) => animation.finished)),
  )
  const sheet = menu.locator(':scope > .ks-sheet-inner')
  return { menu, top: async () => (await sheet.boundingBox())!.y }
}

// An iPhone SE's first screen, with 315px left above the keyboard: the title row gives its room to the field (#869).
test.describe('downloads, the smallest phone', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true })

  test('a sheet that failed to save keeps its field, its error and its button in view over the keyboard', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    await page.route(/\/torrents\/set(Download|Upload)Limit$/, (route) => route.fulfill({ status: 502, headers: BRIDGE_HEADERS, body: 'qBittorrent is unreachable' }))
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await page.getByRole('button', { name: 'Лимиты скорости', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Лимиты скорости' })
    const field = sheet.getByRole('textbox', { name: 'Лимит отдачи, МБ/с' })
    await field.fill('2,5')
    await openKeyboard(sheet, { height: 315 })
    await field.press('Enter')
    const error = sheet.getByRole('alert')
    await expect(error).toBeVisible()
    await expect(field).toBeFocused()
    const seen = async () => {
      const [dialog, input, said, button] = await Promise.all([sheet, field, error, sheet.getByRole('button', { name: 'Сохранить' })].map(async (each) => (await each.boundingBox())!))
      return [dialog.y, input.y, input.y + input.height, said.y, said.y + said.height, button.y, button.y + button.height, 315]
    }
    // One under the other, none over the next, from the sheet's top to the keyboard.
    await expect.poll(async () => { const at = await seen(); return at.every((y, index) => index === 0 || at[index - 1] <= y + 0.5) }).toBe(true)
  })

  // The keyboard goes with the field's focus, which a tap on the button takes before its click finds what's under the finger (#878).
  for (const motion of ['reduce', 'no-preference'] as const) {
    test(`a tap on the button over the keyboard saves (motion: ${motion})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion })
      await openDownloads(page, { downloadsView: 'grid' })
      await page.route(/\/torrents\/set(Download|Upload)Limit$/, (route) => route.fulfill({ headers: BRIDGE_HEADERS, body: '' }))
      await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
      await page.getByRole('button', { name: 'Лимиты скорости', exact: true }).click()
      const sheet = page.getByRole('dialog', { name: 'Лимиты скорости' })
      await sheet.getByRole('textbox', { name: 'Лимит отдачи, МБ/с' }).fill('2,5')
      await openKeyboard(sheet, { height: 315 })
      const saved = page.waitForRequest(/\/torrents\/setUploadLimit$/)
      await sheet.getByRole('button', { name: 'Сохранить' }).tap()
      await saved
      await expect(sheet).toBeHidden()
    })
  }

  test('a sheet saving again after a failure keeps its field under its title row, which is pinned again', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    let saves = 0
    // The first save fails, the second waits for its answer.
    await page.route(/\/torrents\/set(Download|Upload)Limit$/, (route) => (saves++ ? undefined : route.fulfill({ status: 502, headers: BRIDGE_HEADERS, body: 'qBittorrent is unreachable' })))
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await page.getByRole('button', { name: 'Лимиты скорости', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Лимиты скорости' })
    const field = sheet.getByRole('textbox', { name: 'Лимит загрузки, МБ/с' })
    await field.fill('2,5')
    await openKeyboard(sheet, { height: 315 })
    await field.press('Enter')
    await expect(sheet.getByRole('alert')).toBeVisible()
    await field.press('Enter')
    await expect(sheet.getByRole('alert')).toBeHidden()
    const [title, input, button] = await Promise.all([sheet.locator('.ks-sheet-handle'), field, sheet.locator('.ks-sheet-foot')].map(async (each) => (await each.boundingBox())!))
    expect(input.y).toBeGreaterThanOrEqual(title.y + title.height - 0.5)
    expect(input.y + input.height).toBeLessThanOrEqual(button.y + 0.5)
  })
})

// The stepped-back menu moves from where it stands back, with no jump at the start (#759).
test.describe('downloads, phone, with motion', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('the menu comes forward from where it stood back as the sheet over it is cancelled', async ({ page }) => {
    const { menu, top } = await openOverMenu(page, 'Лимиты скорости')
    const back = await top()
    await holdFirstFrame(menu, 'forward', () => page.keyboard.press('Escape'))
    expect(Math.abs((await top()) - back)).toBeLessThan(1)
  })

  // A save takes Remove limits away, so the sheet is on its way to a new height as a quick answer comes,
  // with its scroller's overflow held (#869). A phone's dialog scrolls, on desktop's width the body in it.
  for (const { name, height, use, view, item } of [
    { name: 'a phone', height: 450, use: { hasTouch: true }, view: 'grid' as const, item: 'button' as const },
    { name: 'desktop’s width', height: 480, use: { ...DESKTOP_RAIL, hasTouch: true }, view: 'list' as const, item: 'menuitem' as const },
  ]) {
    test.describe(`with a touch screen, ${name}`, () => {
      test.use(use)

      test('a save that fails while the sheet glides leaves its field in view over the error', async ({ page }) => {
        await openDownloads(page, { downloadsView: view })
        await page.route(/\/torrents\/set(Download|Upload)Limit$/, (route) => route.fulfill({ status: 502, headers: BRIDGE_HEADERS, body: 'qBittorrent is unreachable' }))
        await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
        await page.getByRole(item, { name: 'Лимиты скорости', exact: true }).click()
        const sheet = page.getByRole('dialog', { name: 'Лимиты скорости' })
        await atRest(sheet)
        const field = sheet.getByRole('textbox', { name: 'Лимит отдачи, МБ/с' })
        await field.fill('2,5')
        await openKeyboard(sheet, { height })
        await atRest(sheet)
        await field.press('Enter')
        const error = sheet.getByRole('alert')
        await expect(error).toBeVisible()
        await expect.poll(() => sheet.evaluate((dialog) => dialog.getAnimations({ subtree: true }).length)).toBe(0)
        const [input, said] = [(await field.boundingBox())!, (await error.boundingBox())!]
        expect(input.y + input.height).toBeLessThanOrEqual(said.y)
      })
    })
  }

  // The sheet glides after the keyboard, so its footer covered the field where the glide ended (#869).
  test.describe('the smallest, with a touch screen', () => {
    test.use({ viewport: { width: 320, height: 568 }, hasTouch: true })

    test('a field stays in view over the footer once the sheet has followed the keyboard', async ({ page }) => {
      await openDownloads(page, { downloadsView: 'grid' })
      await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
      await page.getByRole('button', { name: 'Лимиты скорости', exact: true }).click()
      const sheet = page.getByRole('dialog', { name: 'Лимиты скорости' })
      await atRest(sheet)
      const field = sheet.getByRole('textbox', { name: 'Лимит отдачи, МБ/с' })
      await field.fill('2,5')
      await openKeyboard(sheet, { height: 315 })
      await atRest(sheet)
      const [input, button] = [(await field.boundingBox())!, (await sheet.getByRole('button', { name: 'Сохранить' }).boundingBox())!]
      expect(input.y + input.height).toBeLessThanOrEqual(button.y)
      expect(button.y + button.height).toBeLessThanOrEqual(315)
    })
  })

  // The part of a sheet below the screen and its room for the home indicator went at once as the keyboard
  // opened and came back at once as it closed, while the sheet glided: it leapt by both first (#884).
  test.describe('on a phone with a home indicator', () => {
    // Tall enough for a sheet shorter than the height a tall one opens at, and a list's that keeps that height.
    test.use({ viewport: { width: 390, height: 932 } })

    for (const { name, item, title } of [
      { name: 'a short sheet', item: 'Лимиты скорости', title: 'Лимиты скорости' },
      { name: 'a list’s sheet', item: 'Исправить сопоставление', title: 'Сопоставление' },
    ]) {
      test(`${name} glides after the keyboard from where it is, as it opens and as it closes`, async ({ page }) => {
        const devTools = await page.context().newCDPSession(page)
        await devTools.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 34 } })
        await openDownloads(page, { downloadsView: 'grid' })
        await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
        await page.getByRole('button', { name: item, exact: true }).click()
        const sheet = page.getByRole('dialog', { name: title })
        await atRest(sheet)
        await settle(page)
        // Little in it: a list's sheet keeps its height on its own then.
        await sheet.locator('.ks-sheet-content').evaluate((content) => Object.assign(content.style, { height: '80px', overflow: 'hidden' }))
        await expect.poll(() => sheet.evaluate((dialog) => dialog.getAnimations().length)).toBe(0)
        const opening = await placesAlong(sheet, () => openKeyboard(sheet, { height: 590 }))
        expectGlide(opening)
        // The keyboard hides the home indicator's room: 8px from it to the sheet, and 8px under the button.
        const { edge, end } = opening.at(-1)!
        expect({ edge, end }).toEqual({ edge: 582, end: 574 })
        expectGlide(await placesAlong(sheet, () => closeKeyboard(page)))
      })
    }
  })

  // The field was measured before the sheet had followed the keyboard up, so the sheet scrolled to it by
  // the keyboard's height at once, and stayed raised (#919).
  test.describe('with a touch screen, a tall sheet', () => {
    test.use({ hasTouch: true })

    test('a tall sheet glides after the keyboard to a field low in it, and back to where it was', async ({ page }) => {
      await openApp(page, '/settings')
      await page.getByRole('button', { name: /^Скорость и очередь/ }).click()
      const sheet = page.getByRole('dialog', { name: 'Скорость и очередь' })
      await atRest(sheet)
      await settle(page)
      const field = sheet.getByRole('group', { name: 'Альтернативные', exact: true }).getByRole('textbox', { name: 'Загрузка, МБ/с' })
      await field.tap()
      const scrolled = () => sheet.evaluate((dialog) => dialog.scrollTop)
      const opening = await placesAlong(sheet, () => resizeViewport(page, 508))
      expectGlide(opening)
      // In view over the button with no scroll.
      expect(await scrolled()).toBe(0)
      const [input, foot] = [(await field.boundingBox())!, (await sheet.locator('.ks-sheet-foot').boundingBox())!]
      expect(input.y + input.height).toBeLessThanOrEqual(foot.y)
      const closing = await placesAlong(sheet, () => resizeViewport(page, null))
      expectGlide(closing)
      expect(closing.at(-1)!.title).toBe(opening[0].title)
    })
  })

  // The menu's error is pinned at the screen's bottom, and an item scrolled under it stays hidden as the
  // menu steps back, which shows some of the sheet below the screen (#869).
  test('the menu with a failed pause, stepped back under the delete confirmation', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    await page.route(/\/torrents\/(stop|pause)$/, (route) => route.fulfill({ status: 502, headers: BRIDGE_HEADERS, body: 'qBittorrent is unreachable' }))
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    const menu = page.getByRole('dialog', { name: 'Дюна: Часть вторая' })
    await menu.getByRole('button', { name: 'Пауза', exact: true }).click()
    await expect(menu.getByRole('alert')).toBeInViewport({ ratio: 1 })
    await settle(page)
    // An item just below the screen, where the stepped-back menu comes to show the sheet.
    await menu.evaluate((dialog) => {
      const item = [...dialog.querySelectorAll('button')].find((each) => each.textContent === 'Перенести файлы…')!.getBoundingClientRect()
      dialog.scrollBy(0, item.y + item.height / 2 - innerHeight - 16)
    })
    // Pressed without scrolling the menu to it, as a screen reader may.
    await menu.getByRole('button', { name: 'Удалить', exact: true }).evaluate((item: HTMLElement) => item.click())
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await expect(menu).toHaveClass(/is-behind/)
    await atRest(menu)
    await settle(page)
    await expect(page).toHaveScreenshot('menu-failed-behind-dark-ru.png')
  })

  test.describe('with a touch screen', () => {
    test.use({ hasTouch: true })

    // A frame stepped back again where the slide forward ends, before the swiped sheet has closed, is
    // only seen frame by frame in a browser (#769).
    test('the menu comes forward without stepping back again as the sheet over it is swiped off', async ({ page }) => {
      const { menu } = await openOverMenu(page, 'Лимиты скорости')
      const limits = page.getByRole('dialog', { name: 'Лимиты скорости' })
      await atRest(limits)
      const box = (await limits.getByRole('heading', { name: 'Лимиты скорости' }).boundingBox())!
      // Its top every frame from now until the swiped sheet has closed and nothing on the menu moves.
      const tops = menu.evaluate(async (element) => {
        const front = document.querySelectorAll('dialog')
        const seen: number[] = []
        const sheet = element.querySelector(':scope > .ks-sheet-inner')!
        const moving = () => element.getAnimations().length + sheet.getAnimations().length > 0 || [...front].some((dialog) => dialog !== element && dialog.open)
        for (let frame = 0; frame < 600 && (seen.length < 10 || moving()); frame++) {
          seen.push(sheet.getBoundingClientRect().top)
          await new Promise(requestAnimationFrame)
        }
        return seen
      })
      const cdp = await page.context().newCDPSession(page)
      const x = 195
      const from = box.y + box.height / 2
      const to = page.viewportSize()!.height - 10
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from }] })
      for (let step = 1; step <= 10; step++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from + ((to - from) * step) / 10 }] })
      }
      // Stopped before it lifts, as in releases.spec.ts's swipe: far enough closes it, slowly.
      await page.waitForTimeout(300)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: to }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      const seen = await tops
      await expect(limits).toBeHidden()
      // Stepped back it stands higher, so coming forward it only goes down, to where it rests.
      const backwards = seen.slice(1).filter((top, index) => top < seen[index] - 0.5)
      expect(backwards).toEqual([])
      expect(seen.at(-1)).toBeGreaterThan(seen[0])
    })
  })

  test('the menu slides off from where it stood back as a delete closes both', async ({ page }) => {
    const { menu, top } = await openOverMenu(page, 'Удалить')
    const back = await top()
    const confirm = page.getByRole('alertdialog', { name: 'Удалить торрент?' }).getByRole('button', { name: 'Удалить', exact: true })
    await holdFirstFrame(menu, 'off', () => confirm.click())
    expect(Math.abs((await top()) - back)).toBeLessThan(1)
  })
})

test.describe('downloads, phone', () => {
  test('list, dark, Russian', async ({ page }) => {
    await openDownloads(page)
    await showWholePage(page)
    await expect(page).toHaveScreenshot('list-dark-ru.png')
  })

  // A newer release found (#715): the dot on Settings, a tab not open, drawn on the tab bar alone.
  test('the tab bar with a new version, dark, Russian', async ({ page }) => {
    await openDownloads(page, { updates: { check: { on: true, source: null }, install: 'docker', available: '9.0.0' } })
    const tabs = page.getByRole('navigation', { name: 'Основное' })
    // Chromium puts a space before the hidden text, as before the sidebar's count's.
    await expect(tabs.getByRole('link', { name: /^Настройки ?, доступна новая версия$/ })).toBeVisible()
    await expect(tabs).toHaveScreenshot('tabbar-update-dark-ru.png')
  })

  test('poster grid, dark, Russian', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    await showWholePage(page)
    await expect(page).toHaveScreenshot('grid-dark-ru.png')
  })

  // The chips keep a fill of their own there (#862), which axe can judge their text on.
  test('poster grid, every status over a white poster', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid', posters: 'white' })
    await showWholePage(page)
    await expect(page).toHaveScreenshot('grid-white-posters-dark-ru.png')
  })

  test('alternative speed limits on', async ({ page }) => {
    await openDownloads(page, { altSpeedLimits: true })
    await expect(page.getByRole('button', { name: 'Альтернативные лимиты скорости', pressed: true })).toBeVisible()
    await expect(page).toHaveScreenshot('alt-speed-on-dark-ru.png')
  })

  test('a torrent started past the queue, marked on its status, and its menu', async ({ page }) => {
    await openDownloads(page, { torrents: DUNE_FORCED })
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await expect(page.getByRole('button', { name: 'Вернуть в очередь' })).toBeVisible()
    // The sheet opens under the pointer that opened it, which would hover one of its rows.
    await page.mouse.move(0, 0)
    await settle(page)
    await expect(page).toHaveScreenshot('past-queue-actions-dark-ru.png')
  })

  // Each speed and the free space whole, the free space on a line of its own (#858).
  test('the list on a 320px phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await openDownloads(page)
    await expect(page).toHaveScreenshot('list-320-dark-ru.png')
  })

  // The status goes under a title whose word has no room beside it (#858).
  test('a torrent’s menu, its title a long word, on a 320px phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await openDownloads(page, { torrents: TORRENTS.map((torrent) => (torrent.hash === 'a7' ? { ...torrent, state: 'forcedDL' as const, force_start: true } : torrent)) })
    await page.getByRole('button', { name: 'Ещё действия: Интерстеллар' }).click()
    await expect(page.getByRole('dialog', { name: 'Интерстеллар' })).toBeVisible()
    await page.mouse.move(0, 0)
    await settle(page)
    await expect(page).toHaveScreenshot('actions-long-word-320-dark-ru.png')
  })

  // Its two buttons don't fit one row there, so they go one under the other (#858).
  test('rechecking a torrent, on a 320px phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await openDownloads(page)
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    // The click below scrolls the menu to its item, by less while the sheet still slides in.
    await atRest(page.getByRole('dialog'))
    await page.getByRole('button', { name: /^Перепроверить/ }).click()
    await expect(page.getByRole('alertdialog', { name: 'Перепроверить файлы?' })).toBeVisible()
    await page.mouse.move(0, 0)
    await settle(page)
    await expect(page).toHaveScreenshot('recheck-320-dark-ru.png')
  })

  test('actions sheet from the grid', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    // The sheet opens under the pointer that opened it, which would hover one of its rows.
    await page.mouse.move(0, 0)
    await settle(page)
    await expect(page).toHaveScreenshot('grid-actions-dark-ru.png')
  })

  test('a toast above the tab bar, dark, Russian', async ({ page }) => {
    await openDownloads(page)
    await keepToasts(page)
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await page.getByRole('button', { name: 'Переанонсировать' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Анонс отправлен трекерам' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await settle(page)
    await expect(page).toHaveScreenshot('toast-dark-ru.png')
  })

  test('the actions sheet closes when dragged down by its poster', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet).toBeVisible()
    await settle(page)
    await atRest(sheet)
    // A mouse on an image starts the browser's own drag, which jsdom doesn't have. The poster is
    // decorative (no name), so it's found by its class.
    const poster = sheet.locator('.actions-poster img')
    const box = await poster.boundingBox()
    if (!box) throw new Error('The sheet has no poster')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + 300, { steps: 10 })
    await page.mouse.up()
    await expect(sheet).toBeHidden()
  })

  test('speed limits sheet from the actions sheet', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await page.getByRole('button', { name: 'Лимиты скорости', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Лимиты скорости' })
    // One field with a limit and one left empty, so both states show.
    const download = sheet.getByRole('textbox', { name: 'Лимит загрузки, МБ/с' })
    await download.fill('2,5')
    await download.blur()
    await settle(page)
    await expect(page).toHaveScreenshot('speed-limits-dark-ru.png')
  })

  test('speed limits sheet above the on-screen keyboard', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await page.getByRole('button', { name: 'Лимиты скорости', exact: true }).click()
    await openKeyboard(page.getByRole('dialog', { name: 'Лимиты скорости' }), { height: 508 })
    // Off the item just pressed: the sheet's Save comes up under it, and Chromium updates a hover
    // only when it next looks, so the button showed its hover in some runs and not in others.
    await page.mouse.move(0, 0)
    await settle(page)
    await expect(page).toHaveScreenshot('speed-limits-keyboard-dark-ru.png')
  })

  test('a tall sheet within the page left above the keyboard, scrolled to its field', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await page.getByRole('button', { name: 'Перенести файлы…' }).click()
    const sheet = page.getByRole('dialog', { name: 'Перенести файлы' })
    await expect(sheet.getByRole('group', { name: 'Папки qBittorrent' })).toBeVisible()
    await openKeyboard(sheet, { height: 508, top: 120 })
    await settle(page)
    await expect(page).toHaveScreenshot('move-keyboard-dark-ru.png')
  })

  test('moving the files', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await page.getByRole('button', { name: 'Перенести файлы…' }).click()
    const sheet = page.getByRole('dialog', { name: 'Перенести файлы' })
    await expect(sheet.getByRole('group', { name: 'Папки qBittorrent' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('move-dark-ru.png')
  })

  // A folder too long for the sheet wraps rather than being cut, since two may differ only at the end (#804).
  test('moving the files, long folders on a 320px phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await openDownloads(page, { downloadsView: 'grid', categories: LONG_CATEGORIES })
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    // The click below scrolls the menu to its item, by less while the sheet still slides in.
    await atRest(page.getByRole('dialog'))
    await page.getByRole('button', { name: 'Перенести файлы…' }).click()
    const known = page.getByRole('dialog', { name: 'Перенести файлы' }).getByRole('group', { name: 'Папки qBittorrent' })
    // The last of them, in the middle of the sheet, clear of its footer.
    await known.getByRole('button', { name: Object.values(LONG_CATEGORIES)[2] }).evaluate((chip) => chip.scrollIntoView({ block: 'center' }))
    await settle(page)
    await expect(page).toHaveScreenshot('move-long-320-dark-ru.png')
  })

  test('sort and filter sheet', async ({ page }) => {
    await openDownloads(page)
    await page.getByRole('button', { name: 'Сортировка: Приоритет' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet).toBeVisible()
    // The radio itself is visually hidden, so the click goes to its row, which waits for the sheet
    // to finish sliding up; a forced click on the radio took its position from the first frame.
    await sheet.getByText('Размер', { exact: true }).click()
    await expect(page.getByRole('radio', { name: 'Размер' })).toBeChecked()
    await page.getByRole('radio', { name: 'Сериалы' }).click()
    await settle(page)
    await expect(page).toHaveScreenshot('sort-dark-ru.png')
  })

  // The steps' numbers and the last step's bolder check are only seen, so this is their test.
  test('the install steps for iPhone, from the install card', async ({ page }) => {
    await openDownloads(page, { installCard: 'prompt' })
    await page.getByRole('button', { name: 'У вас iPhone?' }).click()
    await expect(page.getByRole('dialog', { name: 'На экран «Домой»' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('install-ios-dark-ru.png')
  })

  test('series only, with the type badge', async ({ page }) => {
    await openDownloads(page)
    await page.getByRole('button', { name: 'Сортировка: Приоритет' }).click()
    await page.getByRole('radio', { name: 'Сериалы' }).click()
    // A phone's sheet shows no close button (#743): a tap above it, on the backdrop, closes it.
    await page.mouse.click(195, 20)
    await expect(page.getByRole('button', { name: 'Сортировка: Приоритет, Сериалы' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('series-dark-ru.png')
  })

  // Every row but the first, so axe reads each status's chip on the selection's tint (#860).
  test('selection in the list, every status', async ({ page }) => {
    await openDownloads(page)
    await page.getByRole('button', { name: 'Выбрать', exact: true }).click()
    await page.getByRole('button', { name: 'Выбрать все' }).click()
    await page.getByRole('checkbox', { name: titles('ru')[0] }).first().click()
    await expect(page.getByRole('toolbar', { name: `Выбрано: ${TORRENTS.length - 1}` })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('select-list-dark-ru.png')
  })

  // The count, three digits of it, a row's speed and time left and the bar's labels are whole there
  // (#858).
  test('selection of many in the list, on a 320px phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    const torrents = Array.from({ length: 120 }, (_, index) => ({ ...TORRENTS[index % 2], hash: `many${index}`, priority: index + 1 }))
    await openApp(page, '/', { torrents })
    await page.getByRole('button', { name: 'Выбрать', exact: true }).click()
    await page.getByRole('button', { name: 'Выбрать все' }).click()
    await expect(page.getByRole('toolbar', { name: 'Выбрано: 120' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: titles('ru')[1] }).first()).toBeVisible()
    // Off the button the click left it over, which would show its hover.
    await page.mouse.move(0, 0)
    await settle(page)
    await expect(page).toHaveScreenshot('select-list-320-dark-ru.png')
  })

  test('selection in the poster grid', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    await page.getByRole('button', { name: 'Выбрать', exact: true }).click()
    await page.getByRole('checkbox', { name: titles('ru')[0] }).first().click()
    await expect(page.getByRole('toolbar', { name: 'Выбрано: 1' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('select-grid-dark-ru.png')
  })

  test('the filters stay at the top while the list scrolls', async ({ page }) => {
    await openDownloads(page)
    await page.evaluate(() => window.scrollTo(0, 600))
    // The title and the totals scroll away; the bar with the filters, the sort and the view is pinned.
    await expect(page.getByRole('heading', { level: 1, name: 'Загрузки' })).not.toBeInViewport()
    await expect(page.getByRole('group', { name: 'Фильтр по статусу' })).toBeInViewport()
    await expect(page).toHaveScreenshot('list-scrolled-dark-ru.png')
  })

  test('the list stays out of the status bar above the pinned filters', async ({ page }) => {
    await emulateNotch(page)
    await openDownloads(page, { downloadsView: 'grid' })
    await page.evaluate(() => window.scrollTo(0, 600))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600)
    await expect(page.getByRole('heading', { level: 1, name: 'Загрузки' })).not.toBeInViewport()
    await expect(page).toHaveScreenshot('grid-scrolled-safe-area-dark-ru.png')
  })

  test('the sheet about telemetry, once, over Downloads', async ({ page }) => {
    await openDownloads(page, { telemetryNotice: true })
    await expect(page.getByRole('dialog', { name: 'Конфиденциальность' }).getByRole('button', { name: 'Понятно' })).toBeVisible()
    await expect(page).toHaveScreenshot('telemetry-notice-dark-ru.png')
  })

  test('nothing downloaded yet', async ({ page }) => {
    await openApp(page, '/', { torrents: [] })
    await expect(page.getByText('Загрузок пока нет')).toBeVisible()
    await expect(page).toHaveScreenshot('empty-dark-ru.png')
  })

  test('qBittorrent stops answering', async ({ page }) => {
    await openDownloads(page, { goesOffline: true })
    await expect(page.getByText('qBittorrent не отвечает')).toBeVisible()
    await expect(page).toHaveScreenshot('offline-dark-ru.png')
  })

  // #311: the banner with Retry and Open again side by side.
  test('Kinopeer stops answering at all', async ({ page }) => {
    await openDownloads(page, { unreached: 'after-first-poll', serviceWorkerAnswers: true })
    await expect(page.getByText('Kinopeer не отвечает')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Открыть заново' })).toBeVisible()
    await expect(page).toHaveScreenshot('offline-unreached-dark-ru.png')
  })

  // #311: the state before the first answer, with both buttons and the hint.
  test('Kinopeer doesn’t answer the first poll', async ({ page }) => {
    await openApp(page, '/', { unreached: 'from-start', serviceWorkerAnswers: true })
    await expect(page.getByRole('heading', { name: 'Kinopeer не отвечает' })).toBeVisible()
    await expect(page).toHaveScreenshot('unreachable-unreached-dark-ru.png')
  })

  test.describe('light, English', () => {
    test.use({ locale: 'en-US' })

    test('list', async ({ page }) => {
      await openDownloads(page, { theme: 'light', lang: 'en' })
      await showWholePage(page)
      await expect(page).toHaveScreenshot('list-light-en.png')
    })

    // The narrowest phone, in the language with the longer title: the title gives way with an
    // ellipsis, so the poll's ring right after it stays clear of the buttons (#374).
    test('the title row on a 320px phone', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 })
      await openDownloads(page, { theme: 'light', lang: 'en' })
      await expect(page).toHaveScreenshot('narrow-light-en.png')
    })
  })
})

test.describe('downloads, tablet', () => {
  // Below the desktop breakpoint a wide screen keeps the phone layout in a centered column, with
  // the tab bar's tabs over it.
  test.use({ viewport: { width: 768, height: 1024 } })

  test('list in a centered column, dark, Russian', async ({ page }) => {
    await openDownloads(page)
    await showWholePage(page)
    await expect(page).toHaveScreenshot('tablet-list-dark-ru.png')
  })
})

test.describe('downloads, desktop', () => {
  test.use(DESKTOP)

  test('poster grid by default, dark, Russian', async ({ page }) => {
    await openDownloads(page)
    // The sidebar's card loads the version with its own request, after the list has its titles.
    await expect(page.getByRole('region', { name: 'qBittorrent' })).toContainText('qBittorrent 5.3.0')
    await expect(page).toHaveScreenshot('desktop-grid-dark-ru.png')
  })

  test('the sheet about telemetry, once, over Downloads', async ({ page }) => {
    await openDownloads(page, { telemetryNotice: true })
    await expect(page.getByRole('region', { name: 'qBittorrent' })).toContainText('qBittorrent 5.3.0')
    await expect(page.getByRole('dialog', { name: 'Конфиденциальность' }).getByRole('button', { name: 'Понятно' })).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-telemetry-notice-dark-ru.png')
  })

  // The button over a card's poster shows only on hover or focus, so no other screenshot has it.
  // Hidden, it has no blur either: a backdrop filter is a compositor layer of its own, one per card,
  // which a screenshot can't see but scrolling a long grid pays for (#220).
  test('a card’s Pause button on hover, the only one with a blur', async ({ page }) => {
    await openDownloads(page)
    const button = page.getByRole('button', { name: 'Пауза: Дюна: Часть вторая' })
    const card = page.getByRole('listitem').filter({ has: button })
    await card.hover()
    await expect(button).toHaveCSS('opacity', '1')
    const blurs = await page
      .getByRole('button', { name: /^(Пауза|Продолжить): / })
      .evaluateAll((buttons) => buttons.map((b) => getComputedStyle(b).backdropFilter).filter((f) => f !== 'none'))
    expect(blurs).toEqual(['blur(14px)'])
    await expect(card).toHaveScreenshot('desktop-card-hover-dark-ru.png')

    // Focus anywhere in the card shows it too, glass and all.
    await page.mouse.move(0, 0)
    await card.getByRole('link').focus()
    await expect(button).toHaveCSS('opacity', '1')
    await expect(button).toHaveCSS('backdrop-filter', 'blur(14px)')
  })

  test('list as a table, dark, Russian', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    await expect(page.getByRole('table', { name: 'Загрузки' })).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-list-dark-ru.png')
  })

  test('a torrent started past the queue, marked beside its speed and limits in the table', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list', torrents: DUNE_FORCED })
    await expect(page.getByRole('table', { name: 'Загрузки' }).getByRole('img', { name: 'Вне очереди' })).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-list-past-queue-dark-ru.png')
  })

  // The install card left open where it doesn't show (an installed app, Firefox) takes no room: the
  // column names sit as close under the header as with the card closed, the same screenshot.
  test('a table under an install card that doesn’t show, as with the card closed', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list', installCard: 'unavailable' })
    await expect(page.getByRole('table', { name: 'Загрузки' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Установите Kinopeer' })).toBeHidden()
    await expect(page).toHaveScreenshot('desktop-list-dark-ru.png')
  })

  test('the install card above the table, as far from the header as from the column names', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list', installCard: 'prompt' })
    await expect(page.getByRole('region', { name: 'Установите Kinopeer' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-list-install-card-dark-ru.png')
  })

  test('alternative speed limits on, in the sidebar’s card', async ({ page }) => {
    await openDownloads(page, { altSpeedLimits: true })
    const card = page.getByRole('region', { name: 'qBittorrent' })
    await expect(card.getByRole('button', { name: 'Альт. лимиты', pressed: true })).toBeVisible()
    await expect(card).toHaveScreenshot('desktop-alt-speed-on-dark-ru.png')
  })

  test('the header takes the safe area once, with no strip above it', async ({ page }) => {
    await emulateNotch(page)
    await openDownloads(page, { downloadsView: 'grid' })
    await expect(page).toHaveScreenshot('desktop-grid-safe-area-dark-ru.png')
  })

  test('the header and the column names stay at the top while the table scrolls', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    // As far as the page goes: the first rows pass under the header and the column names.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    await expect(page.getByRole('heading', { level: 1, name: 'Загрузки' })).toBeInViewport()
    await expect(page.getByRole('columnheader', { name: 'Название' })).toBeInViewport()
    await expect(page).toHaveScreenshot('desktop-list-scrolled-dark-ru.png')
  })

  test('a row’s actions as a menu', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await expect(page.getByRole('menu')).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-menu-dark-ru.png')
  })

  // The browser's own events, whose order the menu rests on: the press closes a menu, then `contextmenu` opens one (#908).
  test('a right click opens a row’s menu at the pointer, and the next one moves it to another row, up and left in the corner', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    const name = (title: string) => `Ещё действия: ${title}`
    const row = (title: string) => page.getByRole('row').filter({ has: page.getByRole('button', { name: name(title) }) })
    const menu = page.getByRole('menu')
    await row('Дюна: Часть вторая').click({ button: 'right', position: { x: 150, y: 20 } })
    await expect(menu).toHaveAccessibleName(name('Дюна: Часть вторая'))
    const low = row('Во все тяжкие')
    const { width } = (await low.boundingBox())!
    await low.click({ button: 'right', position: { x: width - 8, y: 50 } })
    await expect(menu).toHaveAccessibleName(name('Во все тяжкие'))
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-right-click-dark-ru.png')
  })

  // The browser would keep the rows in view where they are by scrolling the page, and a scroll closes a menu.
  for (const view of ['list', 'grid'] as const) {
    test(`a right click’s menu stays as a download above the ones in view comes and goes, in the ${view}`, async ({ page }) => {
      const many = Array.from({ length: 60 }, (_, index) => ({ ...TORRENTS[0]!, hash: `many${index}`, name: `Many.${100 + index}`, tags: '', priority: index + 1 }))
      const torrents = [...many]
      await openApp(page, '/', { downloadsView: view, torrents })
      const link = page.getByRole('link', { name: /Many\.\d+/ })
      await expect(link).toHaveCount(60)
      await settle(page)
      // Its own `scroll` comes with the next frame, and would close the menu.
      await page.evaluate(() => new Promise((done) => {
        addEventListener('scroll', () => done(undefined), { once: true })
        window.scrollTo(0, 1200)
      }))
      await page.mouse.click(420, 500, { button: 'right' })
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      const place = await menu.boundingBox()
      torrents.shift()
      await expect(link).toHaveCount(59)
      await expect(menu).toBeVisible()
      torrents.unshift(many[0]!)
      await expect(link).toHaveCount(60)
      await expect(menu).toBeVisible()
      expect(await menu.boundingBox()).toEqual(place)
    })
  }

  // Its width would otherwise depend on the room beside it, and so on where the last render put it.
  test('a right click’s menu near the edge moves once as an error makes it wider, and stays there', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    await page.route('**/torrents/stop', (route) => route.fulfill({ status: 500, headers: BRIDGE_HEADERS, body: '' }))
    await page.mouse.click(1165, 250, { button: 'right' })
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const opened = (await menu.boundingBox())!
    await page.getByRole('menuitem', { name: 'Пауза' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    const widened = (await menu.boundingBox())!
    expect(widened.x).toBeLessThan(opened.x)
    let polls = 0
    page.on('response', (response) => void (response.url().includes('sync/maindata') && (polls += 1)))
    await expect.poll(() => polls, { timeout: 15_000 }).toBeGreaterThan(2)
    expect(await menu.boundingBox()).toEqual(widened)
  })

  // The focus goes back to More, which can be past the window's edge there.
  for (const key of ['Escape', 'Tab']) {
    test(`${key} closes a right click’s menu with the page where it was, on a card partly in view`, async ({ page }) => {
      await openDownloads(page)
      const card = page.getByRole('listitem').last()
      await card.click({ button: 'right', position: { x: 60, y: 60 } })
      const more = card.getByRole('button', { name: /^Ещё действия/ })
      await expect(page.getByRole('menu')).toBeVisible()
      await expect(more).not.toBeInViewport()
      await page.keyboard.press(key)
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(more).toBeFocused()
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
    })
  }

  test('the sort menu and series only', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    await page.getByRole('radio', { name: 'Сериалы' }).click()
    await page.getByRole('button', { name: 'Сортировка: Приоритет' }).click()
    await expect(page.getByRole('menuitemradio', { name: 'Приоритет' })).toHaveAttribute('aria-checked', 'true')
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-sort-dark-ru.png')
  })

  // Every row but the first, for the statuses' chips, as on a phone (#860).
  test('selection beside the sidebar, every status', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    await page.getByRole('button', { name: 'Выбрать', exact: true }).click()
    await page.getByRole('button', { name: 'Выбрать все' }).click()
    await page.getByRole('checkbox', { name: titles('ru')[0] }).first().click()
    await expect(page.getByRole('toolbar', { name: `Выбрано: ${TORRENTS.length - 1}` })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-select-dark-ru.png')
  })

  // Where the row's overlay link lies is CSS, which only the browser sees: a click on the status
  // chip, away from the title, selects the row while selecting and opens its details otherwise.
  test('the row’s overlay takes a click away from the title', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    const row = () => page.getByRole('row').filter({ hasText: 'Оппенгеймер' })
    await page.getByRole('button', { name: 'Выбрать', exact: true }).click()
    const onStatus = async () => {
      const chip = await row().getByText('Пауза').boundingBox()
      const box = await row().boundingBox()
      await row().click({ position: { x: chip!.x - box!.x + 10, y: chip!.y - box!.y + 8 } })
    }
    await onStatus()
    await expect(page.getByRole('checkbox', { name: 'Оппенгеймер' })).toHaveAttribute('aria-checked', 'true')
    await page.getByRole('button', { name: 'Отмена' }).click()

    await onStatus()
    await expect(page).toHaveURL(/\/torrent\//)
    await expect(page.getByRole('dialog')).toBeVisible()
  })

  test('qBittorrent stops answering', async ({ page }) => {
    await openDownloads(page, { goesOffline: true })
    await expect(page.getByText('qBittorrent не отвечает').first()).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-offline-dark-ru.png')
  })

  // #311: on a desktop's width both buttons stay beside the text.
  test('Kinopeer stops answering at all', async ({ page }) => {
    await openDownloads(page, { unreached: 'after-first-poll', serviceWorkerAnswers: true })
    await expect(page.getByRole('button', { name: 'Открыть заново' })).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-offline-unreached-dark-ru.png')
  })

  test.describe('light, English', () => {
    test.use({ locale: 'en-US' })

    test('poster grid', async ({ page }) => {
      await openDownloads(page, { theme: 'light', lang: 'en' })
      await expect(page).toHaveScreenshot('desktop-grid-light-en.png')
    })

    // The table's rows lie on the page's background, not on a surface as a phone's do, so its
    // status chips have contrast of their own to keep (#432).
    test('list as a table', async ({ page }) => {
      await openDownloads(page, { theme: 'light', lang: 'en', downloadsView: 'list' })
      await expect(page.getByRole('table', { name: 'Downloads' })).toBeVisible()
      await expect(page).toHaveScreenshot('desktop-list-light-en.png')
    })
  })
})

test.describe('downloads, narrow desktop', () => {
  test.use(DESKTOP_RAIL)

  test('a modal centered above the on-screen keyboard', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await page.getByRole('menuitem', { name: 'Лимиты скорости' }).click()
    await expect(page.getByRole('dialog', { name: 'Лимиты скорости' })).toBeVisible()
    await openKeyboard(page.getByRole('dialog', { name: 'Лимиты скорости' }), { height: 420 })
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-speed-limits-keyboard-dark-ru.png')
  })

  // An iPad: the footer stands beside the body that scrolls, not pinned in it, and grows with the error (#869).
  test.describe('with a touch screen', () => {
    test.use({ hasTouch: true })

    test('a modal that failed to save keeps its field in view over the error', async ({ page }) => {
      await openDownloads(page, { downloadsView: 'list' })
      await page.route(/\/torrents\/set(Download|Upload)Limit$/, (route) => route.fulfill({ status: 502, headers: BRIDGE_HEADERS, body: 'qBittorrent is unreachable' }))
      await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
      await page.getByRole('menuitem', { name: 'Лимиты скорости' }).click()
      const sheet = page.getByRole('dialog', { name: 'Лимиты скорости' })
      const field = sheet.getByRole('textbox', { name: 'Лимит отдачи, МБ/с' })
      await field.fill('2,5')
      await openKeyboard(sheet, { height: 360 })
      await field.press('Enter')
      const error = sheet.getByRole('alert')
      await expect(error).toBeVisible()
      await expect(field).toBeFocused()
      await expect.poll(async () => (await field.boundingBox())!.y + (await field.boundingBox())!.height - (await error.boundingBox())!.y).toBeLessThanOrEqual(0)
      await settle(page)
      await expect(page).toHaveScreenshot('desktop-speed-limits-failed-dark-ru.png')
    })

    // What an iPad's own keyboard and Safari's bars leave in landscape: too little for the title row too.
    test('a modal that failed to save shows its field, its error and its button whole over a tall keyboard', async ({ page }) => {
      await openDownloads(page, { downloadsView: 'list' })
      await page.route(/\/torrents\/set(Download|Upload)Limit$/, (route) => route.fulfill({ status: 502, headers: BRIDGE_HEADERS, body: 'qBittorrent is unreachable' }))
      await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
      await page.getByRole('menuitem', { name: 'Лимиты скорости' }).click()
      const sheet = page.getByRole('dialog', { name: 'Лимиты скорости' })
      const field = sheet.getByRole('textbox', { name: 'Лимит отдачи, МБ/с' })
      await field.fill('2,5')
      await openKeyboard(sheet, { height: 300 })
      await field.press('Enter')
      const error = sheet.getByRole('alert')
      await expect(error).toBeVisible()
      // One under the other, none over the next, from the modal's top to its bottom.
      await expect.poll(async () => {
        const [modal, input, said, button] = await Promise.all([sheet, field, error, sheet.getByRole('button', { name: 'Сохранить' })].map(async (each) => (await each.boundingBox())!))
        const at = [modal.y, input.y, input.y + input.height, said.y, said.y + said.height, button.y, button.y + button.height, modal.y + modal.height]
        return at.every((y, index) => index === 0 || at[index - 1] <= y + 0.5)
      }).toBe(true)
    })
  })

  test('alternative speed limits on, in the rail', async ({ page }) => {
    await openDownloads(page, { altSpeedLimits: true })
    const status = page.getByRole('region', { name: 'qBittorrent' })
    await expect(status.getByRole('button', { name: 'Альтернативные лимиты скорости', pressed: true })).toBeVisible()
    await expect(status).toHaveScreenshot('rail-alt-speed-on-dark-ru.png')
  })

  test('the status menu, with errors hidden by the picked status', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    await page.getByRole('button', { name: /^Все статусы/ }).click()
    await page.getByRole('menuitemradio', { name: /^Раздаётся/ }).click()
    await page.getByRole('button', { name: /^Статус: Раздаётся/ }).click()
    await expect(page.getByRole('menu')).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('rail-status-dark-ru.png')
  })
})

test.describe('downloads, full HD', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test('the table with its size column', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    await expect(page.getByRole('columnheader', { name: 'Размер' })).toBeVisible()
    await expect(page).toHaveScreenshot('full-hd-list-dark-ru.png')
  })

  // Every other shot is in the queue order, ascending: this one shows a column's sort descending, in
  // the header and on the direction button's icon, with another column's name hovered and a third
  // one's focus ring.
  test('sorted by a column’s header', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    await page.getByRole('button', { name: 'Размер' }).click()
    await expect(page.getByRole('columnheader', { name: 'Размер' })).toHaveAttribute('aria-sort', 'descending')
    // A key press brings focus rings back after the click; Shift+Tab moves to the previous column.
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByRole('button', { name: 'Осталось' })).toBeFocused()
    await page.getByRole('button', { name: 'Название' }).hover()
    await settle(page)
    await expect(page).toHaveScreenshot('full-hd-sorted-dark-ru.png')
  })
})

test.describe('downloads, labelled sidebar at its narrowest', () => {
  test.use({ viewport: { width: 1100, height: 800 } })

  test('the table keeps room for the title', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'list' })
    await expect(page.getByRole('columnheader', { name: 'Осталось' })).toBeHidden()
    await expect(page).toHaveScreenshot('labelled-list-dark-ru.png')
  })
})

// The scroll lock is for touch screens (pointer: coarse), which hasTouch makes this Chromium one.
test.describe('downloads, phone with a touch screen', () => {
  test.use({ hasTouch: true })

  // This Chromium runs with reduced motion, where base.css cuts every transition out. A margin on
  // <body> still on its way back would shorten the page under the scroll back.
  test('the list comes back to its end once a sheet with a field is closed', async ({ page }) => {
    await openDownloads(page, { downloadsView: 'grid' })
    const end = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight)
      return window.scrollY
    })
    expect(end).toBeGreaterThan(0)
    await settle(page)

    await page.getByRole('button', { name: /^Ещё действия:/ }).last().click()
    await page.getByRole('button', { name: 'Перенести файлы…' }).click()
    const sheet = page.getByRole('dialog', { name: 'Перенести файлы' })
    await expect(sheet).toBeVisible()
    // The pin's own transition over, or how soon Escape comes decides what this test can see.
    await page.waitForFunction(() => document.body.getAnimations().length === 0)
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    // A cancel comes back to the More menu it was opened from (#759), which Escape closes in turn.
    const menu = page.getByRole('dialog', { name: /./ })
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(end)
  })

  /**
   * A finger on a row's card moves it to the left, by the browser's own scroll, which snaps it open
   * once the finger's up. Not `synthesizeScrollGesture`: in the Playwright image it scrolls nothing.
   */
  async function drag(page: Page, row: Locator, to: number, from = 300) {
    const box = (await row.boundingBox())!
    const y = box.y + box.height / 2
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] })
    await touch('touchStart', from)
    for (let x = from; x !== to; ) await touch('touchMove', (x += Math.sign(to - x) * 20))
    return { y, up: () => touch('touchEnd') }
  }
  async function swipe(page: Page, row: Locator) {
    await (await drag(page, row, 160)).up()
  }
  const rowOf = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title })
  const pause = (row: Locator) => row.getByRole('button', { name: 'Пауза', includeHidden: true })

  test('a row swiped left uncovers its shortcuts, one row at a time, however soon the next one is swiped', async ({ page }) => {
    await openDownloads(page)
    // The one in the shot is stopped, for the longer of the two labels.
    const [first, second] = [rowOf(page, 'Разделение'), rowOf(page, 'Оппенгеймер')]
    await page.evaluate(() => window.scrollTo(0, 500))
    await swipe(page, first)
    // Stopped before it lifts, so it's the snap that takes the row the rest of the way, not the fling.
    const finger = await drag(page, second, 160)
    await page.waitForTimeout(300)
    await finger.up()
    await expect(pause(first)).toHaveCount(0)
    await settle(page)
    await expect(page).toHaveScreenshot('row-swiped-dark-ru.png')

    // What the finger lands on is the shortcut, not the row it's in.
    await second.getByRole('button', { name: 'Удалить', includeHidden: true }).click()
    await expect(page.getByRole('alertdialog', { name: 'Удалить торрент?' })).toBeVisible()
    await expect(second.locator('.dl-swipe-actions')).toHaveCount(0)
  })

  for (const lang of ['ru', 'en'] as const) {
    test(`the shortcuts’ labels keep clear of their buttons’ edges, and the buttons of the card, ${lang}`, async ({ page }) => {
      await openDownloads(page, { lang })
      for (const release of ['Dune.Part.Two.2024', 'Oppenheimer.2023']) {
        const row = rowOf(page, release)
        await row.scrollIntoViewIfNeeded()
        await swipe(page, row)
        const scroller = row.locator('.dl-swipe')
        await expect.poll(() => scroller.evaluate((element) => element.scrollWidth - element.clientWidth - element.scrollLeft)).toBeLessThan(1)
        const { card, buttons, end, least } = await scroller.evaluate((element) => {
          const sides = (box: DOMRect) => ({ left: box.left, right: box.right })
          const label = document.createRange()
          return {
            end: element.getBoundingClientRect().right,
            least: parseFloat(getComputedStyle(element).getPropertyValue('--space-2')),
            card: sides(element.querySelector('.ks-dl')!.getBoundingClientRect()),
            buttons: [...element.querySelectorAll('.dl-swipe-actions button')].map((button) => {
              label.selectNode(button.lastChild!)
              return { text: button.textContent, button: sides(button.getBoundingClientRect()), label: sides(label.getBoundingClientRect()) }
            }),
          }
        })
        expect(buttons).toHaveLength(2)
        for (const { text, button, label } of buttons) {
          expect(label.left - button.left, `before ${text}`).toBeGreaterThanOrEqual(least)
          expect(button.right - label.right, `after ${text}`).toBeGreaterThanOrEqual(least)
        }
        // The room the row scrolls into holds both: the open card is clear of the first one.
        expect(Math.round(buttons[0]!.button.left - card.right), `between the card and ${buttons[0]!.text}`).toBe(least)
        expect(Math.round(end - buttons[1]!.button.right), `after the last one, ${release}`).toBe(2 * least)
      }
    })
  }

  // React puts the rows between two that change places into the list anew, and the browser starts
  // the scroll of each over (#904).
  for (const [what, order] of [
    ['others change places around it', ['a6', 'a2', 'a3', 'a4', 'a5', 'a1', 'a7', 'a8', 'a9']],
    ['it moves down the list', ['a1', 'a2', 'a4', 'a5', 'a3', 'a6', 'a7', 'a8', 'a9']],
  ] as const) {
    test(`a row stays open as the poll has ${what}`, async ({ page }) => {
      await openDownloads(page)
      const row = rowOf(page, 'Всё везде и сразу')
      await swipe(page, row)
      const left = () => row.locator('.dl-swipe').evaluate((element) => element.scrollLeft)
      await expect.poll(left).toBe(168)
      const torrents = Object.fromEntries(order.map((hash, at) => [hash, { priority: at + 1 }]))
      await page.route('**/sync/maindata*', (route) => route.fulfill({ json: { rid: 9, torrents } }))
      await expect.poll(() => page.locator('.dl-swipe').evaluateAll((rows) => rows.map((each) => (each as HTMLElement).dataset.hash))).toEqual(order)
      expect(await left()).toBe(168)
      await expect(pause(row)).toHaveCount(1)
      // Open for the taps too: one on another row only closes it.
      await rowOf(page, 'Сёгун').getByRole('link').click()
      await expect(pause(row)).toHaveCount(0)
      expect(new URL(page.url()).pathname).toBe('/')
    })
  }

  // The browser scrolls the page itself then, to keep the view in place.
  for (const [what, to] of [
    ['', undefined],
    [', dragged a little to the right before', 340],
    [', dragged a little to the left before', 260],
  ] as const) {
    test(`a row stays open as a row above the view goes${what}, until another is touched`, async ({ page }) => {
      await openDownloads(page)
      await page.evaluate(() => window.scrollTo(0, 500))
      const row = rowOf(page, 'Разделение')
      await swipe(page, row)
      const left = () => row.locator('.dl-swipe').evaluate((element) => element.scrollLeft)
      await expect.poll(left).toBe(168)
      if (to) {
        // Held before it lifts: two moves in no time at all, which no finger makes, close it in Chromium.
        const finger = await drag(page, row, to)
        await page.waitForTimeout(100)
        await finger.up()
        await expect.poll(left).toBe(168)
      }
      await page.route('**/sync/maindata*', (route) => route.fulfill({ json: { rid: 9, torrents: { a1: { priority: 99 } } } }))
      await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(500)
      // Longer than a row takes to slide back.
      await page.waitForTimeout(500)
      expect(await left()).toBe(168)
      await drag(page, rowOf(page, 'Оппенгеймер'), 280)
      await expect(pause(row)).toHaveCount(0)
    })
  }

  test('a row’s card lies over its shortcuts while the finger moves it', async ({ page }) => {
    await openDownloads(page)
    const row = rowOf(page, 'Дюна: Часть вторая')
    const { y } = await drag(page, row, 240)
    // Where the finger is there's still the card, though Pause is under it already.
    await expect(pause(row)).toHaveCount(1)
    expect((await pause(row).boundingBox())!.x).toBeLessThan(240)
    expect(await page.evaluate((y) => document.elementFromPoint(240, y)!.closest('.ks-dl, .dl-swipe-actions')!.className, y)).toBe('ks-dl')
  })

  test('the sort sheet closes when dragged down by its top, and the list behind it stays put', async ({ page }) => {
    await openDownloads(page)
    await page.getByRole('button', { name: 'Сортировка: Приоритет' }).click()
    const sheet = page.getByRole('dialog', { name: 'Сортировка и фильтр' })
    await expect(sheet).toBeVisible()
    await settle(page)
    await atRest(sheet)
    expect(await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 600)).toBe(true)

    // A wheel over the backdrop stands in for a finger: both scrolled the page under a modal <dialog>.
    // What it did shows below, once the sheet is closed.
    await page.mouse.move(195, 40)
    await page.mouse.wheel(0, 600)

    // Sheet.test.tsx owns when a drag closes the sheet; this sees what jsdom can't: the real <dialog>
    // and pointer capture keeping the moves on the title once the pointer leaves it. A mouse sends no
    // touch input, so touch-action stays with the real-phone blind spot.
    const title = sheet.getByRole('heading', { name: 'Сортировка и фильтр' })
    const box = await title.boundingBox()
    if (!box) throw new Error('The sheet has no title')
    await page.mouse.move(box.x + 10, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + 10, box.y + 300, { steps: 10 })
    await page.mouse.up()
    await expect(sheet).toBeHidden()

    // A shorter wheel now scrolls the page by just that much, so the first one under the sheet did
    // nothing (it would have left the page at 600 or more), and this one being handled means that one
    // was too.
    await page.mouse.wheel(0, 200)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(200)
  })
})
