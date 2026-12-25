import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { DESKTOP, openApp, settle, showWholePage, type AppOptions } from './app.ts'
import { textContrasts } from './contrast.ts'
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
