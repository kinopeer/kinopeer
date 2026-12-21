import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { DESKTOP, openApp, settle } from './app.ts'
import { DUNE } from './fixtures.ts'

// Playwright hides scrollbars, where a test below needs them to take up room.
test.use({ launchOptions: { args: ['--disable-lcd-text'], ignoreDefaultArgs: ['--hide-scrollbars'] } })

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
    const desktop = page.viewportSize()!.width >= 1024
    // On desktop the torrent shows in a drawer over Downloads, whose row has a button of the same name.
    const details = desktop ? page.getByRole('dialog') : page
    await details.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
    await page.getByRole(desktop ? 'menuitem' : 'button', { name: 'Назвать для медиасервера' }).click()
    const sheet = page.getByRole('dialog', { name: 'Назвать для медиасервера' })
    await expect(sheet.getByRole('button', { name: 'Переименовать' })).toBeVisible()
    await settle(page)
    await sheet.evaluate((dialog) => {
      const block = document.createElement('div')
      block.dataset.testid = 'block'
      dialog.querySelector('.ks-sheet-content')!.replaceChildren(block)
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
   * Makes the block as tall as each of `heights` in turn, a frame each ('auto': as tall as what's in
   * it), and gives where the sheet's top, its footer's bottom and the dialog's are before, in each
   * frame drawn until the sheet is still, and then.
   */
  async function resize(sheet: Locator, ...heights: Array<number | 'auto'>) {
    return sheet.evaluate(async (dialog, heights) => {
      const inner = dialog.querySelector('.ks-sheet-inner')!
      const foot = dialog.querySelector('.ks-sheet-foot')!
      const block = dialog.querySelector<HTMLElement>('[data-testid="block"]')!
      const errors: string[] = []
      const onError = (event: ErrorEvent) => void errors.push(event.message)
      window.addEventListener('error', onError)
      // Where the next frame draws them: a new intersection observer reports once, from that frame's
      // own layout, after the sheet's resize observer.
      const drawn = () =>
        new Promise<{ top: number; foot: number; bottom: number }>((resolve) => {
          const observer = new IntersectionObserver((entries) => {
            observer.disconnect()
            const at = (element: Element) => entries.find(({ target }) => target === element)!.boundingClientRect
            resolve({ top: at(inner).top, foot: at(foot).bottom, bottom: at(dialog).bottom })
          })
          for (const element of [inner, foot, dialog]) observer.observe(element)
        })
      const from = await drawn()
      const frames: Array<typeof from> = []
      for (const height of heights) {
        block.style.height = height === 'auto' ? height : `${height}px`
        frames.push(await drawn())
      }
      while (dialog.getAnimations().length > 0) frames.push(await drawn())
      const to = await drawn()
      window.removeEventListener('error', onError)
      return { from, frames, to, errors, set: heights.length }
    }, heights)
  }

  /**
   * Each frame's top goes from the first place to the last, never back nor past it. With `retargeted`,
   * the content changed mid-glide to a height short of where the glide was headed: by that frame the
   * sheet may be past the new end already (further the longer the frame took), once, and the next glide,
   * which starts from where it got, brings it straight back, never back and forth. Where that glide
   * starts is `sheetResize.test.ts`'s to check.
   */
  function expectGlide({ from, frames, to, errors, set }: Awaited<ReturnType<typeof resize>>, { retargeted = false } = {}) {
    expect(Math.abs(to.top - from.top)).toBeGreaterThan(50)
    // Drawn first where it was, give or take the pixel a half one rounds to, and through places between.
    expect(Math.abs(frames[0].top - from.top)).toBeLessThanOrEqual(1)
    const between = frames.filter(({ top }) => Math.abs(top - from.top) > 1 && Math.abs(top - to.top) > 1)
    expect(between.length).toBeGreaterThan(0)
    const way = Math.sign(to.top - from.top)
    const tops = [from, ...frames, to].map(({ top }) => (top - from.top) * way)
    // Where it turns: the last place, or the frame drawn once the last height was set, if a change
    // mid-glide carried it past the end by then. Nowhere else: not after it arrived, nor frames later.
    const last = tops.length - 1
    const turn = retargeted && tops[set] > tops[last] + 1 ? set : last
    const steps = tops.slice(1).map((top, index) => (top - tops[index]) * (index < turn ? 1 : -1))
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(-1)
    // No "ResizeObserver loop" error, which the error reports would send.
    expect(errors).toEqual([])
  }

  for (const [layout, viewport] of [['a phone', undefined], ['desktop', DESKTOP]] as const) {
    test.describe(`on ${layout}`, () => {
      test.use({ ...viewport, reducedMotion: 'no-preference' })

      test('is glided to as the content grows, past what fits too, and as it shrinks, the footer at the bottom', async ({ page }) => {
        const sheet = await openSheet(page)
        await resize(sheet, 60)
        for (const height of [260, 3000, 60]) {
          const glide = await resize(sheet, height)
          expectGlide(glide)
          // The same room under it throughout: none on desktop but the border, on a phone what goes on below the screen.
          const under = glide.from.bottom - glide.from.foot
          for (const { foot, bottom } of glide.frames) expect(Math.abs(bottom - foot - under)).toBeLessThanOrEqual(1)
        }
      })

      test('is glided to as a footer comes and goes alone, such as an error’s banner', async ({ page }) => {
        const sheet = await openSheet(page)
        // The home indicator's area, which the sheet keeps itself without a footer.
        await page.evaluate(() => document.documentElement.style.setProperty('--safe-bottom', '34px'))
        // Taller than the content over it, as a button that comes with the files is than the spinner before them.
        await sheet.evaluate((dialog) => void (dialog.querySelector<HTMLElement>('.ks-sheet-foot')!.style.height = '160px'))
        await resize(sheet, 60)
        const tops = await sheet.evaluate(async (dialog) => {
          const inner = dialog.querySelector('.ks-sheet-inner')!
          const foot = dialog.querySelector('.ks-sheet-foot')!
          const top = () =>
            new Promise<number>((resolve) => {
              const observer = new IntersectionObserver(([entry]) => {
                observer.disconnect()
                resolve(entry.boundingClientRect.top)
              })
              observer.observe(inner)
            })
          const was = await top()
          foot.remove()
          const gone = await top()
          while (dialog.getAnimations().length > 0) await top()
          const without = await top()
          inner.append(foot)
          const back = await top()
          while (dialog.getAnimations().length > 0) await top()
          return { was, gone, without, back, end: await top() }
        })
        expect(Math.abs(tops.without - tops.was)).toBeGreaterThan(50)
        // Drawn first where it was, each way.
        expect(Math.abs(tops.gone - tops.was)).toBeLessThanOrEqual(1)
        expect(Math.abs(tops.back - tops.without)).toBeLessThanOrEqual(1)
        expect(Math.abs(tops.end - tops.was)).toBeLessThanOrEqual(1)
      })

      test('is glided to with a scrollbar that takes up room, which the lines beside it wrap by', async ({ page }) => {
        const sheet = await openSheet(page)
        await withScrollbars(sheet)
        await resize(sheet, 60)
        // Scrolled once it's there, then not.
        expectGlide(await resize(sheet, 'auto'))
        expectGlide(await resize(sheet, 60))
        // Changed on the way to what needs the scrollbar, and back: at rest there's one, then none.
        await resize(sheet, 1)
        expectGlide(await resize(sheet, 200, 200, 200, 'auto'))
        expectGlide(await resize(sheet, 400, 400, 400, 60))
        // All of it fits, so a scrollbar would show only on the way.
        await sheet.evaluate((dialog) => {
          const block = dialog.querySelector<HTMLElement>('[data-testid="block"]')!
          block.replaceChildren(...[...block.children].slice(8, 14))
        })
        await resize(sheet, 1)
        expectGlide(await resize(sheet, 'auto'))
        // Changed on the way from what needs one: the lines wrap anew as it goes, at the end, and the sheet stays put.
        await resize(sheet, 1)
        expectGlide(await resize(sheet, 3000, 'auto'), { retargeted: true })
      })

      test('moves along with content that changes on every frame, rather than once it stops', async ({ page }) => {
        const sheet = await openSheet(page)
        await resize(sheet, 60)
        const heights = Array.from({ length: 20 }, (_, frame) => 70 + frame * 10)
        const glide = await resize(sheet, ...heights)
        expectGlide(glide)
        // Most of the way by the time the content stops.
        const stopped = glide.frames[heights.length - 1]
        expect(Math.abs(stopped.top - glide.from.top)).toBeGreaterThan(Math.abs(glide.to.top - glide.from.top) / 2)
      })

      test('keeps the footer at the bottom as the new content is scrolled on the way', async ({ page }) => {
        const sheet = await openSheet(page)
        await resize(sheet, 60)
        const glide = resize(sheet, 3000)
        const { scrolled } = await sheet.evaluate(async (dialog) => {
          const scroller = getComputedStyle(dialog).overflowY === 'auto' ? dialog : dialog.querySelector('.ks-sheet-body')!
          const still = () => dialog.getAnimations().length === 0
          while (still()) await new Promise((resolve) => requestAnimationFrame(resolve))
          scroller.scrollTop = 300
          return { scrolled: scroller.scrollTop }
        })
        expect(scrolled).toBe(300)
        const { from, frames } = await glide
        const under = from.bottom - from.foot
        for (const { foot, bottom } of frames) expect(Math.abs(bottom - foot - under)).toBeLessThanOrEqual(1)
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
    })
  }

  test.describe('on desktop, of a list’s sheet', () => {
    test.use({ ...DESKTOP, reducedMotion: 'no-preference' })

    // Its height is the stylesheet's, whose own transition follows the window and the keyboard.
    test('is left to the window it follows', async ({ page }) => {
      const sheet = await openSheet(page)
      await sheet.evaluate((dialog) => dialog.classList.add('ks-sheet-lg'))
      await resize(sheet, 60)
      const moved = sheet.evaluate(async (dialog) => {
        const kinds = new Set<string>()
        // From the window's change until the sheet is still again.
        while (window.innerHeight !== 500 || dialog.getAnimations().length > 0) {
          await new Promise((resolve) => requestAnimationFrame(resolve))
          for (const animation of dialog.getAnimations({ subtree: true })) kinds.add(animation.constructor.name)
        }
        return [...kinds]
      })
      await page.setViewportSize({ width: 1440, height: 500 })
      expect(await moved).toEqual(['CSSTransition'])
    })
  })

  test('shows at once with reduced motion', async ({ page }) => {
    const sheet = await openSheet(page)
    await resize(sheet, 60)
    const { from, frames, to } = await resize(sheet, 260)
    expect(Math.abs(to.top - from.top)).toBeGreaterThan(50)
    expect(frames).toEqual([to])
  })
})
