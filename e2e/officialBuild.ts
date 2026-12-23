import type { Page } from '@playwright/test'
import { OFFICIAL_BUILD_TAG } from '../src/logic/telemetryConfig.ts'

/**
 * Serves the page as an official build's (#838), a release's or an edge build's, with the mark its
 * index.html carries, so a test sees what ships: the build a checkout makes has none and sends no
 * telemetry. Put in on the way to the browser rather than built in, so no test leaves a build in dist/
 * that would send.
 */
export async function asOfficialBuild(page: Page): Promise<void> {
  // An app route has no dot in it, as a file has; a request of the page's own isn't its document.
  await page.route(
    (url) => !url.pathname.includes('.'),
    async (route) => {
      if (route.request().resourceType() !== 'document') return route.fallback()
      const response = await route.fetch()
      await route.fulfill({ response, body: (await response.text()).replace('</head>', `${OFFICIAL_BUILD_TAG}</head>`) })
    },
  )
}
