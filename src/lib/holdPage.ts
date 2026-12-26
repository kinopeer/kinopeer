import { keyboardArea, opensKeyboard } from './keyboardInset'

/** Where a field goes while Safari decides whether to scroll to it: far above the page's top. */
const OUT_OF_VIEW = 'translateY(-2000px)'

/**
 * How long a field stays out of view when focus moves to it with the keyboard already open and no
 * tap on it (the keyboard's previous and next buttons): Safari centers such a field a moment after
 * focus, not at it (40-60 ms in the iOS Simulator), so a frame isn't enough.
 */
const NAVIGATION_HOLD_MS = 100

/** How far a finger moves before its swipe has a direction, in pixels, like a sheet's drag. */
const SLOP = 4

/**
 * Where the window sits during a hold, in pixels. Not the very top: going there brings Safari's
 * collapsed toolbar back, which shrinks the viewport under an open sheet.
 */
const PINNED_AT = 1

type Axis = 'x' | 'y'

let holds = 0
let current: { stop: () => void; pinAhead: () => void } | null = null
/**
 * Keeps the page behind an open modal still on a touch screen. `overflow: hidden` on <html>
 * (base.css) stops a finger on the page, but with the on-screen keyboard open iOS Safari still
 * scrolls it: focusing a field scrolls the page to it, although the sheet already sits above the
 * keyboard (`trackKeyboardInset`), and a swipe that nothing in the modal scrolls pans the page. So,
 * until every hold is released:
 *
 * - a swipe moves the page only through a box under the finger that has more to show along the
 *   swipe (the sheet's body, a row of chips across); two fingers still zoom;
 * - a field that opens the keyboard moves far above the page's top for the frame in which it gets
 *   focus, so Safari scrolls nothing to show it (for `NAVIGATION_HOLD_MS` when the keyboard's
 *   arrows moved focus there); then it's brought into view in its own scroller (on a phone the sheet,
 *   past its sticky title row and footer), once the keyboard has opened;
 * - from the moment a modal with such a field opens, the window sits by the top (`PINNED_AT`) and
 *   the body's negative margin keeps the page where it was: on a page scrolled further, opening the
 *   keyboard takes the window to the top in Safari whatever a sheet's field is, and scrolling back
 *   from there leaves the layout viewport behind, up by the keyboard's height, with sticky bars and
 *   the backdrop in it. Doing this when a field gets focus, with the page and the sheet in place
 *   until then, made them jump on a phone, likely because the margin reached the screen before the
 *   scroll did. With the keyboard already open over the page, or a field that came later, it waits
 *   for the field's focus. A modal with no such field leaves the page alone: nothing opens the
 *   keyboard, and a link in it leaves the page's real place for the browser to bring back;
 * - if the page scrolls anyway, it goes back to where the hold keeps it, so nothing may scroll the
 *   page on purpose while a modal is open.
 *
 * `modal` is the modal being opened, with its contents committed. Returns a function that releases
 * this hold. Not under a mouse, like base.css.
 */
export function holdPage(modal?: Element | null, view: Window = window): () => void {
  if (!view.matchMedia?.('(pointer: coarse)').matches) return () => {}
  if (holds++ === 0) current = start(view)
  if (modal && Array.from(modal.querySelectorAll('input, textarea')).some(opensKeyboard)) current?.pinAhead()
  let released = false
  return () => {
    if (released) return
    released = true
    if (--holds > 0) return
    current?.stop()
    current = null
  }
}

function start(view: Window) {
  const doc = view.document
  const viewport = view.visualViewport
  const { scrollX, scrollY } = view
  // Where the window goes back to if it scrolls.
  let top = scrollY
  let unpin: (() => void) | null = null
  let touch: { x: number; y: number; target: EventTarget | null } | null = null
  let scrolls: boolean | null = null
  let field: HTMLElement | null = null
  // Whether a swipe has scrolled something since the field got focus or the keyboard changed, and
  // whether that left the field out of view.
  let swiped = false
  let sweptAway = false
  // What the last finger went down on, until it moves off as a swipe or a focus reads it.
  let tapped: EventTarget | null = null

  const onTouchStart = (event: TouchEvent) => {
    // The first finger's, which goes on swiping after a pinch.
    const first = event.touches[0]
    touch = first ? { x: first.clientX, y: first.clientY, target: first.target ?? event.target } : null
    scrolls = null
    tapped = event.target
  }
  const onTouchMove = (event: TouchEvent) => {
    if (event.touches.length > 1) return
    const first = event.touches[0]
    // A finger that was already down when the hold began.
    if (!touch || !first) return event.preventDefault()
    if (scrolls === null) {
      const dx = first.clientX - touch.x
      const dy = first.clientY - touch.y
      // Too short to have a direction yet: the page moves under it only if nothing could scroll.
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) {
        if (!scrollerOf(touch.target, 'x', view) && !scrollerOf(touch.target, 'y', view)) event.preventDefault()
        return
      }
      tapped = null
      // Decided once per swipe, along the way it first went.
      scrolls = scrollerOf(touch.target, Math.abs(dx) > Math.abs(dy) ? 'x' : 'y', view) !== null
    }
    if (scrolls) swiped = true
    else event.preventDefault()
  }
  const keyboardOpen = () =>
    !!viewport &&
    !!keyboardArea({
      layoutHeight: view.innerHeight,
      height: viewport.height,
      offsetTop: viewport.offsetTop,
      scale: viewport.scale,
    })
  const reveal = () => {
    // Out of view, it would be measured 2000px up; the end of the hold reveals it.
    if (field && doc.activeElement === field && field.style.transform !== OUT_OF_VIEW) bringIntoView(field, view)
  }
  // What the field's scroller leaves it changes after the keyboard has opened too: as a row pinned in it
  // or beside it grows, such as a sheet's footer that got an error, and as the sheet follows the keyboard,
  // until its transition ends (#869). Not where a swipe has scrolled the field away since. The scroller's own size
  // isn't observed: a sheet's glide (sheetResize.ts) changes it from an observer of its own, which would
  // raise the browser's "ResizeObserver loop" error.
  const follow = () => {
    if (!sweptAway) reveal()
  }
  const onTransitionEnd = ({ target }: TransitionEvent) => {
    if ((target as Element).contains(field)) follow()
  }
  // Read as it scrolls, not as a row grows: the row covers the field by then.
  const onBoxScroll = ({ target }: Event) => {
    if (swiped && field && target instanceof Element && target.contains(field)) sweptAway = !inView(field, view)
  }
  const pinned = typeof ResizeObserver === 'function' ? new ResizeObserver(follow) : undefined
  const watchPinned = (target: HTMLElement) => {
    pinned?.disconnect()
    for (const row of rowsAround(target, view)) pinned?.observe(row)
  }
  const onKeyboard = () => {
    swiped = sweptAway = false
    reveal()
  }
  const pin = () => {
    if (unpin || scrollY <= 0) return
    const { marginTop } = doc.body.style
    top = PINNED_AT
    doc.body.style.marginTop = `${PINNED_AT - scrollY}px`
    view.scrollTo(scrollX, PINNED_AT)
    unpin = () => {
      doc.body.style.marginTop = marginTop
      view.scrollTo(scrollX, scrollY)
    }
  }
  const onFocus = (event: FocusEvent) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || !opensKeyboard(target)) return
    pin()
    field = target
    swiped = sweptAway = false
    watchPinned(target)
    const byTap = tapped instanceof Node && target.contains(tapped)
    tapped = null
    // Focused again before the frame that puts it back: that frame still has its own transform.
    if (target.style.transform === OUT_OF_VIEW) return
    const transform = target.style.transform
    target.style.transform = OUT_OF_VIEW
    const back = () => {
      target.style.transform = transform
      reveal()
    }
    if (keyboardOpen() && !byTap) view.setTimeout(back, NAVIGATION_HOLD_MS)
    else view.requestAnimationFrame(back)
  }
  const onScroll = () => view.scrollTo(scrollX, top)

  doc.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
  doc.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })
  doc.addEventListener('focus', onFocus, true)
  doc.addEventListener('scroll', onBoxScroll, true)
  view.addEventListener('scroll', onScroll)
  // The keyboard opening shrinks the sheet, which can hide the field again.
  viewport?.addEventListener('resize', onKeyboard)
  doc.addEventListener('transitionend', onTransitionEnd)
  // Its focus came before this hold: StrictMode's second effect run, after showModal focused it.
  const focused = doc.activeElement
  if (focused instanceof HTMLElement && opensKeyboard(focused)) {
    field = focused
    watchPinned(focused)
  }
  return {
    stop() {
      doc.removeEventListener('touchstart', onTouchStart, { capture: true })
      doc.removeEventListener('touchmove', onTouchMove, { capture: true })
      doc.removeEventListener('focus', onFocus, true)
      doc.removeEventListener('scroll', onBoxScroll, true)
      view.removeEventListener('scroll', onScroll)
      viewport?.removeEventListener('resize', onKeyboard)
      doc.removeEventListener('transitionend', onTransitionEnd)
      pinned?.disconnect()
      unpin?.()
    },
    pinAhead() {
      if (!keyboardOpen()) pin()
    },
  }
}

/** The nearest element from the target up that scrolls along the axis and has more to show. */
function scrollerOf(target: EventTarget | null, axis: Axis, view: Window): Element | null {
  for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
    const { overflowX, overflowY } = view.getComputedStyle(node)
    if (/auto|scroll/.test(axis === 'x' ? overflowX : overflowY) && overflows(node, axis)) return node
  }
  return null
}

/**
 * The rows that take their room from the field as they grow: pinned in the box that scrolls it, and in
 * a modal whose body scrolls between them, as a desktop sheet's, those beside that box. The modal is a
 * phone sheet's box itself, also while it doesn't scroll along its glide.
 */
function rowsAround(field: HTMLElement, view: Window): Element[] {
  const modal = field.closest('dialog')
  const rows: Element[] = []
  for (let node: Element = field; node.parentElement; node = node.parentElement) {
    rows.push(...pinnedBeside(node, view))
    const box = node.parentElement
    if (box === modal) return rows
    if (/auto|scroll/.test(view.getComputedStyle(box).overflowY)) return modal ? [...rows, ...besides(box)] : rows
  }
  return []
}

function besides(node: Element): Element[] {
  return Array.from(node.parentElement?.children ?? []).filter((sibling) => sibling !== node)
}

/** The rows stuck at an edge of the box, not those whose offset is out of it (`top: -100vh`): they scroll away with the content. */
function pinnedBeside(node: Element, view: Window): Element[] {
  return besides(node).filter((sibling) => {
    const { position, top } = view.getComputedStyle(sibling)
    return position === 'sticky' && !(Number.parseFloat(top) < 0)
  })
}

function overflows(element: Element, axis: Axis): boolean {
  return axis === 'x' ? element.scrollWidth > element.clientWidth : element.scrollHeight > element.clientHeight
}

/** Scrolls the field's own scroller, not the page, the least that shows all of the field. */
function bringIntoView(field: HTMLElement, view: Window) {
  const scroller = scrollerOf(field.parentElement, 'y', view)
  if (!scroller) return
  const box = shownBy(scroller, field, view)
  const rect = field.getBoundingClientRect()
  if (rect.top < box.top) scroller.scrollTop -= box.top - rect.top
  // A field taller than the box keeps its top in view.
  else if (rect.bottom > box.bottom) scroller.scrollTop += Math.min(rect.bottom - box.bottom, rect.top - box.top)
}

/** Whether some of the field shows in its own scroller. */
function inView(field: HTMLElement, view: Window): boolean {
  const scroller = scrollerOf(field.parentElement, 'y', view)
  if (!scroller) return true
  const box = shownBy(scroller, field, view)
  const rect = field.getBoundingClientRect()
  return rect.bottom > box.top && rect.top < box.bottom
}

/**
 * The part of the scroller that shows its content: without what it pins over it at its top and
 * bottom (a phone sheet's title row and footer, sticky in the dialog that scrolls). Only the
 * siblings of the field and of its parents up to the scroller are read, which a sheet's sticky rows
 * are, rather than every element of a long list.
 */
function shownBy(scroller: Element, field: HTMLElement, view: Window): { top: number; bottom: number } {
  const box = scroller.getBoundingClientRect()
  // A phone sheet's dialog goes on below the screen (`--sheet-below`), which shows nothing there:
  // the box ends where what's visible does, and the footer is pinned at that end.
  const visible = view.visualViewport ? view.visualViewport.offsetTop + view.visualViewport.height : view.innerHeight
  let top = box.top
  let bottom = Math.min(box.bottom, visible)
  const end = bottom
  for (let node: Element = field; node.parentElement && node !== scroller; node = node.parentElement) {
    for (const sibling of pinnedBeside(node, view)) {
      const pinned = sibling.getBoundingClientRect()
      if (pinned.top <= box.top) top = Math.max(top, pinned.bottom)
      // Within a pixel: the visual viewport's height can be fractional.
      else if (pinned.bottom >= end - 1) bottom = Math.min(bottom, pinned.top)
    }
  }
  return { top, bottom }
}
