import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'
import base, { ACTUALS_REPORTER } from '../playwright.config.ts'

/**
 * The requests budget and the layout shift test (`npm run test:requests`, after `npm run build`):
 * e2e/performance/*.perf.ts in Chromium against the built app, with every server route mocked as in the screenshot tests. No
 * screenshots, so no Docker: Chromium on the host will do. It serves the build that is in dist/
 * rather than building, as `npm run size` reads it: CI's `performance` job builds once for both.
 */
export default defineConfig({
  ...base,
  testDir: 'performance',
  testMatch: '*.perf.ts',
  testIgnore: [],
  // The screenshot tests' reporters, the tables of the counts (e2e/performance/summary.ts) and the
  // actual values, written only where ACTUALS_DIR is set (scripts/actuals/reporter.ts, docs/QUALITY.md → The actual values).
  reporter: [
    ['list'],
    ...(process.env.CI ? [['html', { open: 'never' }] as const] : []),
    [ACTUALS_REPORTER, { tools: ['requests', 'journeys', 'layoutShift'] }],
    ['./performance/summary.ts'],
  ],
  use: { ...base.use, baseURL: 'http://localhost:4174' },
  webServer: {
    // Playwright starts it in the config's folder otherwise.
    cwd: '..',
    // Another port than the screenshot tests', so neither reuses the other's server and its build.
    command: 'npx vite preview --port 4174 --strictPort',
    url: 'http://localhost:4174',
    // Its own server every run, never one already on the port: that may serve another worktree's build
    // or the dev server, and its counts would be another app's. A busy port fails the run instead.
    reuseExistingServer: false,
    timeout: 60_000,
    // Not the checkout's ./data, where the server would make its install ID (#642), as for the screenshot tests.
    env: { KINOPEER_DATA_DIR: join(tmpdir(), 'kinopeer-requests-data') },
  },
})
