import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { DESKTOP, openApp, settle, type AppOptions } from './app.ts'
import { textContrasts } from './contrast.ts'

/**
 * The headers that lie on the title's own poster, blurred: their text keeps WCAG AA's contrast over
 * any poster, in both themes (#866). No screenshot says so, and axe leaves out text over an image.
 */

/** The posters each theme's text would be lost on, and a pure color, the furthest a tint goes from gray. */
const POSTERS = { dark: ['white', 'blue'], light: ['black', 'blue'] } as const

/** The header's texts under the contrast AA asks, as a failure names them; its `named` texts have to be there. */
async function expectReadable(header: Locator, named: string[]) {
  await expect(header).toBeVisible()
  await settle(header.page())
  const contrasts = await textContrasts(header)
  expect(contrasts.map(({ text }) => text)).toEqual(expect.arrayContaining(named))
  expect(contrasts.filter(({ ratio, asked }) => ratio < asked).map(({ text, ratio, asked }) => `${text}: ${ratio.toFixed(2)}, not ${asked}`)).toEqual([])
}

async function openTitle(page: Page, options: AppOptions) {
  await openApp(page, '/title/movie/693134', options)
  await expect(page.getByRole('button', { name: /^В загрузках/ })).toBeVisible()
}

for (const theme of ['dark', 'light'] as const) {
  for (const posters of POSTERS[theme]) {
    test(`a title's header over a ${posters} poster, ${theme}`, async ({ page }) => {
      await openTitle(page, { theme, posters })
      await expectReadable(page.locator('.title-head'), ['Дюна: Часть вторая', 'Dune: Part Two', 'TMDB'])
    })

    test(`a torrent's header over a ${posters} poster, ${theme}`, async ({ page }) => {
      await openApp(page, '/torrent/a2', { theme, posters })
      await expect(page.getByRole('heading', { level: 1, name: 'Сёгун' })).toBeVisible()
      await expectReadable(page.locator('.torrent-head'), ['Сёгун'])
    })

    test.describe('desktop', () => {
      test.use(DESKTOP)

      test(`a title's header over a ${posters} poster, ${theme}`, async ({ page }) => {
        await openTitle(page, { theme, posters })
        await expectReadable(page.locator('.title-dhero'), ['Назад', 'Дюна: Часть вторая', 'Dune: Part Two', 'TMDB'])
      })

      // Its text lies low in the header, where the fade alone would do over a pure color.
      if (posters === 'blue') return

      test(`a torrent's drawer over a ${posters} poster, ${theme}`, async ({ page }) => {
        await openApp(page, '/torrent/a2', { theme, posters })
        await expect(page.getByRole('dialog', { name: 'Сёгун' })).toBeVisible()
        await expectReadable(page.locator('.torrent-head'), ['Сёгун'])
      })
    })
  }
}
