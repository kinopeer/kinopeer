import { expect, test } from './test.ts'

/**
 * Renders the README's cover and the repository's social preview from e2e/readme.covers.html (not a
 * test: nothing is compared), after the README screenshots the cover shows
 * (e2e/playwright.readme.config.ts). GitHub takes the social preview only by hand, in the repository's
 * settings, and it carries no TMDB artwork, since it goes wherever a link to the repository does.
 */
test.use({ viewport: { width: 1280, height: 640 } })

for (const [id, path] of [
  ['cover', 'docs/cover.png'],
  ['social', 'docs/social-preview.png'],
]) {
  test(id, async ({ page }) => {
    await page.goto(new URL(`./readme.covers.html#${id}`, import.meta.url).href)
    await expect(page.locator(`#${id}`)).toBeVisible()
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].map((image) => image.decode()))
    })
    // GitHub's social preview is 1280×640; the cover keeps the screenshots' double density.
    await page.screenshot({ path, scale: id === 'social' ? 'css' : 'device' })
  })
}
