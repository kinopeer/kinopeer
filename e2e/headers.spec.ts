import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { DESKTOP, emulateNotch, NOTCH_TOP, openApp, settle, showWholePage, type AppOptions } from './app.ts'
import { iconContrasts, textContrasts } from './contrast.ts'
import { LONG_OVERVIEW_ID, TORRENTS } from './fixtures.ts'

/**
 * The headers that lie on the title's own poster, blurred: their text keeps WCAG AA's contrast over
 * any poster, in both themes (#866). No screenshot says so, and axe leaves out text over an image.
 */

/**
 * The posters each theme's text is the nearest to being lost on: the lightest or the darkest, and the
 * pure colors that leave it the least contrast, since a hue moves the background's luminance too.
 */
const POSTERS = { dark: ['white', 'red', 'lime'], light: ['black', 'magenta'] } as const

// Long names, whose first lines lie high in the header, where the fade covers the poster the least.
const ORIGINAL_NAME = 'Borat Subsequent Moviefilm: Delivery of Prodigious Bribe'
const RELEASE_NAME = `Shogun.S01.${'2160p.DSNP.WEB-DL.DDP5.1.Atmos.DV.HDR10.H.265.MULTi.SUBS.'.repeat(3)}REPACK-GRPA`
const torrents = TORRENTS.map((torrent) => (torrent.hash === 'a2' ? { ...torrent, name: RELEASE_NAME } : torrent))

/** Scrolls until the bottom of the page's own name is `under` px under the bar's lower edge (over it when negative). */
async function scrollName(page: Page, under: number) {
  await page.evaluate(async (under) => {
    // Room to scroll, on a page however short.
    document.querySelector('main')!.style.minHeight = '300vh'
    const name = document.querySelector('h1')!.getBoundingClientRect()
    // The bar has no role of its own.
    window.scrollBy(0, name.bottom - document.querySelector('.page-bar')!.getBoundingClientRect().bottom + under)
    // The scroll reaches what it drives with the next frame.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  }, under)
}

/** The header's texts under the contrast AA asks, as a failure names them; its `named` texts have to be there. */
async function expectReadable(header: Locator, named: string[]) {
  await expect(header).toBeVisible()
  await settle(header.page())
  const contrasts = await textContrasts(header)
  expect(contrasts.map(({ text }) => text)).toEqual(expect.arrayContaining(named))
  expect(contrasts.filter(({ ratio, asked }) => ratio < asked).map(({ text, ratio, asked }) => `${text}: ${ratio.toFixed(2)}, not ${asked}`)).toEqual([])
}

async function openTitle(page: Page, options: AppOptions) {
  await openApp(page, `/title/movie/${LONG_OVERVIEW_ID}`, { ...options, originalName: ORIGINAL_NAME })
  await expect(page.getByRole('button', { name: /^В загрузках/ })).toBeVisible()
}

for (const theme of ['dark', 'light'] as const) {
  for (const posters of POSTERS[theme]) {
    test.describe('320px phone', () => {
      test.use({ viewport: { width: 320, height: 700 } })

      test(`a title's header over a ${posters} poster, ${theme}`, async ({ page }) => {
        await openTitle(page, { theme, posters })
        await expectReadable(page.locator('.title-head'), ['Оппенгеймер', ORIGINAL_NAME, 'TMDB'])
      })

      test(`a torrent's header over a ${posters} poster, ${theme}`, async ({ page }) => {
        await openApp(page, '/torrent/a2', { theme, posters, torrents })
        await expect(page.getByRole('heading', { level: 1, name: 'Сёгун' })).toBeVisible()
        await expectReadable(page.locator('.torrent-head'), ['Сёгун', RELEASE_NAME])
      })
    })

    test.describe('desktop', () => {
      test.use(DESKTOP)

      test(`a title's header, its overview opened, over a ${posters} poster, ${theme}`, async ({ page }) => {
        await openTitle(page, { theme, posters })
        await page.getByRole('button', { name: 'Подробнее' }).click()
        // The header is taller than the screen then.
        await showWholePage(page)
        await expectReadable(page.locator('.title-dhero'), ['Назад', 'Оппенгеймер', ORIGINAL_NAME, 'TMDB', 'Свернуть'])
      })

      test(`a torrent's drawer over a ${posters} poster, ${theme}`, async ({ page }) => {
        await openApp(page, '/torrent/a2', { theme, posters, torrents })
        await expect(page.getByRole('dialog', { name: 'Сёгун' })).toBeVisible()
        await expectReadable(page.locator('.torrent-head'), ['Сёгун', RELEASE_NAME])
      })
    })
  }
}

/** The bar over the page on a phone (#903). jsdom has no scroll timelines, so what it shows is seen only here. */
test.describe('the bar on a phone', () => {
  const pages = [
    { what: 'a title', path: `/title/movie/${LONG_OVERVIEW_ID}`, name: 'Оппенгеймер', shot: 'title' },
    { what: 'a torrent', path: '/torrent/a2', name: 'Сёгун', shot: 'torrent' },
  ]
  /** The name in the bar, hidden from the accessibility tree: the page's `h1` says it. */
  const barName = (page: Page) => page.locator('.page-bar-name')

  for (const { what, path, name, shot } of pages) {
    // Reduced motion shortens every animation to 1ms, which must not reach one that has no time of its own.
    for (const reducedMotion of ['reduce', 'no-preference'] as const) {
      test(`${what}'s takes the page's background and its name as it scrolls, and gives them back, motion: ${reducedMotion}`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion })
        await openApp(page, path)
        const heading = page.getByRole('heading', { level: 1, name })
        await expect(heading).toBeVisible()
        await settle(page)
        const back = page.getByRole('button', { name: 'Назад' })
        const at = await back.boundingBox()
        await expect(barName(page)).toHaveCSS('opacity', '0')
        // The page's, not the bar's, between the buttons.
        const inBar = () => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)!.closest('.page-bar') !== null, { x: 195, y: at!.y + at!.height / 2 })
        await expect.poll(inBar).toBe(false)

        // Its last line still in view.
        await scrollName(page, -8)
        await expect.poll(inBar).toBe(true)
        await expect(barName(page)).toHaveCSS('opacity', '0')

        await scrollName(page, 40)
        await expect(barName(page)).toHaveText(name)
        await expect(barName(page)).toHaveCSS('opacity', '1')
        expect(await back.boundingBox()).toEqual(at)

        await page.evaluate(() => window.scrollTo(0, 0))
        await expect(barName(page)).toHaveCSS('opacity', '0')
        await expect.poll(inBar).toBe(false)
      })
    }

    for (const theme of ['dark', 'light'] as const) {
      test(`${what}'s over a page scrolled under it, on a notched 320px phone, ${theme}, Russian`, async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 700 })
        await openApp(page, path, { theme, posters: theme === 'dark' ? 'white' : 'black' })
        await emulateNotch(page)
        await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
        await settle(page)
        await scrollName(page, 40)
        await expectReadable(page.locator('.page-bar'), [name])
        await expect(page).toHaveScreenshot(`bar-${shot}-320-${theme}-ru.png`)
      })
    }
  }

  test('a name longer than a 320px phone is cut in its one line, beside More', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    // Matched to no title, so its release name is the page's.
    await openApp(page, '/torrent/a9', { torrents: TORRENTS.map((torrent) => (torrent.hash === 'a9' ? { ...torrent, name: RELEASE_NAME } : torrent)) })
    await expect(page.getByRole('heading', { level: 1, name: RELEASE_NAME })).toBeVisible()
    await settle(page)
    await scrollName(page, 40)
    await expect(barName(page)).toHaveCSS('opacity', '1')
    const { cut, height, end } = await barName(page).evaluate((name) => ({
      cut: name.scrollWidth > name.clientWidth,
      height: name.getBoundingClientRect().height,
      end: name.getBoundingClientRect().right,
    }))
    expect(cut).toBe(true)
    expect(height).toBeLessThan(30)
    const more = (await page.getByRole('button', { name: /^Ещё действия/ }).boundingBox())!
    expect(more).toMatchObject({ width: 44, height: 44, x: 320 - 8 - 44 })
    expect(end).toBeLessThanOrEqual(more.x)
  })

  // Its own color on the page's background, darker in the light theme than the one it has on the glass.
  test('More’s dot, over a page scrolled under the bar, is the accent, light', async ({ page }) => {
    await openApp(page, '/torrent/a9', { theme: 'light' })
    await expect(page.getByRole('button', { name: /^Ещё действия/ })).toHaveAccessibleDescription('Торрент не сопоставлен с фильмом или сериалом')
    await settle(page)
    const accent = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'))
      probe.style.color = 'var(--accent)'
      const { color } = getComputedStyle(probe)
      probe.remove()
      return color
    })
    // The dot has no role of its own.
    const dot = page.locator('.page-bar .ks-icon-btn-dot')
    await expect(dot).not.toHaveCSS('background-color', accent)
    await scrollName(page, 40)
    await expect(dot).toHaveCSS('background-color', accent)
  })

  // Nothing but a message, under the bar by the page's own padding: Back stays where it is on every page.
  for (const { what, path, message } of [
    { what: 'a title', path: '/title/movie/999999999', message: 'Не нашли такой фильм или сериал' },
    { what: 'a torrent', path: '/torrent/ffff', message: 'Торрент не найден' },
  ]) {
    test(`Back over a page that says ${what} isn't there is where it is on any other, the message under it, on a notched phone`, async ({ page }) => {
      const back = page.getByRole('button', { name: 'Назад' })
      await emulateNotch(page)
      await openApp(page, '/torrent/a2')
      await expect(page.getByRole('heading', { level: 1, name: 'Сёгун' })).toBeVisible()
      await settle(page)
      const at = await back.boundingBox()
      expect(at!.y).toBeGreaterThan(NOTCH_TOP)
      await page.goto(path)
      await expect(page.getByText(message)).toBeVisible()
      await settle(page)
      expect(await back.boundingBox()).toEqual(at)
      const { bar, start } = await page.evaluate(() => {
        const bar = document.querySelector('.page-bar')!
        return { bar: bar.getBoundingClientRect().bottom, start: bar.nextElementSibling!.getBoundingClientRect().top }
      })
      expect(start - bar).toBe(16)
    })
  }

  // The bar covers the page's top, but its own buttons are in view there: reaching one mustn't scroll to it.
  test('More opened over a page scrolled down, and closed, leaves the page where it was', async ({ page }) => {
    await openApp(page, '/torrent/a2')
    await expect(page.getByRole('heading', { level: 1, name: 'Сёгун' })).toBeVisible()
    await settle(page)
    await scrollName(page, 40)
    const at = await page.evaluate(() => window.scrollY)
    expect(at).toBeGreaterThan(0)
    await page.getByRole('button', { name: /^Ещё действия/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(await page.evaluate(() => window.scrollY)).toBe(at)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    expect(await page.evaluate(() => window.scrollY)).toBe(at)
  })

  test('the badge takes the page to the In downloads block, clear of the bar', async ({ page }) => {
    await openApp(page, `/title/movie/${LONG_OVERVIEW_ID}`)
    const block = page.getByRole('region', { name: /^В загрузках/ })
    await expect(block).toBeVisible()
    await settle(page)
    // Room under it, so it can get to the top.
    await page.evaluate(() => (document.querySelector('main')!.style.paddingBottom = '100vh'))
    await page.getByRole('button', { name: /^В загрузках/ }).click()
    const gap = () => page.evaluate(() => document.querySelector('.title-dls')!.getBoundingClientRect().top - document.querySelector('.page-bar')!.getBoundingClientRect().bottom)
    await expect.poll(gap).toBeGreaterThanOrEqual(0)
    expect(await gap()).toBeLessThan(40)
  })

  // The page clips nothing at its sides, so its bar can stick (TitleScreen.css): what doesn't fit would
  // scroll it sideways. A release with a gap in its seasons lists each of them in its badge.
  test('a release of many seasons in the In downloads block keeps to the page, on a 320px phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    const name = 'Shogun.S01-S08.S10-S18.1080p.WEB-DL-GRPA'
    await openApp(page, '/title/tv/126308', { torrents: TORRENTS.map((torrent) => (torrent.hash === 'a2' ? { ...torrent, name } : torrent)) })
    const block = page.getByRole('region', { name: /^В загрузках/ })
    await expect(block.getByText(/^S01, S02, .*S18$/)).toBeVisible()
    // To the block alone, so nothing scrolls sideways to a badge that's out of the page.
    await block.evaluate((section) => section.scrollIntoView({ inline: 'start' }))
    await expect(block.getByText('1080p', { exact: true })).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
  })

  // The torrent's, whose poster passes right behind Back, and which has More too. Wherever the page is
  // stopped: on the glass, as the background comes and as the glass goes.
  for (const theme of ['dark', 'light'] as const) {
    for (const posters of ['white', 'black'] as const) {
      test(`its buttons read over a ${posters} poster at every point of the way, ${theme}`, async ({ page }) => {
        await openApp(page, '/torrent/a2', { theme, posters })
        await expect(page.getByRole('heading', { level: 1, name: 'Сёгун' })).toBeVisible()
        await settle(page)
        const lost: string[] = []
        // The name is 28px tall and the buttons change along the 24px from where it reaches the bar.
        for (let under = -32; under <= 0; under += 2) {
          await scrollName(page, under)
          for (const { text, ratio, asked } of await iconContrasts(page.locator('.page-bar'))) {
            if (ratio < asked) lost.push(`${text} at ${under}px: ${ratio.toFixed(2)}, not ${asked}`)
          }
        }
        expect(lost).toEqual([])
      })
    }
  }
})
