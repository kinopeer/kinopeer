// Renders the app icons in public/icons/ from the SVG sources in scripts/icons/ (a film frame with a
// download arrow, SPEC's decision log, 2026-11-06; public/favicon.svg draws it larger for 16 px). Run
// it after changing a source:
//
//   npm install --no-save playwright-core sharp && node scripts/render-icons.mjs
//
// Needs a Chromium; set CHROMIUM_PATH if Playwright can't find one.
import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import sharp from 'sharp'

const outputs = [
  // Manifest icons: rounded tile for "any", full-bleed art in the 80% safe zone for "maskable".
  { source: 'icon.svg', file: 'icon-192.png', size: 192 },
  { source: 'icon.svg', file: 'icon-512.png', size: 512 },
  { source: 'icon-maskable.svg', file: 'icon-maskable-512.png', size: 512 },
  { source: 'icon-monochrome.svg', file: 'icon-monochrome-512.png', size: 512 },
  // iOS rounds the corners itself and shows transparent ones as black, so its icon is full-bleed.
  { source: 'icon-full.svg', file: 'apple-touch-icon.png', size: 180 },
  // The installed app's icon menu (the manifest's shortcuts): the tile with the app's own glyph for
  // the screen (src/components/Icon/icons.ts), at the 96 px Chrome asks for. 16 colors look the
  // same at that size and take a quarter of the bytes, which count against the size budget.
  { source: 'shortcut-search.svg', file: 'shortcut-search.png', size: 96, colors: 16 },
  { source: 'shortcut-settings.svg', file: 'shortcut-settings.png', size: 96, colors: 16 },
]

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
const page = await browser.newPage()
for (const { source, file, size, colors } of outputs) {
  const svg = await readFile(new URL(`icons/${source}`, import.meta.url))
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(
    `<style>body{margin:0}img{display:block}</style><img width="${size}" height="${size}" src="data:image/svg+xml;base64,${svg.toString('base64')}">`,
  )
  const png = await page.locator('img').screenshot({ omitBackground: true })
  await writeFile(`public/icons/${file}`, colors ? await sharp(png).png({ palette: true, colours: colors, effort: 10, dither: 0 }).toBuffer() : png)
  console.log(`public/icons/${file}`)
}
await browser.close()
