import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { glideToContent } from './sheetResize'

/**
 * jsdom has no layout, so a test says the sizes a browser would, and reports a resize as its
 * ResizeObserver would. What a glide looks like frame by frame is in e2e/motion.spec.ts.
 */
let observers: Array<{ report: () => void; watched: Set<Element> }> = []
let frames: Map<number, () => void>

beforeEach(() => {
  observers = []
  frames = new Map()
  let ids = 0
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => (frames.set(++ids, run), ids))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void frames.delete(id))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      watched = new Set<Element>()
      constructor(report: () => void) {
        observers.push({ report, watched: this.watched })
      }
      observe(element: Element) {
        // As the browser's: a target that isn't an element throws.
        if (!(element instanceof Element)) throw new TypeError('not an Element')
        this.watched.add(element)
      }
      disconnect() {
        this.watched.clear()
      }
    },
  )
})

afterEach(() => {
  document.documentElement.removeAttribute('style')
})

const size = (element: Element, sizes: Record<string, () => number>) => {
  for (const [name, get] of Object.entries(sizes)) Object.defineProperty(element, name, { get, configurable: true })
}

/**
 * A sheet with a 50px title row over `content` px of body and `foot` px of footer, in a dialog no
 * taller than `max`. On a phone, 100px of room above it and the dialog scrolls what doesn't fit; on
 * desktop the body does.
 */
function sheet({ content, max = 600, desktop = false, duration = '0.32s' }: { content: number; max?: number; desktop?: boolean; duration?: string }) {
  const dialog = document.createElement('dialog')
  dialog.style.transitionProperty = 'transform, height'
  dialog.style.transitionDuration = `0.2s, ${duration}`
  dialog.style.setProperty('--ease', 'linear')
  dialog.innerHTML = `${desktop ? '' : '<div class="ks-sheet-space"></div>'}<div class="ks-sheet-inner"><div></div><div class="ks-sheet-body"></div><div></div></div>`
  document.body.replaceChildren(dialog)
  const [inner, body] = ['inner', 'body'].map((name) => dialog.querySelector(`.ks-sheet-${name}`)!)
  const now = { content, max, foot: 0, hang: 0, room: desktop ? 0 : 100, width: 390, margin: 0 }
  /** The margin under the body: the one tried as a glide starts, else the running glide's. */
  const margin = () => parseFloat((body as HTMLElement).style.marginBottom) || now.margin
  const natural = () => Math.max(0, 50 + now.content + now.foot + margin())
  const height = () => Math.min(now.max, now.room + natural())
  size(dialog, { offsetHeight: height, clientHeight: height, offsetWidth: () => now.width })
  const space = dialog.querySelector('.ks-sheet-space')
  if (space) size(space, { offsetHeight: () => now.room })
  size(inner, { offsetHeight: desktop ? height : natural })
  size(inner.children[0], { offsetHeight: () => 50 })
  size(inner.children[2], { offsetHeight: () => now.foot })
  /** Each scroller's width while the body glides, beside the 300px it has at rest. */
  const gliding = { dialog: 300, body: 300 }
  size(dialog, { clientWidth: () => (margin() ? gliding.dialog : 300) })
  size(body, { clientWidth: () => (margin() ? gliding.body : 300) })
  // Desktop's, which scrolls what doesn't fit, is as tall as its content once the margin makes room.
  const shownBody = () => (desktop && !margin() ? Math.min(now.content, now.max - 50) : now.content)
  size(body, { scrollHeight: () => now.content + now.hang, clientHeight: shownBody, offsetHeight: shownBody })
  const glides: Array<{ from: string; to: string; options: KeyframeAnimationOptions; playState: string; cancel: () => void }> = []
  Object.assign(body, {
    animate: ({ marginBottom: [from, to] }: { marginBottom: [string, string] }, options: KeyframeAnimationOptions) => {
      const glide = { from, to, options, playState: 'running', cancel: () => ((glide.playState = 'idle'), (now.margin = 0)) }
      now.margin = parseFloat(from)
      glides.push(glide)
      return glide
    },
  })
  // jsdom runs no animation: the body's margin is the glide's.
  const styleOf = window.getComputedStyle
  vi.stubGlobal('getComputedStyle', (element: Element) => (element === body ? { marginBottom: `${now.margin}px` } : styleOf(element)))
  const held: Array<{ scroller: string; overflowY: string[]; duration: unknown; cancelled: boolean }> = []
  const hold = (scroller: string) => ({ overflowY }: { overflowY: string[] }, { duration }: KeyframeAnimationOptions) => {
    const hold = { scroller, overflowY, duration, cancelled: false }
    held.push(hold)
    return { cancel: () => (hold.cancelled = true) }
  }
  const glideBody = (body as unknown as { animate: (...args: unknown[]) => unknown }).animate
  Object.assign(body, {
    animate: (keyframes: never, options: never) => ('overflowY' in (keyframes as object) ? hold('body')(keyframes, options) : glideBody(keyframes, options)),
  })
  Object.assign(dialog, { animate: hold('dialog') })
  /** The browser's report of a resize to whoever still watches the dialog. */
  const report = () => {
    for (const observer of observers) if (observer.watched.has(dialog)) observer.report()
  }
  return {
    dialog,
    body: body as HTMLElement,
    glides,
    held,
    gliding,
    report,
    /** A new height of the content or of what's around it, reported. */
    change: (next: Partial<typeof now>) => {
      Object.assign(now, next)
      report()
    },
    /** The next frame, with the running glide `margin` px from its end. */
    frame: (margin: number) => {
      for (const [id, run] of [...frames]) if (frames.delete(id)) run()
      now.margin = margin
      report()
    },
    /** The running glide gets to its end. */
    end: () => {
      for (const [id, run] of [...frames]) if (frames.delete(id)) run()
      glides.at(-1)!.playState = 'finished'
      now.margin = 0
      report()
    },
    watched: () => observers.some((observer) => observer.watched.size > 0),
  }
}

/** Opened: the first report is of the height it opens at. */
const opened = (options: Parameters<typeof sheet>[0]) => {
  const open = sheet(options)
  const stop = glideToContent(open.dialog)
  open.report()
  return { ...open, stop }
}

const ways = (glides: ReturnType<typeof sheet>['glides']) => glides.map(({ from, to }) => [from, to])

describe('glideToContent', () => {
  it('glides from the height it was at, as long and on the same curve as the sheet’s own transition', () => {
    const { glides, change } = opened({ content: 80 })
    expect(glides).toEqual([])
    change({ content: 280 })
    expect(ways(glides)).toEqual([['-200px', '0px']])
    expect(glides[0].options).toEqual({ duration: 320, easing: 'linear' })
  })

  it('glides down as the content shrinks', () => {
    const { glides, change } = opened({ content: 280 })
    change({ content: 80 })
    expect(ways(glides)).toEqual([['200px', '0px']])
  })

  it.each([
    ['a phone, where the dialog scrolls it', false, ['-2000px', '-1550px']],
    ['desktop, where the body does', true, ['-2000px', '-1530px']],
  ])('leaves what doesn’t fit out of sight on %s', (_, desktop, way) => {
    const { glides, change } = opened({ content: 0, max: desktop ? 520 : 600, desktop })
    change({ content: 2000 })
    expect(ways(glides)).toEqual([way])
  })

  it('glides as a footer comes, with the same content over it', () => {
    const { glides, change } = opened({ content: 80 })
    change({ foot: 70 })
    expect(ways(glides)).toEqual([['-70px', '0px']])
  })

  it('glides as a footer comes with content taller by as much', () => {
    const { glides, change } = opened({ content: 80 })
    change({ content: 150, foot: 70 })
    expect(ways(glides)).toEqual([['-140px', '0px']])
  })

  it('runs on as desktop’s body, which scrolls at rest, is as tall as its content meanwhile', () => {
    const { glides, change, frame } = opened({ content: 80, desktop: true })
    change({ content: 2000 })
    frame(-1500)
    expect(glides.map(({ playState }) => playState)).toEqual(['running'])
  })

  it.each([
    ['a phone', false],
    ['desktop', true],
  ])('doesn’t take what hangs out of the content on %s for a part that doesn’t fit', (_, desktop) => {
    const { glides, change } = opened({ content: 80, desktop })
    change({ content: 280, hang: 60 })
    expect(ways(glides)).toEqual([['-200px', '0px']])
  })

  it.each([
    ['the dialog, as on a phone', ({ dialog }: { dialog: HTMLElement }) => dialog],
    ['the body, as on desktop', ({ body }: { body: HTMLElement }) => body],
  ])('shows the new height at once when %s is scrolled to something in the new content', (_, scroller) => {
    const open = opened({ content: 80 })
    scroller(open).scrollTop = 40
    open.change({ content: 2000 })
    expect(open.glides).toEqual([])
    // And glides from there once it's back at its start.
    scroller(open).scrollTop = 0
    open.change({ content: 80 })
    expect(open.glides).toHaveLength(1)
  })

  it('leaves no style of its own on the sheet', () => {
    const { dialog, body, gliding, change } = opened({ content: 80 })
    Object.assign(gliding, { dialog: 285, body: 315 })
    change({ content: 280 })
    expect([body.style.marginBottom, body.style.overflowY, dialog.style.overflowY]).toEqual(['', '', ''])
  })

  // Where they take up room, the content beside one would wrap anew and cut the glide short.
  it.each([
    ['desktop’s body’s, which the margin takes away', { body: 315 }, [{ scroller: 'body', overflowY: ['scroll', 'scroll'], duration: 320, cancelled: false }]],
    ['a phone’s dialog’s, which it brings', { dialog: 285 }, [{ scroller: 'dialog', overflowY: ['hidden', 'hidden'], duration: 320, cancelled: false }]],
    ['none, where they take up no room', {}, []],
  ])('keeps the scrollbars as they are at rest: %s', (_, widths, expected) => {
    const { held, gliding, change } = opened({ content: 80 })
    Object.assign(gliding, widths)
    change({ content: 280 })
    expect(held).toEqual(expected)
  })

  it('lets go of the scrollbars with a glide cut short, and only of that one’s', () => {
    const { held, gliding, change, frame } = opened({ content: 80 })
    gliding.body = 315
    change({ content: 280 })
    frame(-100)
    change({ content: 130 })
    expect(held.map(({ cancelled }) => cancelled)).toEqual([true, false])
  })

  it('stays put as content past what fits changes', () => {
    const { glides, change } = opened({ content: 2000 })
    change({ content: 3000 })
    expect(glides).toEqual([])
  })

  it('takes a change on its way from where it has got to', () => {
    const { glides, change, frame } = opened({ content: 80 })
    change({ content: 280 })
    frame(-150)
    frame(-60)
    expect(glides).toHaveLength(1)
    // 220 px of content tall by then.
    change({ content: 100 })
    expect(glides[0].playState).toBe('idle')
    expect(ways(glides.slice(1))).toEqual([['120px', '0px']])
  })

  it('takes it from there with a part out of sight too', () => {
    const { glides, change, frame } = opened({ content: 80 })
    change({ content: 2000 })
    frame(-1650)
    // 350 px of content tall by then, 100 short of what fits.
    change({ content: 150 })
    expect(ways(glides.slice(1))).toEqual([['200px', '0px']])
  })

  it('glides again after the last one got there', () => {
    const { glides, change, end } = opened({ content: 80 })
    change({ content: 280 })
    end()
    change({ content: 180 })
    expect(ways(glides)).toEqual([['-200px', '0px'], ['100px', '0px']])
  })

  // The sheet's own transitions follow the keyboard, and a turned phone or a resized window lays it out anew.
  it.each([
    ['the room above it', (change: (next: object) => void) => change({ content: 280, room: 60 })],
    ['its width', (change: (next: object) => void) => change({ content: 280, width: 844 })],
    ['what the keyboard leaves visible', (change: (next: object) => void) => {
      document.documentElement.style.setProperty('--visible-height', '400px')
      change({ content: 280 })
    }],
    ['the keyboard', (change: (next: object) => void) => {
      document.documentElement.style.setProperty('--keyboard-inset', '300px')
      change({ content: 280 })
    }],
  ])('doesn’t glide along with a change of %s, and glides from there next', (_, around) => {
    const { glides, change } = opened({ content: 80 })
    around(change)
    expect(glides).toEqual([])
    change({ content: 180 })
    expect(ways(glides)).toEqual([['100px', '0px']])
  })

  it('doesn’t glide as less of the same content fits, which the sheet’s own transition follows', () => {
    const { glides, change } = opened({ content: 2000 })
    change({ max: 500 })
    expect(glides).toEqual([])
  })

  it('drops a glide on its way as the keyboard opens', () => {
    const { glides, change, frame, watched } = opened({ content: 80 })
    change({ content: 280 })
    frame(-100)
    change({ room: 0 })
    expect(glides.map(({ playState }) => playState)).toEqual(['idle'])
    // Which resized it too, so it looks away as below.
    expect(watched()).toBe(false)
  })

  it('shows the new height at once with reduced motion, which cuts the transition out', () => {
    const { glides, change } = opened({ content: 80, duration: '0s' })
    change({ content: 280 })
    expect(glides).toEqual([])
  })

  // Resizing what it watches from the report itself is the window's "ResizeObserver loop" error.
  it('looks away for the rest of the frame a glide starts in', () => {
    const { change, frame, watched } = opened({ content: 80 })
    change({ content: 280 })
    expect(watched()).toBe(false)
    frame(-150)
    expect(watched()).toBe(true)
  })

  it('stops watching once let go, in the frame a glide started too, and lets the glide run on', () => {
    const { glides, change, stop, watched } = opened({ content: 80 })
    change({ content: 280 })
    stop()
    expect(frames.size).toBe(0)
    expect(watched()).toBe(false)
    expect(glides[0].playState).toBe('running')
    const other = opened({ content: 80 })
    other.stop()
    expect(other.watched()).toBe(false)
  })

  it('stops watching once let go in the frame one glide cut another short', () => {
    const { change, frame, stop } = opened({ content: 80 })
    change({ content: 280 })
    frame(-100)
    change({ content: 130 })
    stop()
    expect(frames.size).toBe(0)
  })

  it.each([
    ['in a browser without resize observers', () => vi.stubGlobal('ResizeObserver', undefined)],
    ['in a browser without animations', (dialog: HTMLElement) => Object.assign(dialog.querySelector('.ks-sheet-body')!, { animate: undefined })],
    ['when it has no content', (dialog: HTMLElement) => dialog.replaceChildren()],
  ])('leaves the sheet as it is %s', (_, without) => {
    const { dialog, watched } = sheet({ content: 80 })
    without(dialog)
    expect(() => glideToContent(dialog)()).not.toThrow()
    glideToContent(dialog)
    expect(watched()).toBe(false)
  })
})
