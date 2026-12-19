import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { DESKTOP, openApp, settle } from './app.ts'
import { DUNE } from './fixtures.ts'

// Playwright hides scrollbars, where a test below needs them to take up room.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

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

  /** Scrollbars 15 px wide, as on Windows, and the block filled with lines that wrap otherwise beside one. */
  async function withScrollbars(sheet: Locator) {
    await sheet.evaluate((dialog) => {
      // Not a <style>, which the page's Content-Security-Policy refuses.
      const styles = new CSSStyleSheet()
      styles.replaceSync('::-webkit-scrollbar { width: 15px }')
      document.adoptedStyleSheets.push(styles)
      const block = dialog.querySelector<HTMLElement>('[data-testid="block"]')!
      block.style.overflow = 'hidden'
      for (let words = 1; words <= 80; words++) {
        const line = document.createElement('p')
        line.textContent = 'a '.repeat(words * 4)
        block.append(line)
      }
    })
  }

  /**
   * Makes the block `height` px tall, or as tall as what's in it, and gives, for each frame that draws the sheet at a new height,
   * its top and its footer's bottom, from where it was to where it stays. An observer made after the
   * sheet's own runs after it, right before the frame is drawn, so it reads what's drawn.
   */
  async function resize(sheet: Locator, height: number | 'auto') {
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
      dialog.querySelector<HTMLElement>('[data-testid="block"]')!.style.height = height === 'auto' ? height : `${height}px`
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      // One cut short is told by what the frames show.
      await Promise.allSettled(dialog.getAnimations({ subtree: true }).map((animation) => animation.finished))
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

      test('is glided to with a scrollbar that takes up room, which the lines beside it wrap by', async ({ page }) => {
        const sheet = await openSheet(page)
        await withScrollbars(sheet)
        await resize(sheet, 60)
        expectGlide(await resize(sheet, 'auto'))
        expectGlide(await resize(sheet, 60))
        // All of it fits, so no scrollbar shows before or after, while on a phone more of it than goes
        // on below the screen is out of sight on the way.
        await sheet.evaluate((dialog) => {
          const block = dialog.querySelector<HTMLElement>('[data-testid="block"]')!
          block.replaceChildren(block.children[14], block.lastElementChild!)
        })
        await resize(sheet, 1)
        expectGlide(await resize(sheet, 'auto'))
      })

      test('moves along with content that changes on every frame, rather than once it stops', async ({ page }) => {
        const sheet = await openSheet(page)
        await resize(sheet, 60)
        const tops = await sheet.evaluate(async (dialog) => {
          const inner = dialog.querySelector('.ks-sheet-inner')!
          const block = dialog.querySelector<HTMLElement>('[data-testid="block"]')!
          const seen: number[] = []
          // After the sheet's own observer, as in `resize`: the last report of a frame is what it draws.
          const observer = new ResizeObserver(() => void (seen[drawn] = inner.getBoundingClientRect().top))
          let drawn = 0
          observer.observe(inner)
          for (; drawn <= 20; drawn++) {
            block.style.height = `${60 + drawn * 10}px`
            await new Promise((resolve) => requestAnimationFrame(resolve))
          }
          observer.disconnect()
          return seen.filter((top) => top !== undefined)
        })
        const way = layout === 'a phone' ? 200 : 100
        // Most of the way by the time the content stops, never back.
        expect(tops[0] - tops.at(-1)!).toBeGreaterThan(way / 2)
        expect(Math.max(...tops.slice(1).map((top, index) => top - tops[index]))).toBeLessThanOrEqual(1)
      })

      test('gives way to a field the new content moves the focus to, which stays in view', async ({ page }) => {
        const sheet = await openSheet(page)
        await resize(sheet, 60)
        const inView = await sheet.evaluate(async (dialog) => {
          const block = dialog.querySelector<HTMLElement>('[data-testid="block"]')!
          const field = document.createElement('input')
          block.style.height = '3000px'
          block.after(field)
          field.focus()
          const foot = dialog.querySelector('.ks-sheet-foot')!
          const seen: boolean[] = []
          for (let frame = 0; frame < 40; frame++) {
            await new Promise((resolve) => requestAnimationFrame(resolve))
            seen.push(field.getBoundingClientRect().bottom <= foot.getBoundingClientRect().top + 1)
          }
          return seen
        })
        expect(inView).not.toContain(false)
      })

      test('gets there without a jump with a child that hangs out of the content', async ({ page }) => {
        const sheet = await openSheet(page)
        await sheet.evaluate((dialog) => {
          const block = dialog.querySelector<HTMLElement>('[data-testid="block"]')!
          const child = document.createElement('div')
          child.style.cssText = 'position: absolute; bottom: -80px; height: 100px; width: 10px'
          block.style.position = 'relative'
          block.append(child)
        })
        await resize(sheet, 60)
        const glide = await resize(sheet, 260)
        expectGlide(glide)
        // The last frame of the glide is a pixel or two from where it stays.
        const last = glide.frames.filter(({ top }) => Math.abs(top - glide.to.top) > 0.5).at(-1)!
        expect(Math.abs(last.top - glide.to.top)).toBeLessThan(15)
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
