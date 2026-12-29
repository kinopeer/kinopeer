import type { Locator, Page } from '@playwright/test'

/**
 * How a screenshot of the page takes its animations. Playwright's `disabled` finishes each one first,
 * which shows an animation driven by the scroll at its end wherever the page is scrolled (the phone's
 * `PageBar`), and leaves it off its timeline. Under reduced motion, which the tests run with, the rest
 * are over in 1ms (`base.css`), so there's nothing to finish. It goes once `disabled` leaves the
 * animations on a scroll timeline alone.
 */
export const animationsFor = (page: Page): Promise<'allow' | 'disabled'> =>
  page.evaluate(() => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'allow' : 'disabled'))

/** One text on the page, or a button's icon, and the least contrast its pixels' background leaves it. */
interface TextContrast {
  text: string
  /** WCAG 1.4.3's ratio, against the pixel behind the text that is the nearest to its color. */
  ratio: number
  /** What AA asks of it: 3 of large text and of an icon, 4.5 of the rest. */
  asked: number
}

/**
 * The contrast of every text inside `area`, read from the pixels it lies on: axe judges a text by the
 * colors in the styles, so it leaves out one over an image (#866). The page is shot with its texts
 * transparent, and each text's color is compared with every pixel of the boxes its lines take. The
 * area has to be in the viewport (a text outside it throws) with nothing over it, and its texts
 * opaque: an `opacity` above them isn't read.
 */
export const textContrasts = (area: Locator) => contrasts(area, false)

/** The same of the buttons' icons inside `area`, each named by its button. */
export const iconContrasts = (area: Locator) => contrasts(area, true)

async function contrasts(area: Locator, icons: boolean): Promise<TextContrast[]> {
  const page = area.page()
  const texts = await area.evaluate((root, icons) => {
    const box = ({ x, y, width, height }: DOMRect) => ({ x, y, width, height })
    if (icons) {
      return [...root.querySelectorAll('button > svg')].map((icon) => ({
        text: icon.parentElement!.getAttribute('aria-label')!,
        color: getComputedStyle(icon).color,
        large: true,
        boxes: [box(icon.getBoundingClientRect())],
      }))
    }
    const found: { text: string; color: string; large: boolean; boxes: { x: number; y: number; width: number; height: number }[] }[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      const element = node.parentElement!
      // Read only by screen readers, so its contrast says nothing.
      if (!node.textContent!.trim() || element.closest('.sr-only')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const { color, fontSize, fontWeight } = getComputedStyle(element)
      const size = parseFloat(fontSize)
      found.push({
        text: node.textContent!,
        color,
        // WCAG's 18pt, or 14pt in bold, in CSS pixels.
        large: size >= 24 || (size >= 18.66 && Number(fontWeight) >= 700),
        boxes: [...range.getClientRects()].map(box),
      })
    }
    return found
  }, icons)
  // A constructed stylesheet: the app's Content-Security-Policy refuses an inline one, `screenshot`'s `style` too.
  await page.evaluate(() => {
    const transparent = new CSSStyleSheet()
    transparent.replaceSync('* { color: transparent !important; }')
    document.adoptedStyleSheets = [transparent]
  })
  const png = (await page.screenshot({ animations: await animationsFor(page) })).toString('base64')
  await page.evaluate(() => {
    document.adoptedStyleSheets = []
  })
  return page.evaluate(
    async ({ texts, png }) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (char) => char.charCodeAt(0))]))
      const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!
      canvas.drawImage(image, 0, 0)
      const linear = (channel: number) => (channel / 255 <= 0.04045 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4)
      const luminance = (r: number, g: number, b: number) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
      return texts.map(({ text, color, large, boxes }) => {
        const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)
        if (!channels) throw new Error(`"${text}" isn't in an opaque rgb() color: ${color}`)
        const [r, g, b] = channels.slice(1).map(Number)
        const own = luminance(r, g, b)
        let ratio = Infinity
        for (const { x, y, width, height } of boxes) {
          // Pixels outside the image read as transparent black, which any light text passes over.
          if (x < 0 || y < 0 || x + width > image.width || y + height > image.height) throw new Error(`"${text}" is outside the viewport`)
          const { data } = canvas.getImageData(Math.floor(x), Math.floor(y), Math.ceil(width), Math.ceil(height))
          for (let i = 0; i < data.length; i += 4) {
            const behind = luminance(data[i], data[i + 1], data[i + 2])
            ratio = Math.min(ratio, (Math.max(own, behind) + 0.05) / (Math.min(own, behind) + 0.05))
          }
        }
        return { text, ratio, asked: large ? 3 : 4.5 }
      })
    },
    { texts, png },
  )
}
