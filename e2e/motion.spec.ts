import type { Locator, Page } from '@playwright/test'
import { CHROMIUM_ARGS } from '../playwright.config.ts'
import { expect, test } from './test.ts'
import { DESKTOP, keepToasts, openApp, settle } from './app.ts'
import { DUNE, NOW, torrent } from './fixtures.ts'

// Playwright hides scrollbars, where a test below needs them to take up room.
test.use({ launchOptions: { args: CHROMIUM_ARGS, ignoreDefaultArgs: ['--hide-scrollbars'] } })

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

/**
 * A torrent's drawer slides out once it closed (`drawerSlideOut.ts`): what stays is a picture of it.
 * Its animations are held as they start, so what's checked midway doesn't race the clock. jsdom has
 * no top layer, no animations and no `inert`: what the picture is made of is in `drawerSlideOut.test.ts`.
 */
test.describe('a torrent’s drawer that closed', () => {
  test.use({ ...DESKTOP, reducedMotion: 'no-preference' })

  const PICTURE = '.ks-drawer.is-leaving'
  const TITLE = 'Дюна: Часть вторая'

  /** Holds the picture's animations as it comes. */
  async function holdPicture(page: Page) {
    await page.evaluate((selector) => {
      new MutationObserver(() => {
        for (const picture of document.querySelectorAll(selector)) for (const animation of picture.getAnimations({ subtree: true })) animation.pause()
      }).observe(document.body, { childList: true })
    }, PICTURE)
  }

  /** What the held picture looks like `ms` into its slide. */
  const at = (page: Page, ms: number) =>
    page.locator(PICTURE).evaluate((picture, ms) => {
      for (const animation of picture.getAnimations({ subtree: true })) animation.currentTime = ms
      const { transform, opacity } = getComputedStyle(picture)
      return { x: new DOMMatrixReadOnly(transform).m41, opacity: Number(opacity), backdrop: Number(getComputedStyle(picture, '::backdrop').opacity) }
    }, ms)

  /** The held slide over. */
  const letGo = (page: Page) => page.locator(PICTURE).evaluate((picture) => picture.getAnimations().forEach((animation) => animation.finish()))

  /** Opens the drawer over Downloads or the title's page, and gives it with the link that opened it. */
  async function clickOpen(page: Page, from: 'Downloads' | 'a title') {
    const link = from === 'Downloads' ? page.getByRole('link', { name: new RegExp(`^${TITLE}`) }) : page.getByRole('region', { name: /^В загрузках/ }).getByRole('link').first()
    await link.click()
    const drawer = page.getByRole('dialog', { name: TITLE })
    await expect(drawer.getByRole('heading', { level: 2, name: TITLE })).toBeVisible()
    return { drawer, link }
  }

  /** The drawer come to rest, its picture to be held once it closes. */
  async function openDrawer(page: Page, from: 'Downloads' | 'a title') {
    await openApp(page, from === 'Downloads' ? '/' : '/title/movie/693134', { downloadsView: 'list' })
    const { drawer, link } = await clickOpen(page, from)
    await settle(page)
    await expect.poll(() => drawer.evaluate((node) => node.getAnimations().length)).toBe(0)
    await holdPicture(page)
    return { drawer, link }
  }

  const WAYS: Record<string, (page: Page, drawer: Locator) => Promise<unknown>> = {
    Escape: (page) => page.keyboard.press('Escape'),
    Close: (_, drawer) => drawer.getByRole('button', { name: 'Закрыть' }).click(),
    'a click outside': (page) => page.mouse.click(400, 850),
    Back: (page) => page.goBack(),
    'deleting the torrent': async (page, drawer) => {
      await drawer.getByRole('button', { name: 'Удалить' }).click()
      // The clock stands still here, and a poll sent as late as qBittorrent took the delete would have
      // the final word: a second later, the torrent is gone from the page as it is for a user.
      await page.clock.setFixedTime(NOW + 1000)
      await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click()
    },
  }

  for (const from of ['Downloads', 'a title'] as const)
    for (const [way, close] of Object.entries(WAYS))
      test(`slides out over ${from} on ${way}, the page behind it usable at once`, async ({ page }) => {
        const { drawer, link } = await openDrawer(page, from)
        const box = await drawer.boundingBox()
        await close(page, drawer)
        const picture = page.locator(PICTURE)
        await expect(picture.getByText(TITLE).first()).toBeVisible()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        if (way !== 'deleting the torrent') await expect(link).toBeFocused()
        // From where the drawer was, to where it slid in from, and gone.
        expect(await at(page, 0)).toEqual({ x: 0, opacity: 1, backdrop: 1 })
        expect(await picture.boundingBox()).toEqual(box)
        const midway = await at(page, 60)
        expect(midway.x).toBeGreaterThan(0)
        expect(midway.x).toBeLessThan(48)
        expect(midway.opacity).toBeLessThan(1)
        expect(midway.opacity).toBeGreaterThan(0)
        expect(midway.backdrop).toBeLessThan(1)
        // Neither it nor its backdrop is in the way: what's under each takes the pointer.
        expect(await page.evaluate((selector) => [[1300, 400], [400, 400]].map(([x, y]) => document.elementFromPoint(x, y)?.closest(selector) ?? null), PICTURE)).toEqual([null, null])
        await letGo(page)
        await expect(picture).toHaveCount(0)
      })

  // The browser lets a page hold back one Escape after a click: the next one closes the drawer itself.
  for (const from of ['Downloads', 'a title'] as const)
    test(`slides out over ${from} on Escape pressed again, once it left a confirmation`, async ({ page }) => {
      const { drawer, link } = await openDrawer(page, from)
      const box = await drawer.boundingBox()
      await drawer.getByRole('button', { name: 'Удалить' }).click()
      await expect(page.getByRole('alertdialog')).toBeVisible()
      // Nothing between the two: a script run by the test counts as a click would.
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      const picture = page.locator(PICTURE)
      await expect(picture).toHaveCount(1)
      await expect(picture.getByText(TITLE).first()).toBeVisible()
      await expect(picture.getByRole('alertdialog')).toHaveCount(0)
      expect(await at(page, 0)).toEqual({ x: 0, opacity: 1, backdrop: 1 })
      expect(await picture.boundingBox()).toEqual(box)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(link).toBeFocused()
      await expect(page).toHaveURL(from === 'Downloads' ? /\/$/ : /\/title\/movie\/693134$/)
      await letGo(page)
      await expect(picture).toHaveCount(0)
    })

  test('slides out from where it had got to when it’s closed as it slides in', async ({ page }) => {
    await openApp(page, '/', { downloadsView: 'list' })
    // The drawer held partway in, as soon as it opens.
    await page.evaluate(() => {
      new MutationObserver(() => {
        for (const animation of document.querySelector('.ks-drawer[open]')?.getAnimations({ subtree: true }) ?? []) {
          animation.pause()
          animation.currentTime = 60
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
    })
    const { drawer } = await clickOpen(page, 'Downloads')
    await holdPicture(page)
    const was = await drawer.evaluate((node) => {
      const { transform, opacity } = getComputedStyle(node)
      return { x: new DOMMatrixReadOnly(transform).m41, opacity: Number(opacity), backdrop: Number(getComputedStyle(node, '::backdrop').opacity) }
    })
    for (const part of [was.x / 48, was.opacity, was.backdrop]) {
      expect(part).toBeGreaterThan(0)
      expect(part).toBeLessThan(1)
    }
    const box = await drawer.boundingBox()
    await page.keyboard.press('Escape')
    await expect(page.locator(PICTURE)).toHaveCount(1)
    const starts = await at(page, 0)
    expect(starts.x).toBeCloseTo(was.x, 1)
    expect(starts.opacity).toBeCloseTo(was.opacity, 2)
    expect(starts.backdrop).toBeCloseTo(was.backdrop, 2)
    const left = await page.locator(PICTURE).boundingBox()
    for (const side of ['x', 'y', 'width', 'height'] as const) expect(left![side]).toBeCloseTo(box![side], 1)
    await letGo(page)
    await expect(page.locator(PICTURE)).toHaveCount(0)
  })

  test('lets another torrent open while it slides out', async ({ page }) => {
    await openDrawer(page, 'Downloads')
    await page.keyboard.press('Escape')
    await expect(page.locator(PICTURE)).toHaveCount(1)
    await page.getByRole('link', { name: /^Сёгун/ }).click()
    await expect(page.getByRole('dialog', { name: 'Сёгун' })).toBeVisible()
    await expect(page.locator(PICTURE)).toHaveCount(1)
    await letGo(page)
    await expect(page.locator(PICTURE)).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Сёгун' })).toBeVisible()
  })

  test('leaves nothing over the torrent’s own screen when the window gets narrow', async ({ page }) => {
    await openDrawer(page, 'Downloads')
    await page.setViewportSize({ width: 1000, height: 900 })
    await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible()
    await expect(page.locator(PICTURE)).toHaveCount(0)
  })

  test('is gone at once with reduced motion', async ({ page }) => {
    await openDrawer(page, 'Downloads')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.keyboard.press('Escape')
    // Held, or it would be gone before it could be read.
    expect(await page.locator(PICTURE).evaluate((picture) => picture.getAnimations().map((animation) => animation.effect?.getTiming().duration))).toEqual([1])
    await letGo(page)
    await expect(page.locator(PICTURE)).toHaveCount(0)
  })

  test('leaves as scrolled as it was', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 500 })
    const { drawer } = await openDrawer(page, 'Downloads')
    const scrolled = await drawer.locator('.torrent').evaluate((content) => {
      content.scrollTop = 60
      return content.scrollTop
    })
    expect(scrolled).toBeGreaterThan(0)
    await page.keyboard.press('Escape')
    expect(await page.locator(`${PICTURE} .torrent`).evaluate((content) => content.scrollTop)).toBe(scrolled)
  })
})

/**
 * A phone's screens slide (`useSlidingLocation`), held as each slide starts, so what's checked midway
 * doesn't race the clock. jsdom has no view transitions: which moves slide, and how, is in
 * `slide.test.ts` and `useSlidingLocation.test.tsx`. iOS's own swipe is Safari's alone (docs/TESTING.md).
 */
test.describe('a phone’s screens', () => {
  const WIDTH = 390
  // Low enough for a torrent's screen to scroll.
  test.use({ viewport: { width: WIDTH, height: 500 }, reducedMotion: 'no-preference', hasTouch: true })
  const LIST = Array.from({ length: 40 }, (_, i) => torrent(`t${i}`, { name: `Movie.${i}.2024.1080p-GRPA`, state: 'uploading', progress: 1 }))

  /** Holds every slide as it starts, unless `run` lets them go by themselves. */
  async function openPhone(page: Page, path: string, { run = false } = {}) {
    await page.addInitScript((run) => {
      const start = document.startViewTransition.bind(document)
      const counted = window as unknown as { slides: number; leftAt: number }
      counted.slides = 0
      document.startViewTransition = (options) => {
        const { update, types } = options as StartViewTransitionOptions
        // The picture of the screen being left is taken by now, with the page scrolled as it is.
        const transition = start({ types, update: () => ((counted.leftAt = window.scrollY), update?.()) })
        void transition.ready.then(
          () => {
            counted.slides += 1
            if (!run) for (const animation of document.getAnimations()) if ((animation.effect as KeyframeEffect).pseudoElement?.startsWith('::view-transition')) animation.pause()
          },
          () => {},
        )
        return transition
      }
    }, run)
    await openApp(page, path, { torrents: LIST })
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await settle(page)
  }

  const slides = (page: Page) => page.evaluate(() => (window as unknown as { slides: number }).slides)

  /** The held slide `ms` after its start: where the picture of each screen is, how dim, and what else moves. */
  const at = (page: Page, ms: number) =>
    page.evaluate((ms) => {
      const names = new Set<string>()
      for (const animation of document.getAnimations()) {
        const name = (animation.effect as KeyframeEffect).pseudoElement
        if (!name?.startsWith('::view-transition')) continue
        names.add(name)
        animation.currentTime = ms
      }
      const picture = (which: string) => {
        const { transform, opacity } = getComputedStyle(document.documentElement, `::view-transition-${which}(root)`)
        return { x: Math.round(new DOMMatrixReadOnly(transform).m41), opacity: Number(opacity) }
      }
      return { left: picture('old'), next: picture('new'), moving: [...names].sort() }
    }, ms)

  /** The held slide over. */
  const letGo = async (page: Page) => {
    await page.evaluate(() => document.getAnimations().forEach((animation) => (animation.effect as KeyframeEffect).pseudoElement?.startsWith('::view-transition') && animation.finish()))
    await expect.poll(() => page.evaluate(() => document.documentElement.matches(':active-view-transition'))).toBe(false)
  }

  const SCREENS = ['::view-transition-new(root)', '::view-transition-old(root)']
  const row = (page: Page, i: number) => page.getByRole('link', { name: new RegExp(`Movie\\.${i}\\.|^Movie ${i}\\b`) })

  test('slide in from the right over a long list, and back out with the list where it was', async ({ page }) => {
    await openPhone(page, '/')
    await row(page, 20).scrollIntoViewIfNeeded()
    const place = await page.evaluate(() => window.scrollY)
    expect(place).toBeGreaterThan(500)
    await row(page, 20).click()
    await expect.poll(() => slides(page)).toBe(1)

    expect(await at(page, 0)).toEqual({ left: { x: 0, opacity: 1 }, next: { x: WIDTH, opacity: 1 }, moving: SCREENS })
    const midway = await at(page, 60)
    expect(midway.next.x).toBeGreaterThan(0)
    expect(midway.next.x).toBeLessThan(WIDTH)
    expect(midway.left.x).toBeLessThan(0)
    expect(await at(page, 320)).toEqual({ left: { x: -0.3 * WIDTH, opacity: 0.7 }, next: { x: 0, opacity: 1 }, moving: SCREENS })
    await letGo(page)
    await expect(page.getByRole('heading', { level: 1, name: /Movie.*20/ })).toBeVisible()
    expect(await page.evaluate(() => window.scrollY)).toBe(0)

    await page.evaluate(() => window.scrollTo(0, 150))
    await page.goBack()
    await expect.poll(() => slides(page)).toBe(2)
    // The torrent's screen goes out as it was scrolled, not at the list's place.
    expect(await page.evaluate(() => (window as unknown as { leftAt: number }).leftAt)).toBe(150)
    expect(await at(page, 0)).toEqual({ left: { x: 0, opacity: 1 }, next: { x: -0.3 * WIDTH, opacity: 0.7 }, moving: SCREENS })
    expect(await at(page, 320)).toEqual({ left: { x: WIDTH, opacity: 1 }, next: { x: 0, opacity: 1 }, moving: SCREENS })
    // The list is there, at its place, before its picture is taken.
    expect(await page.evaluate(() => window.scrollY)).toBe(place)
    await letGo(page)
    expect(await page.evaluate(() => window.scrollY)).toBe(place)
    await expect(row(page, 20)).toBeInViewport()
  })

  test('slide under the tab bar and a toast, which stay where they are', async ({ page }) => {
    await openPhone(page, '/')
    await keepToasts(page)
    await page.getByRole('button', { name: /^Ещё действия: Movie.*\b1\b/ }).first().click()
    await page.getByRole('button', { name: 'Переанонсировать' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const toast = page.locator('.ks-toasts')
    await expect(toast.getByRole('status')).toBeVisible()
    const box = async (element: Locator) => {
      const { x, y, width, height } = (await element.boundingBox())!
      return { x, y, width, height }
    }
    const places = { 'tab-bar': await box(page.getByRole('navigation')), toasts: await box(toast) }
    await row(page, 1).click()
    await expect.poll(() => slides(page)).toBe(1)
    await at(page, 60)
    const pictures = await page.evaluate(
      (names) =>
        Object.fromEntries(
          names.map((name) => {
            const { transform, width, height } = getComputedStyle(document.documentElement, `::view-transition-group(${name})`)
            const { m41, m42 } = new DOMMatrixReadOnly(transform)
            return [name, { x: m41, y: m42, width: parseFloat(width), height: parseFloat(height) }]
          }),
        ),
      Object.keys(places),
    )
    expect(pictures).toEqual(places)
  })

  test('take a second tap in the middle of a slide, and end where it led', async ({ page }) => {
    await openPhone(page, '/title/movie/693134', { run: true })
    await page.getByRole('button', { name: 'Найти раздачи' }).click()
    await expect.poll(() => slides(page)).toBe(1)
    // From the page itself, since Playwright's own Back waits for the page, by which time the slide is over.
    const during = await page.evaluate(() => {
      const sliding = document.documentElement.matches(':active-view-transition')
      history.back()
      return sliding
    })
    expect(during).toBe(true)
    await expect.poll(() => slides(page)).toBe(2)
    await page.goForward()
    await expect(page).toHaveURL(/\/releases$/)
    await expect.poll(() => page.evaluate(() => document.documentElement.matches(':active-view-transition'))).toBe(false)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Найти раздачи' })).toHaveCount(0)
  })

  test('change at once from tab to tab', async ({ page }) => {
    await openPhone(page, '/')
    await page.getByRole('link', { name: 'Поиск' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Поиск' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.matches(':active-view-transition'))).toBe(false)
    expect(await slides(page)).toBe(0)
  })
})
