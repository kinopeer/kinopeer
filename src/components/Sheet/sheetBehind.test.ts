import { describe, expect, it, vi } from 'vitest'
import { comeForward, fadeBackdrop, followDrag, followShown, growWith, settle, shownAgain, stepBack } from './sheetBehind'

/** A slide out of 320 ms on the given curve, as `slide` in useSheetDrag.ts makes one. */
const slide = (easing = 'cubic-bezier(0.4, 0, 1, 1)') =>
  ({ effect: { getTiming: () => ({ duration: 320, easing }) } }) as unknown as Animation

/** An element whose animations a test reads: each `animate` gives a stub it keeps. */
const animated = () => {
  const element = document.createElement('dialog')
  const animations: Array<{ id: string; cancel: ReturnType<typeof vi.fn> }> = []
  let finish = () => {}
  const animate = vi.fn(() => {
    const animation = { id: '', cancel: vi.fn(), finished: new Promise<void>((resolve) => (finish = resolve)) }
    animations.push(animation)
    return animation
  })
  Object.assign(element, { animate, getAnimations: () => animations })
  return { element, animate, animations, finish: () => finish() }
}

/** A phone sheet's dialog, scrolled by `scrollTop`, and the sheet in it under `offsetTop` of room. */
const scrolled = (scrollTop: number, offsetTop: number) => {
  const dialog = document.createElement('dialog')
  const inner = document.createElement('div')
  inner.className = 'ks-sheet-inner'
  dialog.append(inner)
  Object.defineProperty(dialog, 'scrollTop', { value: scrollTop, configurable: true })
  Object.defineProperty(inner, 'offsetTop', { value: offsetTop, configurable: true })
  return { dialog, inner }
}

/**
 * A phone sheet's dialog with its room above the sheet, whose scroll and room a test moves, as a
 * layout change does while it's behind, with the room's resize reported as ResizeObserver would.
 */
const moved = (scrollTop: number, offsetTop: number, { withRoom = true } = {}) => {
  const dialog = document.createElement('dialog')
  const room = document.createElement('div')
  room.className = 'ks-sheet-space'
  const inner = document.createElement('div')
  inner.className = 'ks-sheet-inner'
  if (withRoom) dialog.append(room)
  dialog.append(inner)
  let scroll = scrollTop
  let top = offsetTop
  Object.defineProperty(dialog, 'scrollTop', { get: () => scroll, configurable: true })
  Object.defineProperty(inner, 'offsetTop', { get: () => top, configurable: true })
  // Animations as the browser runs them: `finished` settles once through, and rejects on a cancel.
  const running: Array<{ id: string; playState: string; cancel: () => void; finished: Promise<void>; finish: () => void }> = []
  for (const element of [dialog, inner]) {
    const own: typeof running = []
    Object.assign(element, {
      animate: () => {
        let finish = () => {}
        let abort = () => {}
        const finished = new Promise<void>((resolve, reject) => {
          finish = resolve
          abort = () => reject(new DOMException('cancelled', 'AbortError'))
        })
        const animation = {
          id: '',
          playState: 'running',
          finished,
          finish: () => ((animation.playState = 'finished'), finish()),
          cancel: () => {
            if (animation.playState === 'running') abort()
            animation.playState = 'idle'
          },
        }
        own.push(animation)
        running.push(animation)
        return animation
      },
      getAnimations: () => own.filter((animation) => animation.playState === 'running'),
    })
  }
  const observers: Array<{ callback: () => void; observed: Element[]; disconnected: boolean }> = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      entry: { callback: () => void; observed: Element[]; disconnected: boolean }
      constructor(callback: () => void) {
        this.entry = { callback, observed: [], disconnected: false }
        observers.push(this.entry)
      }
      observe(target: Element) {
        // As the browser's: a target that isn't an element throws.
        if (!(target instanceof Element)) throw new TypeError('not an Element')
        this.entry.observed.push(target)
      }
      disconnect() {
        this.entry.disconnected = true
      }
    },
  )
  return {
    dialog,
    inner,
    observers,
    /** The browser takes the dialog's scroll back, as when its scroll range shrinks. */
    scrollTo: (to: number) => {
      scroll = to
      dialog.dispatchEvent(new Event('scroll'))
    },
    /** The room above the sheet changes height: the keyboard closed, the window resized. */
    resizeRoom: (to: number) => {
      top = to
      for (const observer of observers) if (!observer.disconnected && observer.observed.includes(room)) observer.callback()
    },
    /** The sheet's own height changes (its list got shorter), and the browser takes the scroll back. */
    resizeSheet: (to: number) => {
      scroll = to
      for (const observer of observers) if (!observer.disconnected && observer.observed.includes(inner)) observer.callback()
    },
    /** Every animation on its way gets through, and what waits on it runs. */
    finishSlides: async () => {
      for (const animation of running) if (animation.playState === 'running') animation.finish()
      // What waits on them was registered before this, so it has run once they've all settled.
      await Promise.allSettled(running.map((animation) => animation.finished))
    },
  }
}

describe('the sheet under the one in front', () => {
  // A sheet behind isn't scrolled, but its layout still changes: the keyboard closing grows the room
  // above it and the browser takes its scroll back. Scaled about where its top in view was, it would
  // show a strip of what's above its title row (round 2 of #774).
  it('scales about the dialog’s top in view as its scroll and room change while it’s behind', () => {
    const { dialog, inner, scrollTo, resizeRoom } = moved(542, 286)
    stepBack(dialog)
    expect(inner.style.getPropertyValue('--behind-top')).toBe('256px')
    scrollTo(472)
    expect(inner.style.getPropertyValue('--behind-top')).toBe('186px')
    resizeRoom(332)
    expect(inner.style.getPropertyValue('--behind-top')).toBe('140px')
  })

  // Its list got shorter while it's behind: the browser takes the scroll back, which the scroll event
  // reports only after that frame is painted, so the sheet's own resize places it first.
  it('scales about the dialog’s top in view as its own height changes while it’s behind', () => {
    const { dialog, inner, resizeSheet } = moved(542, 286)
    stepBack(dialog)
    resizeSheet(500)
    expect(inner.style.getPropertyValue('--behind-top')).toBe('214px')
  })

  // The keyboard of a sheet that closes over it may close along its slide out (its field loses focus
  // as it turns inert): the sheet under keeps its top in view, title row and rounded top included, to
  // the end of its slide forward, as it does while behind (round 3 of #774).
  for (const [name, release] of [
    ['comes forward', (dialog: HTMLElement) => comeForward(dialog, slide())],
    ['slides off itself', (dialog: HTMLElement) => growWith(dialog, slide())],
  ] as const) {
    it(`follows its scroll and room until it ${name} all the way, its rounded top held from them`, async () => {
      const { dialog, inner, observers, scrollTo, resizeRoom, finishSlides } = moved(542, 286)
      stepBack(dialog)
      // The drag let go and the front sheet springs back: it steps back again, still followed once.
      stepBack(dialog)
      expect(observers).toHaveLength(1)
      release(dialog)
      // In front by now, as the stack says once the front one leaves it: the slide forward runs on.
      settle(dialog)
      expect(inner.style.clipPath).toBe('var(--behind-clip)')
      scrollTo(472)
      resizeRoom(332)
      expect(inner.style.getPropertyValue('--behind-top')).toBe('140px')
      await finishSlides()
      expect(observers[0].disconnected).toBe(true)
      expect(inner.style.clipPath).toBe('')
      // Where it scales about stays once it's through, as nothing scales about it.
      scrollTo(400)
      expect(inner.style.getPropertyValue('--behind-top')).toBe('140px')
      // Behind again: followed again.
      stepBack(dialog)
      expect(inner.style.getPropertyValue('--behind-top')).toBe('68px')
      scrollTo(300)
      expect(inner.style.getPropertyValue('--behind-top')).toBe('-32px')
    })
  }

  // Its slide forward cut short by something but a step back ends as one through.
  it('stops following and lets go of its rounded top when its slide forward is cancelled otherwise', async () => {
    const { dialog, inner, observers } = moved(542, 286)
    stepBack(dialog)
    comeForward(dialog, slide())
    settle(dialog)
    const slides = inner.getAnimations()
    for (const animation of slides) animation.cancel()
    await Promise.allSettled(slides.map((animation) => animation.finished))
    expect(inner.style.clipPath).toBe('')
    expect(observers[0].disconnected).toBe(true)
  })

  // A step back cuts its slide forward short and another comes forward at once: what the first slide
  // ends with is no longer its own, so the second keeps its rounded top and following.
  it('keeps the hold of a later slide forward once an earlier one cut short settles', async () => {
    const { dialog, inner, observers, scrollTo } = moved(542, 286)
    stepBack(dialog)
    comeForward(dialog, slide())
    const first = inner.getAnimations()
    stepBack(dialog)
    comeForward(dialog, slide())
    await Promise.allSettled(first.map((animation) => animation.finished))
    expect(inner.style.clipPath).toBe('var(--behind-clip)')
    expect(observers[0].disconnected).toBe(false)
    scrollTo(472)
    expect(inner.style.getPropertyValue('--behind-top')).toBe('186px')
  })

  for (const [name, animate] of [
    ['nothing else', false],
    ['another animation of its own, which isn’t a slide forward', true],
  ] as const) {
    it(`stops following its scroll and room once it’s in front with no slide forward on its way, ${name} running`, () => {
      const { dialog, inner, observers, scrollTo } = moved(542, 286)
      stepBack(dialog)
      if (animate) inner.animate([], {})
      settle(dialog)
      expect(observers[0].disconnected).toBe(true)
      scrollTo(472)
      expect(inner.style.getPropertyValue('--behind-top')).toBe('256px')
    })
  }

  it('follows a sheet with no room above it by its own size', () => {
    const { dialog, inner, resizeSheet } = moved(542, 286, { withRoom: false })
    stepBack(dialog)
    resizeSheet(500)
    expect(inner.style.getPropertyValue('--behind-top')).toBe('214px')
  })

  // Another sheet opens over it before its slide forward is through: it steps back again from there,
  // still followed, and its rounded top is the stylesheet's again, as the class is back.
  it('keeps following when another opens over it along its slide forward', async () => {
    const { dialog, inner, observers, scrollTo, finishSlides } = moved(542, 286)
    stepBack(dialog)
    comeForward(dialog, slide())
    stepBack(dialog)
    expect(inner.style.clipPath).toBe('')
    await finishSlides()
    expect(observers[0].disconnected).toBe(false)
    scrollTo(472)
    expect(inner.style.getPropertyValue('--behind-top')).toBe('186px')
  })

  // The dialog is the scroller, which WebKit can't scale without misplacing its sticky footer (#773):
  // the dialog takes the translate, the sheet in it the scale.
  it('moves the dialog and the sheet in it, the sheet about the dialog’s top in view', () => {
    const { dialog, inner } = scrolled(300, 120)
    const animate = vi.fn(() => ({ id: '', cancel: vi.fn(), finished: new Promise<void>(() => {}) }))
    Object.assign(dialog, { animate, getAnimations: () => [] })
    Object.assign(inner, { animate, getAnimations: () => [] })
    stepBack(dialog)
    expect(inner.style.getPropertyValue('--behind-top')).toBe('180px')
    followDrag(dialog, 0.4)
    expect(dialog.style.getPropertyValue('--behind')).toBe('0.4')
    expect(dialog.style.transition).toBe('none')
    expect(inner.style.transition).toBe('none')
    comeForward(dialog, slide())
    expect(animate.mock.contexts).toEqual([dialog, inner])
    settle(dialog)
    expect(dialog.style.getPropertyValue('--behind')).toBe('')
    expect(dialog.style.transition).toBe('')
    expect(inner.style.transition).toBe('')
    // Where it scales about stays as it comes forward, so it doesn't jump on the way.
    expect(inner.style.getPropertyValue('--behind-top')).toBe('180px')
  })

  it('springs the dialog and the sheet in it back by the stylesheet, dropping their slide forward', () => {
    const { dialog, inner } = scrolled(0, 0)
    const forward = { id: 'ks-sheet-forward', cancel: vi.fn() }
    const dialogForward = { id: 'ks-sheet-forward', cancel: vi.fn() }
    Object.assign(inner, { getAnimations: () => [forward] })
    Object.assign(dialog, { getAnimations: () => [dialogForward] })
    followDrag(dialog, 0.5)
    expect(dialog.style.transition).toBe('none')
    stepBack(dialog)
    expect(dialog.style.transition).toBe('')
    expect(inner.style.transition).toBe('')
    expect(dialogForward.cancel).toHaveBeenCalledOnce()
    expect(forward.cancel).toHaveBeenCalledOnce()
  })

  it('grows the sheet back along the dialog’s own slide off, leaving the dialog to that slide', () => {
    const { dialog, inner } = scrolled(0, 0)
    const animate = vi.fn(() => ({ id: '', cancel: vi.fn(), finished: new Promise<void>(() => {}) }))
    Object.assign(dialog, { animate })
    Object.assign(inner, { animate })
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ transform: 'matrix(0.94, 0, 0, 0.94, 0, 0)' } as unknown as CSSStyleDeclaration)
    growWith(dialog, slide('ease-in'))
    expect(animate.mock.contexts).toEqual([inner])
    expect(animate).toHaveBeenCalledWith([{ transform: 'matrix(0.94, 0, 0, 0.94, 0, 0)' }, { transform: 'none' }], {
      duration: 320,
      easing: 'ease-in',
      fill: 'forwards',
    })
    // The sheet's rounded top in view (Sheet.css), held along the slide from where it's followed,
    // since the class is gone.
    expect(inner.style.clipPath).toBe('var(--behind-clip)')
    const plain = document.createElement('dialog')
    expect(() => growWith(plain, slide())).not.toThrow()
  })

  it('scales about the room above a sheet that sits lower than the dialog’s top', () => {
    const { dialog, inner } = scrolled(0, 240)
    stepBack(dialog)
    expect(inner.style.getPropertyValue('--behind-top')).toBe('-240px')
  })

  it('comes forward as far as the drag pulls the front one down, with no transition, within 0..1', () => {
    const under = document.createElement('dialog')
    followDrag(under, 0.4)
    expect(under.style.getPropertyValue('--behind')).toBe('0.4')
    expect(under.style.transition).toBe('none')
    followDrag(under, 1.3)
    expect(under.style.getPropertyValue('--behind')).toBe('1')
    followDrag(under, -0.2)
    expect(under.style.getPropertyValue('--behind')).toBe('0')
  })

  it('steps back by the stylesheet’s transition when the drag springs back, dropping a slide forward', () => {
    const { element, animate, animations } = animated()
    // Another animation of the element, not the slide forward, stays.
    animate()
    comeForward(element, slide())
    followDrag(element, 0.5)
    stepBack(element)
    expect(element.style.getPropertyValue('--behind')).toBe('')
    expect(element.style.transition).toBe('')
    expect(animations[0].cancel).not.toHaveBeenCalled()
    expect(animations[1].cancel).toHaveBeenCalledOnce()
  })

  it('comes forward from where it is, as long and on the same curve as the slide out', () => {
    const { element, animate, animations } = animated()
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ transform: 'matrix(0.94, 0, 0, 0.94, 0, -16)', getPropertyValue: () => '' } as unknown as CSSStyleDeclaration)
    comeForward(element, slide('ease-in'))
    expect(animate).toHaveBeenCalledWith(
      [{ transform: 'matrix(0.94, 0, 0, 0.94, 0, -16)' }, { transform: 'none' }],
      { duration: 320, easing: 'ease-in', fill: 'forwards' },
    )
    expect(animations[0].id).toBe('ks-sheet-forward')
  })

  it('comes forward by the stylesheet alone where the browser has no animations or refuses one', () => {
    const plain = document.createElement('dialog')
    Object.assign(plain, { animate: undefined })
    expect(() => comeForward(plain, slide())).not.toThrow()
    const refusing = document.createElement('dialog')
    Object.assign(refusing, { animate: () => { throw new TypeError('Invalid easing') } })
    expect(() => comeForward(refusing, slide())).not.toThrow()
  })

  it('settles in front: what the drag left on it goes, and a slide forward on its way runs on', () => {
    const { element, animate, animations } = animated()
    animate()
    comeForward(element, slide())
    followDrag(element, 0.2)
    settle(element)
    expect(element.style.getPropertyValue('--behind')).toBe('')
    expect(element.style.transition).toBe('')
    expect(animations[0].cancel).not.toHaveBeenCalled()
    expect(animations[1].cancel).not.toHaveBeenCalled()
  })

  it('lets its slide forward go once it’s through, so the stylesheet decides where it shows again', async () => {
    const { element, animations, finish } = animated()
    comeForward(element, slide())
    expect(animations[0].cancel).not.toHaveBeenCalled()
    finish()
    await vi.waitFor(() => expect(animations[0].cancel).toHaveBeenCalledOnce())
  })
})

describe('the front sheet’s backdrop', () => {
  it('fades as much as the sheet is dragged off, within 0..1, and is whole again once let go', () => {
    const dialog = document.createElement('dialog')
    followShown(dialog, 0.25)
    expect(dialog.style.getPropertyValue('--sheet-shown')).toBe('0.25')
    followShown(dialog, 2)
    expect(dialog.style.getPropertyValue('--sheet-shown')).toBe('1')
    shownAgain(dialog)
    expect(dialog.style.getPropertyValue('--sheet-shown')).toBe('')
  })

  it('fades out from where it is with the slide, held at the end', () => {
    const { element, animate } = animated()
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ opacity: '0.6' } as CSSStyleDeclaration)
    expect(fadeBackdrop(element, slide('ease-in'))).not.toBeNull()
    expect(animate).toHaveBeenCalledWith(
      { opacity: ['0.6', '0'] },
      { duration: 320, easing: 'ease-in', fill: 'forwards', pseudoElement: '::backdrop' },
    )
  })

  it('goes as the dialog closes where the browser can’t animate a backdrop', () => {
    const refusing = document.createElement('dialog')
    Object.assign(refusing, { animate: () => { throw new TypeError('pseudoElement') } })
    expect(fadeBackdrop(refusing, slide())).toBeNull()
    const plain = document.createElement('dialog')
    Object.assign(plain, { animate: undefined })
    expect(fadeBackdrop(plain, slide())).toBeNull()
  })
})
