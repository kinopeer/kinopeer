import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { DESKTOP, openApp, settle } from './app.ts'
import { DUNE } from './fixtures.ts'

/**
 * Reduced motion, which every test here runs with (playwright.config.ts): asking for less motion
 * never gives more of it than the default. A style change on an element that stays shows in the
 * frame it comes in, where a transition, however short, draws that frame with the old value (#390:
 * a page drawn 118px up for a frame). jsdom has no transitions, so this is a browser's to see.
 */
test.describe('reduced motion', () => {
  /** Changes the element's style and reads, before the next frame, what it shows and what animates it. */
  async function change(element: Locator, property: 'marginTop' | 'transform', value: string) {
    return element.evaluate(
      (node: HTMLElement, { property, value }) => {
        // Its style taken before the change, so the change is one a transition could start from.
        void getComputedStyle(node)[property]
        node.style[property] = value
        return {
          shown: getComputedStyle(node)[property],
          transitions: node.getAnimations().filter((animation) => animation instanceof CSSTransition).length,
        }
      },
      { property, value },
    )
  }

  /** A plain element the test adds to the page, with `transition` as its inline style, if given. */
  async function plainElement(page: Page, transition = '') {
    await openApp(page, '/')
    await settle(page)
    await page.evaluate((transition) => {
      const plain = document.createElement('div')
      plain.dataset.testid = 'plain'
      plain.style.transition = transition
      document.body.append(plain)
    }, transition)
    return page.getByTestId('plain')
  }

  test('a style change on an element that declares no transition shows at once', async ({ page }) => {
    const plain = await plainElement(page)
    expect(await change(plain, 'marginTop', '100px')).toEqual({ shown: '100px', transitions: 0 })
  })

  // As the grid card's Pause button declares for its blur, which goes once the button has faded out
  // (DownloadsScreen.css): a jump after a delay is a transition that shows the old value until then.
  test('a transition of no length after a delay is cut out too', async ({ page }) => {
    const plain = await plainElement(page, 'margin-top 0s linear 200ms')
    expect(await change(plain, 'marginTop', '100px')).toEqual({ shown: '100px', transitions: 0 })
  })

  test("a sheet's own transition is cut out: dragged down by a script, it shows there at once", async ({ page }) => {
    await openApp(page, '/')
    await page.getByRole('button', { name: 'Сортировка: Приоритет' }).click()
    const sheet = page.getByRole('dialog', { name: 'Сортировка и фильтр' })
    await expect(sheet).toBeVisible()
    await settle(page)
    // Its opening slide over, so only the change below can animate it.
    await expect.poll(() => sheet.evaluate((node) => node.getAnimations().length)).toBe(0)
    expect(await change(sheet, 'transform', 'translateY(100px)')).toEqual({
      shown: 'matrix(1, 0, 0, 1, 0, 100)',
      transitions: 0,
    })
  })
})

/**
 * A sheet whose content changes height glides there (`sheetResize.ts`), checked on what each frame
 * draws. jsdom has no layout: the cases it can tell apart are in `sheetResize.test.ts`.
 */
test.describe('a sheet’s new height', () => {
  /** Opens the sheet that names a movie's files, with its button pinned at the bottom, and a block in it to resize. */
  async function openSheet(page: Page) {
    await openApp(page, `/torrent/${DUNE.hash}`, { torrents: [DUNE] })
    await page.getByRole('button', { name: /^Ещё действия/ }).last().click()
    await page.getByRole('button', { name: 'Назвать для медиасервера' }).or(page.getByRole('menuitem', { name: 'Назвать для медиасервера' })).click()
    const sheet = page.getByRole('dialog', { name: 'Назвать для медиасервера' })
    await expect(sheet.getByRole('button', { name: 'Переименовать' })).toBeVisible()
    await settle(page)
    await sheet.evaluate((dialog) => {
      const block = document.createElement('div')
      block.dataset.testid = 'block'
      dialog.querySelector('.ks-sheet-body')!.replaceChildren(block)
    })
    // Its opening slide and the glide to the block's height over.
    await expect.poll(() => sheet.evaluate((node) => node.getAnimations({ subtree: true }).length)).toBe(0)
    return sheet
  }

  /**
   * Makes the block `height` px tall and gives, for each frame that draws the sheet at a new height,
   * its top and its footer's bottom, from where it was to where it stays. An observer made after the
   * sheet's own runs after it, right before the frame is drawn, so it reads what's drawn.
   */
  async function resize(sheet: Locator, height: number) {
    return sheet.evaluate(async (dialog, height) => {
      const inner = dialog.querySelector('.ks-sheet-inner')!
      const foot = dialog.querySelector('.ks-sheet-foot')!
      const errors: string[] = []
      const onError = (event: ErrorEvent) => void errors.push(event.message)
      window.addEventListener('error', onError)
      const read = () => ({ top: inner.getBoundingClientRect().top, foot: foot.getBoundingClientRect().bottom })
      const from = read()
      const frames: Array<ReturnType<typeof read>> = []
      const observer = new ResizeObserver(() => void frames.push(read()))
      // The first report is of the observing itself.
      observer.observe(inner)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      frames.length = 0
      dialog.querySelector<HTMLElement>('[data-testid="block"]')!.style.height = `${height}px`
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      await Promise.all(dialog.getAnimations({ subtree: true }).map((animation) => animation.finished))
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      observer.disconnect()
      window.removeEventListener('error', onError)
      return { from, frames, to: read(), errors }
    }, height)
  }

  /** Each frame's top goes from the first place to the last, never back nor past it. */
  function expectGlide({ from, frames, to, errors }: Awaited<ReturnType<typeof resize>>) {
    expect(Math.abs(to.top - from.top)).toBeGreaterThan(50)
    // Drawn first where it was, give or take the pixel a half one rounds to, and through places between.
    expect(Math.abs(frames[0].top - from.top)).toBeLessThanOrEqual(1)
    const between = frames.filter(({ top }) => Math.abs(top - from.top) > 1 && Math.abs(top - to.top) > 1)
    expect(between.length).toBeGreaterThan(2)
    const way = Math.sign(to.top - from.top)
    const steps = [...frames, to].map(({ top }, index) => (top - (index ? frames[index - 1].top : from.top)) * way)
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(-1)
    // No "ResizeObserver loop" error, which the error reports would send.
    expect(errors).toEqual([])
  }

  for (const [layout, viewport] of [['a phone', undefined], ['desktop', DESKTOP]] as const) {
    test.describe(`on ${layout}`, () => {
      test.use({ ...viewport, reducedMotion: 'no-preference' })

      test('is glided to as the content grows, past what fits too, and as it shrinks', async ({ page }) => {
        const sheet = await openSheet(page)
        await resize(sheet, 60)
        for (const height of [260, 3000, 60]) {
          const glide = await resize(sheet, height)
          expectGlide(glide)
          // A phone's footer stays at the screen's bottom; desktop's moves with the modal's.
          if (layout === 'a phone') for (const { foot } of glide.frames) expect(Math.abs(foot - glide.from.foot)).toBeLessThanOrEqual(1)
        }
      })
    })
  }

  test('shows at once with reduced motion', async ({ page }) => {
    const sheet = await openSheet(page)
    await resize(sheet, 60)
    const { frames, to } = await resize(sheet, 260)
    expect(frames).toEqual([to])
  })
})
