import { devices } from '@playwright/test'
import { expect, test } from './test.ts'
import { resetStand } from './control.ts'

// An iPhone 17's, whose launch image iOS keeps at 1206×2622; the page's screen is as large as the viewport.
test.use({ userAgent: devices['iPhone 17'].userAgent, viewport: { width: 402, height: 874 }, deviceScaleFactor: 3 })

/** What only the built app shows: main.tsx makes the image (its rules: src/pwa/install.test.ts), and it's a real picture. */
test('an iPhone finds the launch image in the page, a picture of its screen’s size (#907)', async ({ page }) => {
  await resetStand()
  await page.goto('/')
  const image = page.locator('link[rel="apple-touch-startup-image"]')
  await expect(image).toBeAttached()
  const size = await image.evaluate(async (link: HTMLLinkElement) => {
    const picture = new Image()
    picture.src = link.href
    await picture.decode()
    return [picture.naturalWidth, picture.naturalHeight]
  })
  expect(size).toEqual([1206, 2622])
})
