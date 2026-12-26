import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stepBack } from './sheetBehind'
import { finishGlide, glideToContent } from './sheetResize'

/**
 * jsdom has no layout, so a test says the sizes a browser would, and reports a resize as its
 * ResizeObserver would. What a glide looks like frame by frame is in e2e/motion.spec.ts.
 */
let observers: Array<{ report: () => void; watched: Set<Element> }> = []

beforeEach(() => {
  observers = []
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
  document.body.replaceChildren()
})

/** The browser's report of a resize of `element`, to whoever watches it. */
const resized = (element: Element | null) => {
  for (const observer of observers) if (element && observer.watched.has(element)) observer.report()
}

const size = (element: Element, sizes: Record<string, () => number>) => {
  for (const [name, get] of Object.entries(sizes)) Object.defineProperty(element, name, { get, configurable: true })
}

/**
 * An open sheet with a 50px title row over `content` px of content and `foot` px of footer, in a
 * dialog no taller than `max`. On a phone, 100px of room above it and the dialog scrolls what
 * doesn't fit; on desktop the body does.
 */
function sheet({ content, pad = 0, max = 600, desktop = false, duration = '0.32s' }: { content: number; pad?: number; max?: number; desktop?: boolean; duration?: string }) {
  const dialog = document.createElement('dialog')
  dialog.style.transitionProperty = 'transform, height'
  dialog.style.transitionDuration = `0.2s, ${duration}`
  dialog.style.setProperty('--ease', ' linear')
  dialog.style.overflowY = desktop ? 'hidden' : 'auto'
  dialog.innerHTML = `${desktop ? '' : '<div class="ks-sheet-space"></div>'}<div class="ks-sheet-inner"><div></div><div class="ks-sheet-body"><div class="ks-sheet-content"></div></div><div></div></div>`
  document.body.replaceChildren(dialog)
  const [space, inner, body, box] = ['space', 'inner', 'body', 'content'].map((name) => dialog.querySelector<HTMLElement>(`.ks-sheet-${name}`)!)
  const now = { content, title: 50, foot: 0, pad, max, room: desktop ? 0 : 100, width: 390 }
  inner.style.paddingBottom = `${pad}px`
  /** The height a running glide has the dialog at. */
  let drawn: number | null = null
  const contentHeight = () => (box.style.height ? parseFloat(box.style.height) : now.content)
  const natural = () => now.room + now.title + contentHeight() + now.foot + now.pad + (parseFloat(inner.style.marginBottom) || 0)
  const height = () => drawn ?? Math.min(now.max, natural())
  size(dialog, { offsetHeight: height, clientHeight: height, scrollHeight: natural, offsetWidth: () => now.width })
  if (space) size(space, { offsetHeight: () => now.room })
  const [title, , foot] = inner.children
  size(title, { offsetHeight: () => now.title })
  size(foot, { offsetHeight: () => now.foot })
  const shownBody = () => height() - now.title - now.foot
  size(body, { offsetHeight: shownBody, scrollHeight: contentHeight, clientHeight: shownBody })
  size(box, { offsetHeight: contentHeight })
  const glides: Array<{ from: string; to: string; options: unknown; playState: string; finish: () => void }> = []
  const held: Array<{ scroller: string; overflowY: string[]; options: unknown; playState: string; finish: () => void }> = []
  const others = [{ id: 'other', playState: 'running', finish: () => void (others[0].playState = 'finished') }]
  const animate = (scroller: string) => (keyframes: Record<string, string[]>, options: { id?: string }) => {
    const animation = {
      id: options.id,
      options,
      playState: 'running',
      finish: () => {
        animation.playState = 'finished'
        if (keyframes.height) drawn = null
      },
      cancel: () => {
        animation.playState = 'idle'
        if (keyframes.height) drawn = null
      },
    }
    if (keyframes.overflowY) return (held.push(Object.assign(animation, { scroller, overflowY: keyframes.overflowY })), animation)
    const [from, to] = keyframes.height
    drawn = parseFloat(from)
    glides.push(Object.assign(animation, { from, to }))
    return animation
  }
  Object.assign(dialog, { animate: animate('dialog'), getAnimations: () => [...others, ...glides, ...held] })
  Object.assign(body, { animate: animate('body') })
  return {
    dialog,
    space,
    title,
    body,
    box,
    foot,
    glides,
    held,
    others,
    /** New sizes, the content's reported, or another part's. */
    change: (next: Partial<typeof now>, part: Element = box) => {
      Object.assign(now, next)
      inner.style.paddingBottom = `${now.pad}px`
      resized(part)
    },
    /** New sizes of what's around the content, the room's reported. */
    around: (next: Partial<typeof now>) => {
      Object.assign(now, next)
      resized(space)
    },
    /** The running glide has got to `height`. */
    at: (height: number) => void (drawn = height),
    /** It has got to its end. */
    end: () => {
      glides.at(-1)!.playState = 'finished'
      drawn = null
    },
  }
}

/** Opened and watched: the first report is of the height it opens at. */
const opened = (options: Parameters<typeof sheet>[0]) => {
  const open = sheet(options)
  const stop = glideToContent(open.dialog)
  resized(open.box)
  return { ...open, stop }
}

const ways = (glides: ReturnType<typeof sheet>['glides']) => glides.map(({ from, to }) => [from, to])

describe('glideToContent', () => {
  it('glides from the height it was at, as long and on the same curve as the sheet’s own transition', () => {
    const { glides, change } = opened({ content: 80 })
    expect(glides).toEqual([])
    change({ content: 280 })
    expect(ways(glides)).toEqual([['230px', '430px']])
    expect(glides[0].options).toMatchObject({ duration: 320, easing: 'linear' })
  })

  it('glides down as the content shrinks', () => {
    const { glides, change } = opened({ content: 280 })
    change({ content: 80 })
    expect(ways(glides)).toEqual([['430px', '230px']])
  })

  it('glides no further than what fits, on desktop, with no room above it, too', () => {
    const phone = opened({ content: 80 })
    phone.change({ content: 2000 })
    expect(ways(phone.glides)).toEqual([['230px', '600px']])
    const desktop = opened({ content: 80, desktop: true })
    desktop.change({ content: 2000 })
    expect(ways(desktop.glides)).toEqual([['130px', '600px']])
  })

  it('stays put as content past what fits changes', () => {
    const { glides, change } = opened({ content: 2000 })
    change({ content: 3000 })
    expect(glides).toEqual([])
  })

  // A field that an error's room covered: a glide would hold the scroller, and take it out of view (#869).
  it('says when a new height is laid out, with no glide on its way, and doesn’t glide where that scrolled the sheet', () => {
    const open = sheet({ content: 80 })
    const playing: string[][] = []
    glideToContent(open.dialog, () => {
      playing.push([...open.glides, ...open.held].map(({ playState }) => playState))
      if (playing.length > 1) open.dialog.scrollTop = 40
    })
    resized(open.box)
    expect(playing).toEqual([])
    open.change({ content: 280 })
    expect(playing).toEqual([[]])
    expect(ways(open.glides)).toEqual([['230px', '430px']])
    open.at(300)
    open.change({ foot: 70 }, open.foot)
    expect(playing).toEqual([[], ['idle', 'idle']])
    expect(open.glides).toHaveLength(1)
  })

  it('counts a footer that comes or goes with the content', () => {
    const { glides, change, end } = opened({ content: 80 })
    change({ content: 150, foot: 70 })
    end()
    change({ content: 80, foot: 0 })
    expect(ways(glides)).toEqual([['230px', '370px'], ['370px', '230px']])
  })

  // The home indicator's area: the sheet's own padding, which a footer takes over.
  it('glides from where it was as the sheet’s own padding goes to the footer, and back', () => {
    const { glides, change, end } = opened({ content: 80, pad: 34 })
    change({ content: 150, foot: 104, pad: 0 })
    end()
    change({ content: 80, foot: 0, pad: 34 })
    expect(ways(glides)).toEqual([['264px', '404px'], ['404px', '264px']])
  })

  it('glides as the footer or the title row alone changes, with the same content', () => {
    const { title, foot, glides, change, end } = opened({ content: 80 })
    change({ foot: 70 }, foot)
    end()
    change({ title: 90 }, title)
    expect(ways(glides)).toEqual([['230px', '300px'], ['300px', '340px']])
  })

  it('glides as a footer that wasn’t there comes alone', async () => {
    const open = sheet({ content: 80 })
    open.foot.remove()
    glideToContent(open.dialog)
    resized(open.box)
    open.title.after(open.foot)
    // A change of what's in the sheet is told of once the code that made it is through.
    await Promise.resolve()
    open.change({ foot: 70 }, open.foot)
    expect(ways(open.glides)).toEqual([['230px', '300px']])
  })

  // As the button that comes with a list of files is taller than the spinner before it.
  it('glides from where it was as a footer taller than all the old content comes', () => {
    const { glides, change } = opened({ content: 10 })
    change({ content: 100, foot: 70 })
    expect(ways(glides)).toEqual([['160px', '320px']])
  })

  it('takes a change on its way from where it has got to, in its first frame too', () => {
    const { glides, held, change, at } = opened({ content: 80 })
    change({ content: 280 })
    // Not a frame further yet.
    change({ content: 180 })
    at(300)
    change({ content: 100 })
    expect(ways(glides)).toEqual([['230px', '430px'], ['230px', '330px'], ['300px', '250px']])
    for (const each of [glides, held]) expect(each.map(({ playState }) => playState)).toEqual(['idle', 'idle', 'running'])
  })

  it('glides again after the last one got there', () => {
    const { glides, change, end } = opened({ content: 80 })
    change({ content: 280 })
    end()
    change({ content: 180 })
    expect(ways(glides)).toEqual([['230px', '430px'], ['430px', '330px']])
  })

  // One that came or went on the way would wrap the content anew.
  it.each([
    ['a phone’s dialog', false, 80, 'dialog', 'hidden'],
    ['a phone’s dialog', false, 2000, 'dialog', 'scroll'],
    ['desktop’s body', true, 80, 'body', 'hidden'],
    ['desktop’s body', true, 2000, 'body', 'scroll'],
  ])('keeps the scrollbar of %s as it will be at rest (desktop: %s, %s px of content)', (_, desktop, content, scroller, overflowY) => {
    const { held, change } = opened({ content: 280, desktop })
    change({ content })
    expect(held).toMatchObject([{ scroller, overflowY: [overflowY, overflowY], options: { duration: 320 } }])
  })

  // Changed in the observer's report, it would wrap the content anew in the same frame: the window's
  // "ResizeObserver loop" error.
  it('keeps the scrollbar as it is along a change on its way, and as the new height needs it next', () => {
    const { held, change, at, end } = opened({ content: 80 })
    change({ content: 280 })
    change({ content: 2000 })
    end()
    change({ content: 80 })
    end()
    change({ content: 2000 })
    at(400)
    change({ content: 80 })
    end()
    change({ content: 280 })
    expect(held.map(({ overflowY }) => overflowY[0])).toEqual(['hidden', 'hidden', 'hidden', 'scroll', 'scroll', 'hidden'])
  })

  // Let go there, its scrollbar would go in the observer's report, for the same error (#818).
  it.each([
    ['a phone', false, 430],
    ['desktop', true, 330],
  ])('keeps the scrollbar as it is on %s when a change on its way leaves the sheet as tall as it has got', (_, desktop, height) => {
    const { glides, held, change, at } = opened({ content: 80, desktop })
    change({ content: 2000 })
    at(height)
    change({ content: 280 })
    expect(ways(glides).at(-1)).toEqual([`${height}px`, `${height}px`])
    expect(held.map(({ overflowY, playState }) => [overflowY[0], playState])).toEqual([['scroll', 'idle'], ['scroll', 'running']])
  })

  it('leaves no style of its own on the sheet', () => {
    const { dialog, change } = opened({ content: 10 })
    const styles = () => [...dialog.querySelectorAll<HTMLElement>('*')].map(({ style }) => style.cssText)
    const before = styles()
    change({ content: 100, foot: 70 })
    expect(styles()).toEqual(before)
  })

  it.each([
    ['the dialog, as on a phone', false],
    ['the body, as on desktop', true],
  ])('shows the new height at once when %s is scrolled to something in the new content', (_, desktop) => {
    const { dialog, body, glides, change } = opened({ content: 80, desktop })
    const scroller = desktop ? body : dialog
    scroller.scrollTop = 40
    change({ content: 2000 })
    expect(glides).toEqual([])
    // And glides from there once it's back at its start.
    scroller.scrollTop = 0
    change({ content: 80 })
    expect(glides).toHaveLength(1)
  })

  // The stylesheet's transitions follow the keyboard, and a turned phone lays the sheet out anew.
  it('is left to a change of its width, and glides from there next', () => {
    const { glides, change } = opened({ content: 80 })
    change({ content: 280, width: 844 })
    expect(glides).toEqual([])
    change({ content: 180 })
    expect(ways(glides)).toEqual([['430px', '330px']])
  })

  it('is left to a change of the room above it, and drops a glide on its way', () => {
    const { glides, held, change, around } = opened({ content: 80 })
    around({ room: 90 })
    expect(glides).toEqual([])
    change({ content: 280 })
    expect(ways(glides)).toEqual([['220px', '420px']])
    around({ room: 0 })
    expect([...glides, ...held].map(({ playState }) => playState)).toEqual(['idle', 'idle'])
  })

  it('runs on as its content is reported at the same height', () => {
    const { glides, change } = opened({ content: 80 })
    change({ content: 280 })
    change({})
    expect(glides.map(({ playState }) => playState)).toEqual(['running'])
  })

  // sheetBehind.ts watches its height then, which a glide would change again in the same frame.
  it('shows the new height at once under another sheet', () => {
    const { dialog, glides, change } = opened({ content: 80 })
    const { transitionProperty, transitionDuration } = dialog.style
    stepBack(dialog)
    // Stepping back gives the stylesheet's transitions their say again, which a test has none of.
    Object.assign(dialog.style, { transitionProperty, transitionDuration })
    change({ content: 280 })
    expect(glides).toEqual([])
  })

  it('ends with finishGlide, its scrollbar’s hold too, and nothing else that moves the sheet', () => {
    const { dialog, glides, held, others, change } = opened({ content: 80 })
    change({ content: 280 })
    finishGlide(dialog)
    expect([...glides, ...held, ...others].map(({ playState }) => playState)).toEqual(['finished', 'finished', 'running'])
    expect(dialog.offsetHeight).toBe(430)
  })

  it('lets a glide on its way run on under another sheet, its height watched by then', () => {
    const { dialog, glides, change } = opened({ content: 80 })
    change({ content: 280 })
    stepBack(dialog)
    change({ content: 180 })
    expect(glides.map(({ playState }) => playState)).toEqual(['running'])
  })

  it('shows the new height at once with reduced motion, which cuts the transition out', () => {
    const { glides, change } = opened({ content: 80, duration: '0s' })
    change({ content: 280 })
    expect(glides).toEqual([])
  })

  it('stops watching once let go, a footer that comes later too, and lets the glide run on', async () => {
    const { foot, glides, change, around, stop } = opened({ content: 80 })
    foot.remove()
    change({ content: 280 })
    stop()
    change({ content: 80 })
    around({ room: 0 })
    document.querySelector('.ks-sheet-inner')!.append(foot)
    await Promise.resolve()
    change({ foot: 70 }, foot)
    expect(glides.map(({ playState }) => playState)).toEqual(['running'])
  })

  it.each([
    ['in a browser without resize observers', () => vi.stubGlobal('ResizeObserver', undefined)],
    ['in a browser without animations', (dialog: HTMLElement) => Object.assign(dialog, { animate: undefined })],
    ['when it has no content', (dialog: HTMLElement) => dialog.replaceChildren()],
  ])('leaves the sheet as it is %s', (_, without) => {
    const { dialog } = sheet({ content: 80 })
    without(dialog)
    expect(() => glideToContent(dialog)()).not.toThrow()
    glideToContent(dialog)
    expect(observers.filter(({ watched }) => watched.size > 0)).toEqual([])
  })
})
