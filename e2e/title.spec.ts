import type { Page, Route } from '@playwright/test'
import { expect, test } from './test.ts'
import { BRIDGE_HEADERS, DESKTOP, openApp, settle, showWholePage, type AppOptions } from './app.ts'
import { LONG_OVERVIEW_ID } from './fixtures.ts'

async function openTitle(page: Page, path: string, name: string, options: AppOptions = {}) {
  await openApp(page, path, options)
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  // The whole page, so the screenshot shows the row and the "In downloads" block under it at the
  // end: recommendations for a movie, similar titles for a series (see the mocks).
  await expect(page.getByRole('region', { name: /^В загрузках/ })).toBeVisible()
  await expect(page.getByRole('region', { name: /^(Рекомендации|Похожее)$/ })).toBeVisible()
  await showWholePage(page)
}

/**
 * The movie's page opened from its torrent's menu in Downloads, which knows no rating and no overview,
 * while `answer` settles what the page asks TMDB, or leaves it unanswered (#900).
 */
async function openFromTorrent(page: Page, answer: (route: Route) => unknown) {
  await openApp(page, '/')
  await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
  await page.route((url) => url.pathname === '/tmdb/movie/693134', answer)
  // A menu's item on desktop, a link in the sheet on a phone.
  await page.getByRole('menuitem', { name: 'Страница фильма' }).or(page.getByRole('link', { name: 'Страница фильма' })).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Дюна: Часть вторая' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^В загрузках/ })).toBeVisible()
  // Off the item just pressed, so nothing under it shows its hover state.
  await page.mouse.move(0, 0)
}

const unanswered = () => {}
const tmdbFails = (route: Route) => route.fulfill({ status: 502, headers: BRIDGE_HEADERS, contentType: 'application/json', body: '{}' })

/** What the link knew, with skeletons for the rest. */
async function shootStart(page: Page, name: string) {
  await openFromTorrent(page, unanswered)
  // Skeletons are decorative: only their class finds them.
  await expect(page.locator('.title-skel-overview')).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot(name)
}

/** What the link knew, why the rest isn't there, and the title's downloads. */
async function shootStartFailed(page: Page, name: string) {
  await openFromTorrent(page, tmdbFails)
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible()
  await expect(page.getByRole('region', { name: /^В загрузках/ })).toBeVisible()
  await showWholePage(page)
  await expect(page).toHaveScreenshot(name)
}

test('opened from a torrent, while TMDB answers, dark, Russian', async ({ page }) => shootStart(page, 'start-dark-ru.png'))

test('opened from a torrent, TMDB failing, dark, Russian', async ({ page }) => shootStartFailed(page, 'start-failed-dark-ru.png'))

test('movie, dark, Russian', async ({ page }) => {
  await openTitle(page, '/title/movie/693134', 'Дюна: Часть вторая')
  await expect(page).toHaveScreenshot('movie-dark-ru.png')
})

// The poster is narrower there, so a usual title's long word has its room (#858).
test('a title of one long word on a 320px phone, dark, Russian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await openApp(page, '/title/movie/157336')
  await expect(page.getByRole('heading', { level: 1, name: 'Интерстеллар' })).toBeVisible()
  await expect(page.getByRole('region', { name: /^В загрузках/ })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('long-word-320-dark-ru.png')
})

test('series, dark, Russian', async ({ page }) => {
  await openTitle(page, '/title/tv/126308', 'Сёгун')
  await expect(page).toHaveScreenshot('series-dark-ru.png')
})

test('the pinned Find releases bar meets the tab bar while the page scrolls under it', async ({ page }) => {
  await openApp(page, '/title/tv/126308')
  const related = page.getByRole('region', { name: 'Похожее' })
  await expect(related).toBeVisible()
  await settle(page)
  // The similar titles' posters under the pinned bar and the tab bar, so a gap between them shows.
  await related.evaluate((row) => window.scrollTo(0, row.getBoundingClientRect().top + window.scrollY - 500))
  // The bar has no role of its own: its class is the opaque background that has to reach the tab bar.
  const bar = await page.locator('.title-actions').boundingBox()
  const tabs = await page.getByRole('navigation', { name: 'Основное' }).boundingBox()
  expect(bar!.y + bar!.height).toBe(tabs!.y)
  await expect(page).toHaveScreenshot('series-scrolled-dark-ru.png')
})

test.describe('desktop', () => {
  test.use(DESKTOP)

  test('opened from a torrent, while TMDB answers, dark, Russian', async ({ page }) => shootStart(page, 'desktop-start-dark-ru.png'))

  test('opened from a torrent, TMDB failing, dark, Russian', async ({ page }) => shootStartFailed(page, 'desktop-start-failed-dark-ru.png'))

  test('movie, dark, Russian', async ({ page }) => {
    await openTitle(page, '/title/movie/693134', 'Дюна: Часть вторая')
    await expect(page).toHaveScreenshot('desktop-movie-dark-ru.png')
  })

  // The header lies on the poster too, blurred; the badge keeps a fill of its own there (#862), which
  // axe can judge its text on.
  test('In downloads in the header over a white poster', async ({ page }) => {
    await openTitle(page, '/title/movie/693134', 'Дюна: Часть вторая', { posters: 'white' })
    await expect(page.getByRole('button', { name: /^В загрузках/ })).toHaveScreenshot('desktop-in-downloads-white-poster-dark-ru.png')
  })

  test('series, dark, Russian', async ({ page }) => {
    await openTitle(page, '/title/tv/126308', 'Сёгун')
    await expect(page).toHaveScreenshot('desktop-series-dark-ru.png')
  })

  test.describe('light, English', () => {
    test.use({ locale: 'en-US' })

    // The header is the poster's hue in the theme's own lightness (#866), and the badge on it follows the theme too.
    test('movie', async ({ page }) => {
      await openApp(page, '/title/movie/693134', { theme: 'light', lang: 'en' })
      await expect(page.getByRole('button', { name: /^In downloads/ })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Recommendations' })).toBeVisible()
      await showWholePage(page)
      await expect(page).toHaveScreenshot('desktop-movie-light-en.png')
    })
  })

  test('a long overview is cut to a few lines, and Show more opens it', async ({ page }) => {
    await openTitle(page, `/title/movie/${LONG_OVERVIEW_ID}`, 'Оппенгеймер')
    await expect(page).toHaveScreenshot('desktop-long-overview-dark-ru.png')
    await page.getByRole('button', { name: 'Подробнее' }).click()
    await expect(page.getByRole('button', { name: 'Свернуть' })).toBeVisible()
    await showWholePage(page)
    await expect(page).toHaveScreenshot('desktop-long-overview-open-dark-ru.png')
  })
})
