import type { Request } from '@playwright/test'
import { SENTRY_DSN } from '../../src/logic/telemetryConfig.ts'
import { asOfficialBuild } from '../officialBuild.ts'
import { PROXY_DENIED_HEADER, resetStand, standState } from './control.ts'
import { expect, test } from './test.ts'

// The service worker would take the page's requests past `page.route`, which then couldn't keep the
// envelope from Kinopeer's Sentry project.
test.use({ serviceWorkers: 'block' })

// Back to the stand without error reports, so a stand kept up locally (`reuseExistingServer`)
// reports nothing of its own once this journey is done, passed or failed.
test.afterEach(async () => {
  await resetStand()
})

/**
 * `main.tsx`'s `startErrorReports` in the built app, which no unit test runs (#666): with error
 * reports on and the install told, an error thrown in the page goes as an envelope to Kinopeer's own
 * relay, for Kinopeer's project, under the install's ID, without its message. The envelope is
 * answered here, so nothing leaves the test.
 */
test('the page sends an error thrown in it to Kinopeer’s relay, without its message', async ({ page }) => {
  await resetStand({ errorReports: true })
  await asOfficialBuild(page)
  const envelopes: Request[] = []
  await page.route('**/relay/sentry', async (route) => {
    envelopes.push(route.request())
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  const refused: string[] = []
  page.on('response', (response) => {
    if (response.headers()[PROXY_DENIED_HEADER]) refused.push(response.url())
  })

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Загрузки' })).toBeVisible()
  // Nothing went before the error this journey throws, so the envelope below is that error's.
  expect(envelopes).toEqual([])
  await page.evaluate(() => {
    setTimeout(() => {
      // A class name of its own, which the scrubber keeps, to tell this error's envelope from another's.
      const error = new Error('The Matrix')
      error.name = 'SmokeError'
      throw error
    })
  })

  await expect.poll(() => envelopes.length).toBe(1)
  const [request] = envelopes
  expect(new URL(request.url()).origin).toBe(new URL(page.url()).origin)
  const body = request.postData() ?? ''
  const [header, , item] = body.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  expect(header).toMatchObject({ dsn: SENTRY_DSN })
  const { settings } = await standState()
  expect(item).toMatchObject({ exception: { values: [{ type: 'SmokeError' }] }, user: { id: settings?.installId } })
  expect(body).not.toContain('Matrix')
  expect(refused).toEqual([])
})

/**
 * The other journeys' stand: error reports turned off in the server's environment, so none of them
 * sends to Kinopeer's Sentry project, the page's envelopes or the server's own reports (#666).
 */
test('the stand has error reports off unless a journey turns them on', async ({ page }) => {
  await resetStand()
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Загрузки' })).toBeVisible()
  const errors = await page.evaluate(() =>
    fetch('/api/settings').then((response) => response.json() as Promise<{ telemetry: { errors: unknown } }>),
  )
  expect(errors.telemetry.errors).toEqual({ on: false, source: 'env' })
})
