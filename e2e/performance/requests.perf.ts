// What each screen asks the servers for when it opens (docs/QUALITY.md → The requests budget): the
// built app, every server route mocked as in the screenshot tests, each screen of screens.ts loaded
// afresh by its address in both window sizes, its requests counted by route and compared with
// `budgets.requests` in checks.json. The rules are in scripts/requests/budget.ts; this file only collects the numbers.
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { judge, countsOf, grouped, readBudgets, unmatched, type App, type Budgets, type Opened, type Sent } from '../../scripts/requests/budget.ts'
import { prepareApp } from '../app.ts'
import { IDLE_MS } from '../../src/logic/tracing.ts'
import { builtPaths, holdForCounting, record, runClock, RUN_MS, SIZES, STEP_MS, TORRENTS } from './page.ts'
import { SCREENS } from './screens.ts'

const BUDGETS = readBudgets(JSON.parse(readFileSync(new URL('../../checks.json', import.meta.url), 'utf8')))

/**
 * Opens `path` afresh with the clock paused, runs it `run` ms and returns the list of every request the
 * page sends, which keeps growing while the test checks the screen, so the counts are read after it.
 */
async function open(page: Page, path: string, run: number, connectedBefore = false): Promise<Sent[]> {
  const { inFlight, sending } = record(page)
  await holdForCounting(page)
  await prepareApp(page, { torrents: TORRENTS, connectedBefore })
  await page.goto(path)
  await runClock(page, inFlight, run)
  return sending()
}

test('the poll intervals give the clock a time to run for', () => {
  expect(RUN_MS, `src/torrents/pollIntervals.ts can't be read:\n${[RUN_MS].flat().join('\n')}`).not.toBeInstanceOf(Array)
})

test('every budget is for a screen the test opens, and every screen it opens has one', () => {
  const budgets = BUDGETS as Budgets
  expect(BUDGETS, 'budgets.requests in checks.json').not.toBeInstanceOf(Array)
  const opened: Opened[] = SIZES.flatMap(({ size }) => SCREENS.map(({ screen }) => ({ size, screen })))
  expect(unmatched(budgets, opened)).toEqual([])
})

// The one request a screen sends after it opened (errors.md → Request tracing, docs/QUALITY.md → The
// requests budget): a traced screen's transaction, once no call has been open for IDLE_MS. The other
// cases pin tracing's sampling so no screen is traced.
test('a traced screen sends its transaction once it settles, nothing more while it opens', async ({ page }) => {
  const { inFlight, sending } = record(page)
  await holdForCounting(page)
  await prepareApp(page, { torrents: TORRENTS, traced: true })
  await page.goto('/settings')
  await runClock(page, inFlight, IDLE_MS - STEP_MS)
  await expect(page.getByRole('heading', { level: 1, name: 'Настройки', exact: true })).toBeVisible()
  const relay = () => sending().filter(({ method, url }) => method === 'POST' && new URL(url).pathname === '/relay/sentry')
  expect(relay(), 'sent while the screen was opening').toEqual([])
  await runClock(page, inFlight, 2 * STEP_MS)
  expect(relay()).toHaveLength(1)
})

for (const { size, use } of SIZES) {
  test.describe(size, () => {
    test.use(use)
    for (const { screen, path, heading, desktop, loaded } of SCREENS) {
      // A visit after one that ended connected opens the screens beside the checks (#906), in another
      // order, with the same requests.
      for (const [visit, connectedBefore] of [['', false], [', on a later visit', true]] as const) test(`${screen}${visit}`, async ({ page, baseURL }, testInfo) => {
        expect(RUN_MS, `src/torrents/pollIntervals.ts can't be read:\n${[RUN_MS].flat().join('\n')}`).not.toBeInstanceOf(Array)
        const sent = await open(page, path, RUN_MS as number, connectedBefore)
        // The screen itself opened: its own heading, not a crash or another screen; and where that
        // heading stays above a "not answering" or empty state, what only its loaded content has.
        // Elsewhere the heading comes with what the screen loads, or the screen asks the same
        // whatever the services answer (Settings), as docs/QUALITY.md says.
        const { level, name } = size === 'desktop' && desktop ? desktop : heading
        await expect(page.getByRole('heading', { level, name, exact: true })).toBeVisible()
        if (loaded) await expect(page.getByRole(loaded.role, { name: loaded.name }).first()).toBeVisible()
        const app: App = { origin: new URL(baseURL!).origin, files: builtPaths() }
        // The budgets' actual values are the first visit's; a later one is held to the same.
        if (!connectedBefore) await testInfo.attach('requests', {
          contentType: 'application/json',
          body: JSON.stringify({ size, screen, counts: countsOf(grouped(sent, app)) }),
        })
        expect(BUDGETS, `budgets.requests in checks.json can't be read:\n${[BUDGETS].flat().join('\n')}`).not.toBeInstanceOf(Array)
        const { passed, report } = judge({ size, screen, path }, sent, app, BUDGETS as Budgets)
        expect(passed, report).toBe(true)
      })
    }
  })
}
