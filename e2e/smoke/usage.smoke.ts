import type { Page, Request } from '@playwright/test'
import { POSTHOG_PROJECT_KEY } from '../../src/logic/telemetryConfig.ts'
import { asOfficialBuild } from '../officialBuild.ts'
import { PROXY_DENIED_HEADER, resetStand, standState } from './control.ts'
import { expect, test } from './test.ts'

// The service worker would take the page's requests past `page.route`, which then couldn't keep the
// batch from Kinopeer's PostHog project.
test.use({ serviceWorkers: 'block' })

// Back to the stand without usage statistics, so a stand kept up locally (`reuseExistingServer`)
// sends no heartbeat of its own once this journey is done, passed or failed.
test.afterEach(async () => {
  await resetStand()
})

/** Hides the page, as switching to another tab or app does, which the page sends its queue on. */
async function hide(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

interface Batch {
  api_key: string
  batch: { event: string; distinct_id: string; properties: Record<string, unknown> }[]
}

/**
 * `main.tsx`'s `startUsageStatistics` in the built app, which no unit test runs (#668): with usage
 * statistics on and the install told, the screens opened are sent as the page is hidden, one batch
 * to Kinopeer's own relay under the install's ID. The batch is answered here, so nothing leaves the test.
 */
test('the page sends the screens opened to Kinopeer’s relay as it is hidden', async ({ page }) => {
  await resetStand({ usageStatistics: true })
  await asOfficialBuild(page)
  const batches: Request[] = []
  await page.route('**/relay/posthog/batch/', async (route) => {
    batches.push(route.request())
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"Ok"}' })
  })
  const refused: string[] = []
  page.on('response', (response) => {
    if (response.headers()[PROXY_DENIED_HEADER]) refused.push(response.url())
  })

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Загрузки' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Основное' }).getByRole('link', { name: 'Поиск' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Поиск' })).toBeVisible()
  // Opening a screen sends nothing of its own: the events wait for the page to be hidden.
  expect(batches).toEqual([])

  await hide(page)
  await expect.poll(() => batches.length).toBe(1)
  const [request] = batches
  expect(new URL(request.url()).origin).toBe(new URL(page.url()).origin)
  const body = JSON.parse(request.postData() ?? '') as Batch
  const { settings } = await standState()
  expect(body.api_key).toBe(POSTHOG_PROJECT_KEY)
  expect(body.batch).toEqual([
    expect.objectContaining({ event: '$pageview', distinct_id: settings?.installId, properties: expect.objectContaining({ $pathname: '/' }) }),
    expect.objectContaining({ event: '$pageview', distinct_id: settings?.installId, properties: expect.objectContaining({ $pathname: '/search' }) }),
  ])
  expect(refused).toEqual([])
})

/** The build a checkout makes, as `npm start` serves it: both switches on and the install told, it sends nothing (#838). */
test('a checkout’s own build sends neither the screens opened nor an error', async ({ page }) => {
  await resetStand({ usageStatistics: true, errorReports: true })
  const sent: string[] = []
  await page.route('**/relay/**', async (route) => {
    sent.push(route.request().url())
    await route.fulfill({ status: 200, body: '{}' })
  })
  const thrown = page.waitForEvent('pageerror')

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Загрузки' })).toBeVisible()
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('The Matrix')
    })
  })
  await thrown
  await hide(page)
  // The server tells the build the same way: it sends no heartbeat, so it has none to show.
  const heartbeat = await page.evaluate(() => fetch('/api/telemetry/heartbeat').then((response) => response.json() as Promise<unknown>))
  expect(heartbeat).toBeNull()
  expect(sent).toEqual([])
})

/**
 * The other journeys' stand: usage statistics turned off in the server's environment, so none of
 * them sends to Kinopeer's PostHog project, the page's batches or the server's heartbeat (#668).
 */
test('the stand has usage statistics off unless a journey turns them on', async ({ page }) => {
  await resetStand()
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Загрузки' })).toBeVisible()
  const usage = await page.evaluate(() =>
    fetch('/api/settings').then((response) => response.json() as Promise<{ telemetry: { usage: unknown } }>),
  )
  expect(usage.telemetry.usage).toEqual({ on: false, source: 'env' })
})
