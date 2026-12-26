import { defineConfig } from '@playwright/test'
import base from '../playwright.config.ts'

/**
 * The README screenshots and the Umbrel App Store's (`npm run screenshots:readme`):
 * e2e/readme.shots.ts on the dev server, so TMDB answers for real through Kinopeer's edge TMDB proxy
 * (or a key of your own, when one is set), while qBittorrent and Prowlarr stay mocked. Then
 * e2e/readme.covers.ts puts two of them on the README's cover and renders the social preview.
 */
export default defineConfig({
  ...base,
  testDir: '.',
  projects: [
    { name: 'screenshots', testMatch: 'readme.shots.ts' },
    { name: 'covers', testMatch: 'readme.covers.ts', dependencies: ['screenshots'] },
  ],
  retries: 0,
  reporter: [['list']],
  use: { ...base.use, baseURL: 'http://localhost:5173', deviceScaleFactor: 2 },
  webServer: {
    // Playwright starts it in the config's folder otherwise.
    cwd: '..',
    command: 'npm run dev -- --port 5173 --strictPort',
    // TMDB goes through the server, which would hold it back behind Kinopeer's own login (server/auth.ts).
    env: { KINOPEER_AUTH: 'off' },
    url: 'http://localhost:5173',
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
