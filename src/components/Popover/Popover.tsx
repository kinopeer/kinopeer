import { useEffect, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from 'react'
import { cx } from '../../lib/cx'
import './Popover.css'

/** A place in the window, in pixels from its top left corner. */
export interface Point {
  x: number
  y: number
}

export interface PopoverProps extends HTMLAttributes<HTMLDivElement> {
  /** The button that opened the popover: it sits under it (above, if there's no room) and focus returns to it. */
  anchor: HTMLElement
  onClose: () => void
  /** Which edge of the anchor it lines up with. */
  align?: 'start' | 'end'
  /** Space between the anchor and the popover, in pixels. */
  offset?: number
  /**
   * For an anchor that stays in view, e.g. in a sticky bar: the popover follows it on a scroll or
   * a resize instead of closing.
   */
  follow?: boolean
  /**
   * Where to open instead of next to the anchor, e.g. where a right click was: a corner of the popover sits
   * there. The anchor then only takes the focus back: a click on it is a click outside.
   */
  at?: Point
  children: ReactNode
}

const MARGIN = 8

/** Whether it goes back from a point rather than on from it: only where it fits that way alone. */
const goesBack = (point: number, size: number, end: number) => point + size > end - MARGIN && point - size >= MARGIN

/** Its start on that side of the point, moved by what doesn't fit in the window. */
const fit = (point: number, size: number, end: number, back: boolean) =>
  Math.max(MARGIN, back ? point - size : Math.min(point, end - MARGIN - size))

/**
 * A desktop popover (the design system's `ks-pop`) next to its anchor. Escape closes it and returns
 * focus to the anchor; a click outside, focus moving elsewhere, a scroll or a resize close it without
 * moving the focus. Clicks on the anchor are left to it, so it can toggle the popover. Rendered in
 * place rather than in a portal, so it works inside a modal dialog and keeps the tab order.
 */
export function Popover({ anchor, onClose, align = 'end', offset = 6, follow = false, at, className, children, ...rest }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  const place = useRef(() => {})
  // The side of the point it opened on, which it keeps as it grows or shrinks.
  const side = useRef<{ at: Point; left: boolean; up: boolean }>(undefined)
  // A followed anchor can move as what's around it changes, e.g. its own label growing; at a point, the
  // popover itself can grow past the window's edge.
  useLayoutEffect(() => {
    place.current = () => {
      const popover = ref.current
      if (!popover) return
      const { offsetWidth: width, offsetHeight: height } = popover
      if (at) {
        if (side.current?.at !== at)
          side.current = { at, left: goesBack(at.x, width, window.innerWidth), up: goesBack(at.y, height, window.innerHeight) }
        popover.style.top = `${fit(at.y, height, window.innerHeight, side.current.up)}px`
        popover.style.left = `${fit(at.x, width, window.innerWidth, side.current.left)}px`
        return
      }
      const box = anchor.getBoundingClientRect()
      const below = box.bottom + offset
      const above = box.top - offset - height
      const top = below + height > window.innerHeight - MARGIN && above >= MARGIN ? above : below
      const left = Math.max(MARGIN, Math.min(align === 'end' ? box.right - width : box.left, window.innerWidth - width - MARGIN))
      popover.style.top = `${top}px`
      popover.style.left = `${left}px`
    }
    if (follow || at) place.current()
  })

  useLayoutEffect(() => {
    place.current()

    const close = () => onCloseRef.current()
    const within = (target: EventTarget | null) => target instanceof Node && !!ref.current?.contains(target)
    const inside = (target: EventTarget | null) => within(target) || (!at && target instanceof Node && anchor.contains(target))
    const onPointerDown = (event: PointerEvent) => {
      if (!inside(event.target)) close()
    }
    const onFocusIn = (event: FocusEvent) => {
      if (!inside(event.target)) close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // Escape would also close a dialog the popover sits in.
      event.preventDefault()
      event.stopPropagation()
      close()
      // At a point the anchor can be out of view, and the page shouldn't jump to it.
      anchor.focus({ preventScroll: !!at })
    }
    const onScroll = (event: Event) => {
      if (follow) place.current()
      else if (!within(event.target)) close()
    }
    const onResize = () => (follow ? place.current() : close())
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('focusin', onFocusIn)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('focusin', onFocusIn)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [anchor, align, offset, follow, at])

  // Focusable, so a click on something in it that can't take the focus (a disabled item, text)
  // focuses the popover, not an ancestor such as a modal dialog, which would close it.
  return (
    <div tabIndex={-1} {...rest} ref={ref} className={cx('ks-pop', at && 'is-at', className)}>
      {children}
    </div>
  )
}
