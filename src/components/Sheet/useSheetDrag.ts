import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type PointerEvent, type RefObject } from 'react'
import { comeForward, fadeBackdrop, followDrag, followShown, shownAgain, stepBack } from './sheetBehind'
import { shouldClose, stretch } from './sheetDrag'

/** What a pointer-down in the title row leaves alone: its controls keep their taps. */
const CONTROLS = 'button, a, input, select, textarea, label, summary, [role]'
/** Px a pointer moves before it's a drag rather than a press (a long-press still selects text). */
const DRAG_SLOP = 4
/** Ms of moves the release speed is measured over, so one jittery pair of events isn't a flick. */
const SPEED_WINDOW = 80

/** What a swipe from the sheet's content leaves to its own gesture: a field's caret and selection. */
const FIELDS = 'input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable]:not([contenteditable="false"])'

interface Drag {
  dialog: HTMLDialogElement
  /** The pointer's id, or the touch's identifier for a swipe. */
  id: number
  /** A swipe from anywhere on the sheet, followed by touch events, rather than a drag of its top. */
  swipe: boolean
  /** A mouse's handle, whose text stops being selectable once it's a drag; none for a swipe. */
  handle: HTMLElement | null
  /** Where the pointer went down, for the slop. */
  downY: number
  /** Where a drag from the sheet's resting place would have started (the sheet may be mid-spring). */
  startY: number
  y: number
  time: number
  /** The moves within the last SPEED_WINDOW ms, oldest first. */
  samples: { y: number; time: number }[]
  /** Moved past the slop: selection is off and any started selection is cleared. */
  moving: boolean
  /** The sheet's own height as the drag began, which the one under it comes forward by. */
  height: number
  /** Whether it gives above where it rests: not while the keyboard is open. */
  gives: boolean
  /** The sheet under this one, which follows the drag. */
  under: HTMLElement | null
  /** A pull up from a sheet that can't go higher: it gives a little and springs back, never down. */
  pull: boolean
}
type Handler = (event: PointerEvent<HTMLElement>) => void

/** A finger down on the sheet's content, not yet a swipe of the sheet or a scroll. */
interface Touch {
  id: number
  x: number
  y: number
  /** When it went down: the way it moved before the swipe was decided counts toward its speed. */
  time: number
  target: Element
  /** Down on the room above the sheet, which is the backdrop's: nothing there scrolls or drags. */
  backdrop: boolean
}

export interface SheetDrag {
  /** For the handle. */
  handle: {
    onPointerDown: Handler
    onPointerMove: Handler
    onPointerUp: Handler
    onPointerCancel: Handler
    onLostPointerCapture: Handler
    onDragStart: (event: DragEvent<HTMLElement>) => void
  }
  /** For the dialog: a new press forgets the last drag. */
  onPointerDownCapture: () => void
  /**
   * Whether a click is the end of a drag rather than a tap: a drag let go over the backdrop can end
   * in a click on the dialog itself, which would read as a tap on the backdrop, and a swipe from a
   * row in a click on it.
   */
  endsDrag: () => boolean
  /** Whether a swipe slid it off the screen already, on its way to closing. */
  slidOut: () => boolean
  /**
   * A swipe sent it off the screen and it's on its way to closing, as a sheet its owner closes is:
   * leaving in the stack meanwhile, so the one under it is in front as it comes forward. Back to
   * false once it's closed, or put back for an owner that keeps it open.
   */
  sentOff: boolean
}

/**
 * Dragging a sheet down: with a mouse by its handle (the title row), with a finger or a pen
 * from anywhere on it while it's scrolled to its start, so at the height it opened at. A swipe
 * that starts with the sheet raised or scrolled scrolls it, and only the next one drags it. The drag
 * follows the finger inline, the spring back is the stylesheet's transition and the slide off the
 * screen a Web Animation of the same length, after which `onClose` runs. A parent that keeps the
 * sheet open (its next render still has `open`) gets it back in view. So `onClose` closes it with a
 * plain state update, as every caller does: one that closes later (in a transition, after an await)
 * sees it come back before it goes.
 */
export function useSheetDrag(
  ref: RefObject<HTMLDialogElement | null>,
  {
    open,
    onClose,
    enabled,
    space,
    under = () => null,
  }: {
    open: boolean
    onClose: () => void
    enabled: boolean
    /** The room above a phone's sheet, inside the dialog, which scrolls away as the sheet rises. */
    space?: RefObject<HTMLElement | null>
    /** The sheet under this one in the stack, which comes forward as this one is dragged down. */
    under?: () => HTMLElement | null
  },
): SheetDrag {
  const drag = useRef<Drag | null>(null)
  const dragged = useRef(false)
  const exit = useRef<Animation | null>(null)
  const exitFade = useRef<Animation | null>(null)
  // The sheet under the last drag, stepped back again should this one stay open after all.
  const followed = useRef<HTMLElement | null>(null)
  const [closeAsked, setCloseAsked] = useState(0)
  const [sentOff, setSentOff] = useState(false)
  // Closed: not on its way any more, so it's in front of the one under it from the moment it opens again.
  if (!open && sentOff) setSentOff(false)
  // The slide ends a transition after the pointer-up: the parent's callback by then, not that render's.
  const close = useRef(onClose)
  useLayoutEffect(() => {
    close.current = onClose
  })

  /** Back where it opens, with any slide dropped and the stylesheet's transition. */
  const putBack = (dialog: HTMLDialogElement) => {
    exit.current?.cancel()
    exit.current = null
    exitFade.current?.cancel()
    exitFade.current = null
    if (followed.current) stepBack(followed.current)
    followed.current = null
    setSentOff(false)
    dialog.style.transform = ''
    dialog.style.transition = ''
    dialog.style.opacity = ''
    shownAgain(dialog)
  }

  useEffect(() => {
    // A drag the sheet closed under (a second finger tapped Done) never got its end event, nor a
    // swipe its click.
    drag.current = null
    dragged.current = false
    const dialog = ref.current
    // Where a drag left it, from the last time it was open.
    if (open && dialog) putBack(dialog)
  }, [open, ref])

  // An unmounted sheet's slide must not close whatever opens next.
  useEffect(
    () => () => {
      exit.current?.cancel()
      exitFade.current?.cancel()
    },
    [],
  )

  // The render after `onClose`: a parent that closed the sheet has `open` false by now, as its update
  // and this one land together. One that kept it open (busy) gets it back instead of an invisible
  // modal holding the page.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (closeAsked && open && dialog) putBack(dialog)
  }, [closeAsked, open, ref])

  /** Finishes the swipe off the screen, then closes; the open effect puts it back next time. */
  const slideOut = (dialog: HTMLDialogElement, next: HTMLElement | null) => {
    dialog.style.transition = ''
    const animation = slide(dialog)
    if (!animation) {
      askToClose()
      return
    }
    exit.current = animation
    exitFade.current = fadeBackdrop(dialog, animation)
    if (next) comeForward(next, animation)
    setSentOff(true)
    // Closed another way meanwhile (Escape, the backdrop) or opened again: not this slide's to close.
    animation.finished.then(() => {
      if (exit.current !== animation || !dialog.open) return
      askToClose()
    }, () => {})
  }

  const askToClose = () => {
    close.current()
    setCloseAsked((count) => count + 1)
  }

  /** Starts a drag from where the sheet is now, also partway through the opening slide or a spring back. */
  const begin = (dialog: HTMLDialogElement, { pull = false, ...start }: Pick<Drag, 'id' | 'swipe' | 'handle' | 'downY' | 'time'> & { pull?: boolean }): Drag => {
    // Read before the slide is finished below (computed styles are live), the sheet measured where it
    // is then, as its box is.
    const { transform, opacity } = getComputedStyle(dialog)
    const offset = offsetOf(transform)
    const height = sheetHeight(dialog, space?.current ?? null, offset)
    // The opening slide (a CSS animation) animates transform too and would hide the drag until it
    // ends, so the drag takes over from where it has got to. A spring back (a CSS transition) gives
    // way to the inline transform by itself.
    for (const animation of dialog.getAnimations?.() ?? []) {
      if (isCssAnimation(animation) && animation.playState === 'running') animation.finish()
    }
    // Partway faded in, by that slide or by the transition after a drag that cut it short: held there
    // while dragging, and the stylesheet's transition fades in the rest once the drag ends.
    if (parseFloat(opacity) < 1) dialog.style.opacity = opacity
    const current: Drag = {
      ...start,
      dialog,
      startY: start.downY - offset,
      y: start.downY,
      samples: [{ y: start.downY, time: start.time }],
      moving: false,
      height,
      gives: !keyboardOpen(dialog),
      under: under(),
      pull,
    }
    followed.current = current.under
    drag.current = current
    dialog.style.transition = 'none'
    if (offset > 0) dialog.style.transform = `translateY(${offset}px)`
    return current
  }

  const follow = (current: Drag, y: number, time: number) => {
    if (!current.moving && Math.abs(y - current.downY) >= DRAG_SLOP) {
      current.moving = true
      current.handle?.classList.add('is-dragging')
      window.getSelection?.()?.removeAllRanges()
    }
    current.samples.push({ y, time })
    while (current.samples.length > 2 && time - current.samples[0].time > SPEED_WINDOW) current.samples.shift()
    current.y = y
    current.time = time
    // Up past where it rests, it gives a little, as against a spring.
    // Not while the keyboard is open, when nothing of the sheet goes on below the screen to show.
    const moved = current.y - current.startY
    const offset = moved >= 0 ? (current.pull ? 0 : moved) : current.gives ? -stretch(-moved) : 0
    current.dialog.style.transform = `translateY(${offset}px)`
    if (current.height > 0) {
      followShown(current.dialog, 1 - offset / current.height)
      if (current.under) followDrag(current.under, 1 - offset / current.height)
    }
  }

  /** Ends the drag: `letGo` is a release (not a cancel), which may close the sheet. */
  const finish = (current: Drag, letGo: boolean, time: number) => {
    const { dialog } = current
    drag.current = null
    // Only a release can bring a click; a cancelled drag has none to swallow.
    dragged.current = letGo && current.moving
    current.handle?.classList.remove('is-dragging')
    const release = {
      distance: current.y - current.startY,
      speed: speedOf(current.samples),
      idle: time - current.time,
      height: sheetHeight(dialog, space?.current ?? null, current.y - current.startY),
    }
    // A press that never moved is a tap, even on a sheet caught partway down its spring back.
    // A pull up only springs back, however it ends.
    if (letGo && current.moving && !current.pull && shouldClose(release)) {
      slideOut(dialog, current.under)
      return
    }
    // Back to the stylesheet's transition, which springs it back up, and the one under it back.
    if (current.under) stepBack(current.under)
    shownAgain(dialog)
    dialog.style.transition = ''
    dialog.style.transform = ''
    dialog.style.opacity = ''
  }

  const onPointerDown: Handler = (event) => {
    // A sheet already sliding out is on its way to closing. A finger swipes the whole sheet instead,
    // and so does a pen, which on a touch screen sends touch events too (iOS Safari's say 'stylus').
    if (!enabled || drag.current || exit.current || event.button !== 0) return
    if (event.pointerType === 'touch' || event.pointerType === 'pen') return
    const control = (event.target as Element).closest(CONTROLS)
    if (control && event.currentTarget.contains(control)) return
    const dialog = ref.current
    if (!dialog) return
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId)
    } catch {
      // The pointer is already gone: without the capture its end could land anywhere and never come.
      return
    }
    begin(dialog, {
      id: event.pointerId,
      swipe: false,
      handle: event.currentTarget,
      downY: event.clientY,
      time: event.timeStamp,
    })
  }

  const onPointerMove: Handler = (event) => {
    const current = drag.current
    if (!current || current.swipe || event.pointerId !== current.id) return
    follow(current, event.clientY, event.timeStamp)
  }

  const onPointerEnd: Handler = (event) => {
    const current = drag.current
    // lostpointercapture bubbles: only the handle's own capture ending ends the drag.
    if (event.type === 'lostpointercapture' && event.target !== event.currentTarget) return
    if (!current || current.swipe || event.pointerId !== current.id) return
    finish(current, event.type === 'pointerup', event.timeStamp)
  }

  // A finger swipes the sheet from anywhere on it. Touch events rather than pointer events: the
  // browser takes a pointer for its own scrolling (pointercancel) unless the first touchmove is
  // cancelled, which is also what decides between scrolling it and dragging it.
  const swipeHandlers = useRef<SwipeHandlers>({ begin, follow, finish })
  useLayoutEffect(() => {
    swipeHandlers.current = { begin, follow, finish }
  })
  useEffect(() => {
    const dialog = ref.current
    if (!enabled || !open || !dialog) return
    // The finger that went down alone, until its first move past the slop decides.
    let touch: Touch | null = null
    const find = (list: TouchList, id: number) => Array.from(list).find((each) => each.identifier === id)
    const onTouchStart = (event: TouchEvent) => {
      touch = null
      // A click after the last swipe would have come by now.
      dragged.current = false
      // A second finger (a pinch): no swipe starts, and one under way goes on with the first finger.
      // Dragged with a mouse already, or sliding out on its way to closing: none starts either.
      if (event.touches.length !== 1 || drag.current || exit.current) return
      const first = event.changedTouches[0]
      const target = event.target as Element
      // The backdrop's: the room above the sheet, or the dimmed page beside one narrower than the
      // screen, where a touch lands on the dialog itself.
      const backdrop = target === space?.current || target === dialog
      touch = { id: first.identifier, x: first.clientX, y: first.clientY, time: event.timeStamp, target, backdrop }
    }
    const onTouchMove = (event: TouchEvent) => {
      const current = drag.current
      if (current?.swipe) {
        const moved = find(event.touches, current.id)
        if (!moved) return
        event.preventDefault()
        swipeHandlers.current.follow(current, moved.clientY, event.timeStamp)
        return
      }
      // The finger is in `touches` for as long as it's down.
      const moved = touch && find(event.touches, touch.id)
      if (!touch || !moved) return
      if (touch.backdrop) {
        event.preventDefault()
        return
      }
      const dx = moved.clientX - touch.x
      const dy = moved.clientY - touch.y
      // Too short to have a direction yet; decided once, along the way it first went.
      if (Math.abs(dx) < DRAG_SLOP && Math.abs(dy) < DRAG_SLOP) return
      const down = touch
      touch = null
      // A move that can't be cancelled is one the browser already scrolls with.
      if (!event.cancelable) return
      const pull = !swipes(down.target, dialog, dx, dy)
      if (pull && !pulls(down.target, dialog, dx, dy)) return
      event.preventDefault()
      const started = swipeHandlers.current.begin(dialog, {
        id: down.id,
        swipe: true,
        handle: null,
        downY: down.y,
        time: down.time,
        pull,
      })
      swipeHandlers.current.follow(started, moved.clientY, event.timeStamp)
    }
    const onTouchEnd = (event: TouchEvent) => {
      const current = drag.current
      if (!current?.swipe || !find(event.changedTouches, current.id)) return
      swipeHandlers.current.finish(current, event.type === 'touchend', event.timeStamp)
    }
    // A key's click (Enter on a button, a form's Go) isn't the one a swipe's release may bring.
    const onKeyDown = () => {
      dragged.current = false
    }
    // Passive: it never cancels, so the browser needn't wait for it to start scrolling.
    dialog.addEventListener('touchstart', onTouchStart, { passive: true })
    dialog.addEventListener('touchmove', onTouchMove, { passive: false })
    dialog.addEventListener('touchend', onTouchEnd)
    dialog.addEventListener('touchcancel', onTouchEnd)
    dialog.addEventListener('keydown', onKeyDown, true)
    return () => {
      // A drag under way when the window turns wide enough for desktop springs back, and the
      // modal's title stays selectable: its button's release then finds no drag to end.
      if (drag.current) {
        if (drag.current.under) stepBack(drag.current.under)
        shownAgain(dialog)
        drag.current.handle?.classList.remove('is-dragging')
        drag.current = null
        dialog.style.transition = ''
        dialog.style.transform = ''
        dialog.style.opacity = ''
      }
      dialog.removeEventListener('keydown', onKeyDown, true)
      dialog.removeEventListener('touchstart', onTouchStart)
      dialog.removeEventListener('touchmove', onTouchMove)
      dialog.removeEventListener('touchend', onTouchEnd)
      dialog.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [enabled, open, ref, space])

  return {
    handle: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onLostPointerCapture: onPointerEnd,
      // An image in the title row (a poster) would start the browser's own drag and cancel this one.
      onDragStart: (event) => {
        if (enabled) event.preventDefault()
      },
    },
    onPointerDownCapture: () => {
      dragged.current = false
    },
    endsDrag: () => {
      const was = dragged.current
      dragged.current = false
      return was
    },
    slidOut: () => exit.current !== null,
    sentOff,
  }
}

interface SwipeHandlers {
  begin: (dialog: HTMLDialogElement, start: Pick<Drag, 'id' | 'swipe' | 'handle' | 'downY' | 'time'> & { pull?: boolean }) => Drag
  follow: (current: Drag, y: number, time: number) => void
  finish: (current: Drag, letGo: boolean, time: number) => void
}

/**
 * Whether a finger that set off by (dx, dy) from `target` drags the sheet rather than scrolls it: down
 * more than sideways, with the sheet and every scroller it's in scrolled to their start, and not from
 * a field, which keeps its caret and selection.
 */
export function swipes(target: Element, dialog: HTMLElement, dx: number, dy: number): boolean {
  // Down, and further down than sideways.
  if (dy <= Math.abs(dx)) return false
  if (target.closest(FIELDS)) return false
  for (let node: Element | null = target; node && node !== dialog; node = node.parentElement) {
    if (node.scrollTop > 0) return false
  }
  return dialog.scrollTop <= 0
}

/**
 * Whether a finger that set off by (dx, dy) pulls the sheet up past where it can go: up more than
 * sideways, not from a field, with the sheet and every scroller it's in scrolled to their end, so
 * nothing would move otherwise, and the keyboard closed.
 */
export function pulls(target: Element, dialog: HTMLElement, dx: number, dy: number): boolean {
  if (-dy <= Math.abs(dx)) return false
  // Nothing of it goes on below the screen while the keyboard is open, so a pull would show the gap.
  if (keyboardOpen(dialog)) return false
  if (target.closest(FIELDS)) return false
  for (let node: Element | null = target; node && node !== dialog; node = node.parentElement) {
    if (node.scrollTop + node.clientHeight < node.scrollHeight - 1) return false
  }
  return dialog.scrollTop + dialog.clientHeight >= dialog.scrollHeight - 1
}

/** Whether the on-screen keyboard is open (`--keyboard-open` from `trackKeyboardInset`). */
function keyboardOpen(element: Element): boolean {
  return element.ownerDocument.documentElement.style.getPropertyValue('--keyboard-open') !== ''
}

/**
 * The sheet's own height in view: without the room above it, nor its part below the screen's bottom
 * (`--sheet-below` in Sheet.css).
 */
function sheetHeight(dialog: HTMLElement, space: HTMLElement | null, moved: number): number {
  const room = space ? Math.max(0, space.offsetHeight - dialog.scrollTop) : 0
  // Its box moves with the drag's own transform, `moved` down from where it rests.
  const below = Math.max(0, dialog.getBoundingClientRect().bottom - moved - window.innerHeight)
  return dialog.offsetHeight - room - below
}

/**
 * The slide off the screen, from where a drag left it or, closed another way, from where it is
 * (stepped back behind another, or partway through opening), or null where there are no Web
 * Animations or the browser refuses it.
 */
export function slide(dialog: HTMLDialogElement, from = dialog.style.transform): Animation | null {
  if (typeof dialog.animate !== 'function') return null
  const style = getComputedStyle(dialog)
  try {
    return dialog.animate([{ transform: from }, { transform: 'translateY(100%)' }], {
      // As long as the spring back: the sheet's own transition, which the browser reports in seconds
      // whatever unit the token uses, and which reduced motion cuts out: then it closes at once.
      duration: transformDuration(style),
      easing: style.getPropertyValue('--ease-in').trim() || 'ease-in',
      fill: 'forwards',
    })
  } catch {
    // An easing or a duration the browser can't take: close without the slide rather than hang
    // halfway down.
    return null
  }
}

/**
 * Ms of the stylesheet's transition on transform: the duration in the same place in the list as
 * `transform` (or `all`) in the properties, else the first.
 */
function transformDuration(style: CSSStyleDeclaration): number {
  const properties = style.transitionProperty.split(',').map((property) => property.trim())
  const durations = style.transitionDuration.split(',')
  // The last entry wins, as in the browser.
  const index = Math.max(0, properties.findLastIndex((property) => property === 'transform' || property === 'all'))
  return parseFloat(durations[index % durations.length]) * 1000
}

/** Px/ms down over the samples kept: from the oldest to the newest. */
function speedOf(samples: Drag['samples']): number {
  const first = samples[0]
  const last = samples[samples.length - 1]
  const elapsed = last.time - first.time
  return elapsed > 0 ? (last.y - first.y) / elapsed : 0
}

function isCssAnimation(animation: Animation): boolean {
  return typeof CSSAnimation !== 'undefined' && animation instanceof CSSAnimation
}

/** How far down a computed transform has the sheet, e.g. partway through springing back. */
function offsetOf(transform: string): number {
  if (!transform || transform === 'none' || typeof DOMMatrixReadOnly === 'undefined') return 0
  return Math.max(0, new DOMMatrixReadOnly(transform).m42)
}
