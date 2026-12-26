import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { holdPage } from './holdPage'
import { stubDesktop } from './stubDesktop'
import { stubTouchScreen, swipe, swipeMovesPage } from './stubTouchScreen'

let releases: (() => void)[] = []
let frames: FrameRequestCallback[] = []

/** A touch screen, or a desktop's mouse; frames that run only when a test says. */
function stubScreen({ coarse = true } = {}) {
  if (coarse) stubTouchScreen()
  else stubDesktop()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
}

const hold = (modal?: Element) => {
  const release = holdPage(modal)
  releases.push(release)
  return release
}

/** A modal with a text field in it, as `Sheet` and `Dialog` hand it over once it's committed. */
function modalWithField() {
  const modal = document.createElement('dialog')
  // Open, as Sheet's and Dialog's are by the time a field in them gets focus: nothing in a closed
  // dialog can take focus (jsdom 30 does as browsers do), so a focus() there would do nothing.
  modal.setAttribute('open', '')
  const field = document.createElement('input')
  modal.append(field)
  document.body.append(modal)
  return { modal, field }
}

/** A visual viewport: `height` is 410 for one with the keyboard open over the page, by default. */
function stubViewport(size: { height?: number; scale?: number } = { height: 410 }) {
  const viewport = Object.assign(new EventTarget(), { offsetTop: 0 }, size)
  vi.stubGlobal('visualViewport', viewport)
  return viewport
}

const nextFrame = () => {
  const due = frames
  frames = []
  due.forEach((callback) => callback(0))
}

/**
 * A box that scrolls its content along an axis (`overflow-y: auto` by default), with or without
 * more content than it shows, inside `parent` (the page's body by default).
 */
function scroller({ overflowing, axis = 'y', parent = document.body }: { overflowing: boolean; axis?: 'x' | 'y'; parent?: Element }) {
  const box = document.createElement('div')
  const [client, scroll] = axis === 'y' ? ['clientHeight', 'scrollHeight'] : ['clientWidth', 'scrollWidth']
  box.style[axis === 'y' ? 'overflowY' : 'overflowX'] = 'auto'
  Object.defineProperty(box, client, { value: 200 })
  Object.defineProperty(box, scroll, { value: overflowing ? 600 : 200 })
  const child = document.createElement('p')
  box.append(child)
  parent.append(box)
  return { box, child }
}

/** A text field inside a sheet's body that shows 100–300px of the screen, the field at `top`. */
function fieldInBody(top: number, height = 48) {
  const { box } = scroller({ overflowing: true })
  const field = document.createElement('input')
  box.append(field)
  vi.spyOn(box, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 400, 200))
  vi.spyOn(field, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top - box.scrollTop, 400, height))
  return { box, field }
}

/** The sheet's body shrinks to 100–180px of the screen, as the keyboard opening does. */
function shrink(box: HTMLElement, viewport: EventTarget) {
  vi.mocked(box.getBoundingClientRect).mockReturnValue(new DOMRect(0, 100, 400, 80))
  viewport.dispatchEvent(new Event('resize'))
}

/** Reports a box's resize to the observers that watch it, as ResizeObserver would. */
function stubResizes() {
  const observers = new Map<() => void, Set<Element>>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      callback: () => void
      constructor(callback: () => void) {
        this.callback = callback
        observers.set(callback, new Set())
      }
      observe(target: Element) {
        observers.get(this.callback)?.add(target)
      }
      disconnect() {
        observers.get(this.callback)?.clear()
      }
    },
  )
  return (target: Element) => observers.forEach((watched, callback) => watched.has(target) && callback())
}

/** The end of an element's own transition, as a sheet's once it has followed the keyboard. */
function ended(element: Element) {
  element.dispatchEvent(new Event('transitionend', { bubbles: true }))
}

/** A field in a box that pins a footer under it, as a phone sheet does. */
function fieldOverFooter() {
  const { box, field } = fieldInBody(200)
  // Beside the footer stands the box of the field with its label, not the field itself.
  const label = document.createElement('div')
  box.append(label)
  label.append(field)
  const footer = document.createElement('div')
  footer.style.position = 'sticky'
  const covers = vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 250, 400, 50))
  box.append(footer)
  return { box, field, footer, covers }
}

/** A swipe up over the box that scrolls it to `scrollTop`, and the event it fires. */
function swipeTo(box: HTMLElement, scrollTop: number) {
  swipe(box, [{ dx: 0, dy: -50 }])
  box.scrollTop = scrollTop
  box.dispatchEvent(new Event('scroll'))
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  releases.forEach((release) => release())
  releases = []
  frames = []
  document.body.replaceChildren()
  document.body.removeAttribute('style')
})

describe('holdPage', () => {
  it('keeps a swipe outside anything that scrolls off the page', () => {
    stubScreen()
    const backdrop = document.createElement('div')
    document.body.append(backdrop)
    expect(swipeMovesPage(backdrop)).toBe(true)

    hold()
    expect(swipeMovesPage(backdrop)).toBe(false)
  })

  it('lets a swipe scroll a box that has more to show, not one that has nothing to scroll', () => {
    stubScreen()
    hold()
    expect(swipeMovesPage(scroller({ overflowing: true }).child)).toBe(true)
    expect(swipeMovesPage(scroller({ overflowing: false }).child)).toBe(false)
  })

  it('scrolls a box only along the way it has more to show', () => {
    stubScreen()
    hold()
    const row = scroller({ overflowing: true, axis: 'x' }).child
    expect(swipeMovesPage(row, { dx: -50, dy: 0 })).toBe(true)
    expect(swipeMovesPage(row, { dx: 0, dy: -50 })).toBe(false)
  })

  it('scrolls the box around one that has nothing to show', () => {
    stubScreen()
    hold()
    const body = scroller({ overflowing: true }).box
    expect(swipeMovesPage(scroller({ overflowing: false, parent: body }).child)).toBe(true)
  })

  it('keeps the page still under a finger that was already down when the hold began', () => {
    stubScreen()
    hold()
    const body = scroller({ overflowing: true }).child
    expect(swipe(body, [{ dx: 0, dy: -50 }], { down: false })).toEqual([false])
  })

  it('waits for a direction before deciding, so a start too short to have one locks nothing', () => {
    stubScreen()
    hold()
    const row = scroller({ overflowing: true, axis: 'x' }).child
    expect(swipe(row, [{ dx: 0, dy: 0 }, { dx: -50, dy: 0 }])).toEqual([true, true])
    const body = scroller({ overflowing: true }).child
    expect(swipe(body, [{ dx: 1, dy: 0 }, { dx: 1, dy: -50 }])).toEqual([true, true])
  })

  it('keeps even a start too short to have a direction off the page where nothing scrolls', () => {
    stubScreen()
    hold()
    const backdrop = document.createElement('div')
    document.body.append(backdrop)
    expect(swipe(backdrop, [{ dx: 1, dy: 1 }])).toEqual([false])
  })

  it('looks under the first finger, which goes on swiping after a pinch', () => {
    stubScreen()
    hold()
    const backdrop = document.createElement('div')
    document.body.append(backdrop)
    const body = scroller({ overflowing: true }).child
    expect(swipe(backdrop, [{ dx: 0, dy: -50 }], { first: body })).toEqual([true])
  })

  it('keeps a swipe to the direction it first went', () => {
    stubScreen()
    hold()
    const row = scroller({ overflowing: true, axis: 'x' }).child
    expect(swipe(row, [{ dx: 0, dy: 20 }, { dx: 80, dy: 20 }])).toEqual([false, false])
  })

  it('still zooms with two fingers', () => {
    stubScreen()
    hold()
    const backdrop = document.createElement('div')
    document.body.append(backdrop)
    expect(swipeMovesPage(backdrop, { fingers: 2 })).toBe(true)
  })

  it('moves a text field out of the page for the frame it gets focus in, so Safari scrolls nothing', () => {
    stubScreen()
    hold()
    const field = document.createElement('input')
    field.style.transform = 'scale(1)'
    document.body.append(field)

    field.focus()
    expect(field.style.transform).toBe('translateY(-2000px)')
    nextFrame()
    expect(field.style.transform).toBe('scale(1)')
  })

  it("keeps a field the keyboard's arrows moved focus to out of the page until Safari has looked", () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    stubViewport()
    vi.stubGlobal('innerHeight', 714)
    stubScreen()
    hold()
    const field = document.createElement('input')
    document.body.append(field)

    field.focus()
    nextFrame()
    vi.advanceTimersByTime(99)
    expect(field.style.transform).toBe('translateY(-2000px)')
    vi.advanceTimersByTime(1)
    expect(field.style.transform).toBe('')
  })

  it('puts a tapped field back after a frame with the keyboard open', () => {
    stubViewport()
    vi.stubGlobal('innerHeight', 714)
    stubScreen()
    hold()
    const field = document.createElement('input')
    document.body.append(field)

    swipe(field, [])
    field.focus()
    nextFrame()
    expect(field.style.transform).toBe('')
  })

  it('takes a tap for the focus it led to only', () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    stubViewport()
    vi.stubGlobal('innerHeight', 714)
    stubScreen()
    hold()
    const [first, second] = [document.createElement('input'), document.createElement('input')]
    document.body.append(first, second)

    swipe(first, [])
    first.focus()
    nextFrame()
    second.focus()
    first.focus()
    nextFrame()
    expect(first.style.transform).toBe('translateY(-2000px)')
  })

  it('takes no swipe for a tap', () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    stubViewport()
    vi.stubGlobal('innerHeight', 714)
    stubScreen()
    hold()
    const body = scroller({ overflowing: true }).box
    const field = document.createElement('input')
    body.append(field)

    swipe(field, [{ dx: 0, dy: -50 }])
    field.focus()
    nextFrame()
    expect(field.style.transform).toBe('translateY(-2000px)')
  })

  it('leaves the box alone while the field is out of view, then scrolls it in', () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const viewport = stubViewport()
    vi.stubGlobal('innerHeight', 714)
    stubScreen()
    hold()
    const { box, field } = fieldInBody(420)

    field.focus()
    viewport.dispatchEvent(new Event('resize'))
    expect(box.scrollTop).toBe(0)
    vi.advanceTimersByTime(100)
    expect(box.scrollTop).toBe(168)
  })

  it('puts a field focused again before that frame back where it was', () => {
    stubScreen()
    hold()
    const field = document.createElement('input')
    document.body.append(field)

    field.focus()
    field.blur()
    field.focus()
    nextFrame()
    expect(field.style.transform).toBe('')
  })

  it('leaves a field that opens no keyboard where it is', () => {
    stubScreen()
    hold()
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    document.body.append(checkbox)
    checkbox.focus()
    expect(checkbox.style.transform).toBe('')
  })

  it('then scrolls the field into view in its own box, not the page', () => {
    stubScreen()
    hold()
    const { box, field } = fieldInBody(420)
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(168)
    expect(window.scrollTo).not.toHaveBeenCalled()
  })

  it('shows the field past what its box pins over its top and bottom, as a phone sheet its title row and footer', () => {
    stubScreen()
    hold()
    const { box, field } = fieldInBody(420)
    const pin = (top: number, position = 'sticky', height = 50) => {
      const pinned = document.createElement('div')
      pinned.style.position = position
      pinned.style.top = '0px'
      vi.spyOn(pinned, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 400, height))
      box.prepend(pinned)
    }
    // The title row over 100–150px, the footer over 250–300px.
    pin(100)
    pin(250)
    // Neither a row scrolled up past the top, nor a sticky one in the middle that hasn't reached it,
    // nor one outside the box, such as the page's own sticky bar behind a sheet.
    pin(90, 'static', 100)
    pin(180)
    const outside = document.createElement('div')
    outside.style.position = 'sticky'
    vi.spyOn(outside, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 200))
    box.before(outside)
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(218)

    field.blur()
    box.scrollTop = 290
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(270)
  })

  it('shows the field above a footer pinned at the screen’s bottom, the box going on below the screen', () => {
    stubScreen()
    hold()
    const { box, field } = fieldInBody(window.innerHeight - 68)
    // A phone sheet goes on 200px below the screen, its footer pinned over the screen's last 50px.
    vi.mocked(box.getBoundingClientRect).mockReturnValue(new DOMRect(0, 300, 400, window.innerHeight - 100))
    const footer = document.createElement('div')
    footer.style.position = 'sticky'
    vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, window.innerHeight - 50, 400, 50))
    box.append(footer)
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(30)
  })

  // A pixel short of where what's visible ends, as a fractional visual viewport can leave it.
  it('counts a footer that ends within a pixel of what’s visible, as a fractional visual viewport leaves it', () => {
    stubScreen()
    stubViewport({ height: window.innerHeight })
    hold()
    const { box, field } = fieldInBody(window.innerHeight - 69)
    vi.mocked(box.getBoundingClientRect).mockReturnValue(new DOMRect(0, 300, 400, window.innerHeight - 100))
    const footer = document.createElement('div')
    footer.style.position = 'sticky'
    vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, window.innerHeight - 51, 400, 50))
    box.append(footer)
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(30)
  })

  it('takes no room for a title row that scrolls away with the content, as one over an error on a small phone', () => {
    stubScreen()
    hold()
    const { box, field } = fieldInBody(280)
    const row = document.createElement('div')
    row.style.position = 'sticky'
    row.style.top = '-568px'
    // All but the box's last 20px, less than the field takes, until it scrolls.
    vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100 - box.scrollTop, 400, 180))
    box.prepend(row)
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(28)
  })

  it('leaves the box alone for a field in a row it pins, as the title search in a phone sheet’s title row', () => {
    stubScreen()
    hold()
    const { box, field } = fieldInBody(0)
    const row = document.createElement('div')
    row.style.position = 'sticky'
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 400, 80))
    row.append(field)
    box.prepend(row)
    vi.mocked(field.getBoundingClientRect).mockReturnValue(new DOMRect(0, 110, 400, 48))
    box.scrollTop = 100
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(100)
  })

  it('scrolls its box back to a field above what it shows', () => {
    stubScreen()
    hold()
    const { box, field } = fieldInBody(150)
    box.scrollTop = 100
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(50)
  })

  it('keeps the top of a field taller than its box in view', () => {
    const viewport = stubViewport({ height: window.innerHeight })
    stubScreen()
    hold()
    const { box, field } = fieldInBody(200, 120)
    field.focus()
    nextFrame()
    shrink(box, viewport)
    expect(box.scrollTop).toBe(100)
  })

  it('scrolls the field into view again once the keyboard has shrunk its box', () => {
    const viewport = stubViewport({ height: window.innerHeight })
    stubScreen()
    hold()
    const { box, field } = fieldInBody(200)
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(0)

    shrink(box, viewport)
    expect(box.scrollTop).toBe(68)
  })

  it('leaves the box alone when the field lost focus before the keyboard resized it', () => {
    const viewport = stubViewport({ height: window.innerHeight })
    stubScreen()
    hold()
    const { box, field } = fieldInBody(200)
    field.focus()
    nextFrame()
    field.blur()
    shrink(box, viewport)
    expect(box.scrollTop).toBe(0)
  })

  it('scrolls the field into view again as its box shrinks after the keyboard has opened, as a sheet that follows it', () => {
    stubScreen()
    hold()
    const { box, field } = fieldInBody(200)
    // In a box of its own that doesn't scroll, as a field with its label is.
    const label = document.createElement('div')
    box.append(label)
    label.append(field)
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(0)

    vi.mocked(box.getBoundingClientRect).mockReturnValue(new DOMRect(0, 100, 400, 80))
    // A button's own transition says nothing of the box.
    label.append(document.createElement('button'))
    ended(label.lastElementChild!)
    expect(box.scrollTop).toBe(0)
    ended(box)
    expect(box.scrollTop).toBe(68)
  })

  it('leaves the size of the field’s box unwatched, since a sheet’s glide changes it in the frame it reports', () => {
    const resized = stubResizes()
    stubScreen()
    hold()
    const { box, field } = fieldInBody(200)
    field.focus()
    nextFrame()
    vi.mocked(box.getBoundingClientRect).mockReturnValue(new DOMRect(0, 100, 400, 80))
    resized(box)
    expect(box.scrollTop).toBe(0)
  })

  it('scrolls the field into view again as a row its box pins grows, as a sheet’s footer that got an error (#869)', () => {
    const resized = stubResizes()
    stubScreen()
    hold()
    const { box, field, footer, covers } = fieldOverFooter()
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(0)

    covers.mockReturnValue(new DOMRect(0, 180, 400, 120))
    resized(footer)
    expect(box.scrollTop).toBe(68)
  })

  it('follows the rows pinned beside the field that has focus, not beside one that had it, and none once the hold is released', () => {
    const resized = stubResizes()
    stubScreen()
    const release = hold()
    const first = fieldOverFooter()
    const second = fieldOverFooter()
    first.field.focus()
    nextFrame()
    second.field.focus()
    nextFrame()

    second.covers.mockReturnValue(new DOMRect(0, 180, 400, 120))
    resized(first.footer)
    expect(second.box.scrollTop).toBe(0)
    release()
    resized(second.footer)
    ended(second.box)
    expect(second.box.scrollTop).toBe(0)
  })

  it('follows the rows pinned beside a field that has focus when the hold begins', () => {
    const resized = stubResizes()
    stubScreen()
    const release = hold()
    const { box, field, footer, covers } = fieldOverFooter()
    field.focus()
    release()

    hold()
    nextFrame()
    covers.mockReturnValue(new DOMRect(0, 180, 400, 120))
    resized(footer)
    expect(box.scrollTop).toBe(68)
  })

  // On a desktop's width, an iPad's among them, the body scrolls between the title row and the footer.
  it('scrolls the field into view again as a row beside its box in the modal grows, as a desktop sheet’s footer', () => {
    const resized = stubResizes()
    stubScreen()
    hold()
    const { modal } = modalWithField()
    const { box, field } = fieldInBody(200)
    const footer = document.createElement('div')
    modal.replaceChildren(box, footer)
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(0)

    vi.mocked(box.getBoundingClientRect).mockReturnValue(new DOMRect(0, 100, 400, 80))
    resized(footer)
    expect(box.scrollTop).toBe(68)
  })

  it('leaves what stands beside the modal unwatched', () => {
    const resized = stubResizes()
    stubScreen()
    hold()
    const { modal } = modalWithField()
    const { box, field } = fieldInBody(200)
    modal.style.overflowY = 'auto'
    modal.replaceChildren(field)
    const page = document.createElement('div')
    document.body.append(page)
    field.focus()
    nextFrame()
    const measured = vi.mocked(field.getBoundingClientRect).mock.calls.length
    resized(page)
    resized(box)
    expect(field.getBoundingClientRect).toHaveBeenCalledTimes(measured)
  })

  it('follows a row pinned in a modal that doesn’t scroll as the field gets focus, as a sheet along its glide', () => {
    const resized = stubResizes()
    stubScreen()
    hold()
    const { modal } = modalWithField()
    const { box, field, footer, covers } = fieldOverFooter()
    box.style.overflowY = 'hidden'
    modal.replaceChildren(...box.children)
    Object.defineProperty(modal, 'clientHeight', { value: 200 })
    Object.defineProperty(modal, 'scrollHeight', { value: 600 })
    vi.spyOn(modal, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 400, 200))
    vi.mocked(field.getBoundingClientRect).mockImplementation(() => new DOMRect(0, 200 - modal.scrollTop, 400, 48))
    modal.style.overflowY = 'hidden'
    field.focus()
    nextFrame()

    modal.style.overflowY = 'auto'
    covers.mockReturnValue(new DOMRect(0, 180, 400, 120))
    resized(footer)
    expect(modal.scrollTop).toBe(68)
  })

  it('leaves the box where a swipe scrolled the field out of view as a row it pins grows or it moves, until the field gets focus again', () => {
    const resized = stubResizes()
    stubScreen()
    hold()
    const { box, field, footer, covers } = fieldOverFooter()
    field.focus()
    nextFrame()
    // Its bottom edge at the box's top one.
    swipeTo(box, 148)
    covers.mockReturnValue(new DOMRect(0, 180, 400, 120))
    resized(footer)
    ended(box)
    expect(box.scrollTop).toBe(148)

    field.blur()
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(100)
  })

  it('reads nothing of the field as its box scrolls once the hold is released', () => {
    stubScreen()
    const release = hold()
    const { box, field } = fieldOverFooter()
    field.focus()
    nextFrame()
    swipeTo(box, 20)
    release()
    const measured = vi.mocked(field.getBoundingClientRect).mock.calls.length
    box.dispatchEvent(new Event('scroll'))
    expect(field.getBoundingClientRect).toHaveBeenCalledTimes(measured)
  })

  it('leaves the box where a swipe scrolled the field below what it shows', () => {
    const resized = stubResizes()
    stubScreen()
    hold()
    const { box, field, footer } = fieldOverFooter()
    vi.mocked(field.getBoundingClientRect).mockImplementation(() => new DOMRect(0, 350 - box.scrollTop, 400, 48))
    field.focus()
    nextFrame()
    expect(box.scrollTop).toBe(148)
    swipeTo(box, 100)
    resized(footer)
    expect(box.scrollTop).toBe(100)
  })

  it.each([
    ['left the field in view', [20]],
    ['brought the field back into view', [200, 20]],
  ])('scrolls the field into view as a row its box pins grows after a swipe that %s', (_, stops) => {
    const resized = stubResizes()
    stubScreen()
    hold()
    const { box, field, footer, covers } = fieldOverFooter()
    field.focus()
    nextFrame()
    stops.forEach((stop) => swipeTo(box, stop))
    covers.mockReturnValue(new DOMRect(0, 180, 400, 120))
    resized(footer)
    expect(box.scrollTop).toBe(68)
  })

  // As the browser moves the content while the sheet follows the keyboard.
  it.each(['after', 'before'])('scrolls the field into view as a row its box pins grows after a scroll no swipe made, focused %s the hold began', (when) => {
    const resized = stubResizes()
    stubScreen()
    const { box, field, footer } = fieldOverFooter()
    if (when === 'after') hold()
    field.focus()
    if (when === 'before') hold()
    nextFrame()
    box.scrollTop = 200
    box.dispatchEvent(new Event('scroll'))
    resized(footer)
    expect(box.scrollTop).toBe(100)
  })

  it('scrolls the field into view as a row its box pins grows while a swipe scrolls another box, as a row of chips', () => {
    const resized = stubResizes()
    stubScreen()
    hold()
    const { box, field, footer, covers } = fieldOverFooter()
    const chips = scroller({ overflowing: true, axis: 'x', parent: box })
    field.focus()
    nextFrame()
    swipe(chips.box, [{ dx: -50, dy: 0 }])
    covers.mockReturnValue(new DOMRect(0, 180, 400, 120))
    chips.box.dispatchEvent(new Event('scroll'))
    resized(footer)
    expect(box.scrollTop).toBe(68)
  })

  it('brings the field back into a box a swipe scrolled as the keyboard changes, which the box then follows', () => {
    stubScreen()
    const viewport = stubViewport()
    hold()
    const { box, field } = fieldInBody(200)
    // Tapped, so it's back in its place by the next frame though the keyboard is open.
    swipe(field, [])
    field.focus()
    nextFrame()
    swipeTo(box, 200)
    viewport.dispatchEvent(new Event('resize'))
    expect(box.scrollTop).toBe(100)

    vi.mocked(box.getBoundingClientRect).mockReturnValue(new DOMRect(0, 140, 400, 80))
    ended(box)
    expect(box.scrollTop).toBe(60)
  })

  it('puts the page back where it was when the hold began, when it scrolls anyway', () => {
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    hold()
    window.dispatchEvent(new Event('scroll'))
    expect(window.scrollTo).toHaveBeenCalledWith(0, 300)
  })

  it('keeps the window a pixel from the top from the moment a modal with a field opens, the page where it was', () => {
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    hold(modalWithField().modal)
    expect(document.body.style.marginTop).toBe('-299px')
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 1)

    window.dispatchEvent(new Event('scroll'))
    expect(window.scrollTo).toHaveBeenCalledTimes(2)
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 1)
  })

  it('leaves the page where it is for a modal with no field that opens the keyboard', () => {
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    const modal = document.createElement('dialog')
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    modal.append(checkbox, document.createElement('button'))
    document.body.append(modal)

    hold(modal)
    expect(document.body.style.marginTop).toBe('')
    expect(window.scrollTo).not.toHaveBeenCalled()
  })

  it('takes the page for a modal with a field that opens over one without', () => {
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    hold(document.createElement('dialog'))
    hold(modalWithField().modal)
    expect(document.body.style.marginTop).toBe('-299px')
  })

  it('leaves a page pulled past its top alone too', () => {
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(-30)
    hold(modalWithField().modal)
    expect(document.body.style.marginTop).toBe('')
    expect(window.scrollTo).not.toHaveBeenCalled()
  })

  it('leaves a page at the top where it is, so a field brings no scroll', () => {
    stubScreen()
    const { modal, field } = modalWithField()
    hold(modal)
    field.focus()
    expect(document.body.style.marginTop).toBe('')
    expect(window.scrollTo).not.toHaveBeenCalled()
  })

  it('takes a viewport as tall as the window for a closed keyboard', () => {
    stubViewport({ height: window.innerHeight })
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    hold(modalWithField().modal)
    expect(document.body.style.marginTop).toBe('-299px')
  })

  it('takes a viewport a fraction of a pixel short for a closed keyboard', () => {
    stubViewport({ height: window.innerHeight - 0.4 })
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    hold(modalWithField().modal)
    expect(document.body.style.marginTop).toBe('-299px')
  })

  it('takes a viewport pinch zoom shrank for a closed keyboard', () => {
    stubViewport({ height: 410, scale: 2 })
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    hold(modalWithField().modal)
    expect(document.body.style.marginTop).toBe('-299px')
  })

  it('waits for a field that opens the keyboard while the keyboard is open over the page', () => {
    stubViewport()
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    const { modal, field } = modalWithField()
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    modal.append(checkbox)
    hold(modal)
    expect(document.body.style.marginTop).toBe('')
    expect(window.scrollTo).not.toHaveBeenCalled()

    checkbox.focus()
    expect(document.body.style.marginTop).toBe('')

    field.focus()
    expect(document.body.style.marginTop).toBe('-299px')
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 1)
  })

  it('takes a field that has focus when the hold begins, as StrictMode\'s second effect run finds it', () => {
    const viewport = stubViewport({ height: window.innerHeight })
    stubScreen()
    const release = hold()
    const { box, field } = fieldInBody(200)
    field.focus()
    release()

    hold()
    nextFrame()
    shrink(box, viewport)
    expect(box.scrollTop).toBe(68)
  })

  it('leaves the box alone when what has focus when the hold begins opens no keyboard', () => {
    const viewport = stubViewport({ height: window.innerHeight })
    stubScreen()
    const { box, field } = fieldInBody(200)
    field.type = 'checkbox'
    field.focus()

    hold()
    shrink(box, viewport)
    expect(box.scrollTop).toBe(0)
  })

  it('moves the window once, however many fields get focus', () => {
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    const { modal, field: first } = modalWithField()
    const second = document.createElement('input')
    modal.append(second)
    const release = hold(modal)

    first.focus()
    second.focus()
    expect(window.scrollTo).toHaveBeenCalledTimes(1)

    release()
    expect(document.body.style.marginTop).toBe('')
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 300)
  })

  it('puts the page back once the last hold is released', () => {
    stubScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300)
    document.body.style.marginTop = '8px'
    const release = hold(modalWithField().modal)
    const inner = hold()

    inner()
    expect(document.body.style.marginTop).toBe('-299px')
    release()
    expect(document.body.style.marginTop).toBe('8px')
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 300)
  })

  it('holds until every hold is released', () => {
    stubScreen()
    const backdrop = document.createElement('div')
    document.body.append(backdrop)
    const first = hold()
    const second = hold()

    first()
    first()
    expect(swipeMovesPage(backdrop)).toBe(false)
    second()
    expect(swipeMovesPage(backdrop)).toBe(true)
  })

  it('does nothing under a mouse', () => {
    stubScreen({ coarse: false })
    hold()
    const backdrop = document.createElement('div')
    const field = document.createElement('input')
    document.body.append(backdrop, field)
    expect(swipeMovesPage(backdrop)).toBe(true)
    field.focus()
    expect(field.style.transform).toBe('')
  })
})
