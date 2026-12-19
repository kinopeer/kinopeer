/**
 * A sheet whose content changes while it's open (a list that loaded, an error, an accordion) glides
 * to its new height instead of jumping: up from the bottom on a phone, from its middle on desktop.
 *
 * CSS can't: the height is `auto` before and after, so no transition starts. So the content is laid
 * out at once, and a margin under the sheet's body, animated from the difference to none, has the box
 * around it catch up: negative as it grows, when the body goes on under the footer and out of sight,
 * positive as it shrinks. The content keeps its width throughout, so it's laid out once, and the
 * footer stays at the bottom.
 */
import { transitionDuration } from './transitionDuration'

/** What the sheet's height comes from, read once it's laid out. */
interface Size {
  /** Its content's whole height, which neither the box around it nor the margin changes. */
  content: number
  /** The dialog's height: all its content, or as much as fits, with a phone's room above it, the same in two sizes compared. */
  shown: number
  /** What else its height depends on: one that changed (the keyboard, the window) moves it its own way. */
  room: string
}

/**
 * Has the open sheet glide to each new height of its content, until the returned function is called.
 * A glide on its way by then runs on.
 */
export function glideToContent(dialog: HTMLElement): () => void {
  const body = dialog.querySelector<HTMLElement>(':scope > .ks-sheet-inner > .ks-sheet-body')
  if (!body?.parentElement || typeof ResizeObserver !== 'function' || typeof body.animate !== 'function') return () => {}
  const inner = body.parentElement
  const space = dialog.querySelector<HTMLElement>(':scope > .ks-sheet-space')
  let last: Size | null = null
  let glide: Animation | null = null
  /** What keeps the scrollbars as they are at rest along the glide. */
  let held: Animation[] = []

  const measure = (): Size => {
    const page = dialog.ownerDocument.documentElement.style
    let content = body.scrollHeight
    for (const part of inner.children) if (part !== body) content += (part as HTMLElement).offsetHeight
    return {
      content,
      shown: dialog.offsetHeight,
      room: [space?.offsetHeight, dialog.offsetWidth, page.getPropertyValue('--visible-height'), page.getPropertyValue('--keyboard-inset')].join(),
    }
  }

  const watched = [dialog, space, inner].filter((part) => part !== null)
  const observer = new ResizeObserver(() => {
    let now = measure()
    // Each frame of a glide resizes the box too: where it has got to, for a change that cuts it short.
    const gliding = glide?.playState === 'running'
    if (gliding && now.content === last?.content && now.room === last.room) {
      last.shown = now.shown
      return
    }
    if (gliding) {
      rest()
      for (const animation of [glide, ...held]) animation?.cancel()
      now = measure()
    }
    const before = last
    last = now
    if (!before || before.content === now.content || before.room !== now.room || before.shown === now.shown) return
    const style = getComputedStyle(dialog)
    // As the sheet follows the keyboard: its own transition on height, which reduced motion cuts out.
    const duration = transitionDuration(style, 'height')
    if (!duration) return
    rest()
    // What doesn't fit is out of sight at both ends: the dialog scrolls it on a phone, the body on desktop.
    // Not the dialog's scrollHeight, which counts what's placed out of the body's flow (a .sr-only text).
    const hidden = (space?.offsetHeight ?? 0) + inner.offsetHeight - dialog.clientHeight + body.scrollHeight - body.clientHeight
    const widths = [dialog, body].map((scroller) => ({ scroller, width: scroller.clientWidth }))
    glide = body.animate(
      { marginBottom: [`${before.shown - now.shown - hidden}px`, `${-hidden}px`] },
      { duration, easing: style.getPropertyValue('--ease') || 'ease-out' },
    )
    held = []
    // Where scrollbars take up room, the margin takes one away (desktop's body no longer scrolls) or
    // brings one (a phone's dialog does), and the content beside it would wrap anew: it stays as at rest.
    // Elsewhere, as on a phone, no width changes and nothing is held.
    for (const { scroller, width } of widths) {
      if (scroller.clientWidth === width) continue
      const overflowY = scroller.clientWidth > width ? 'scroll' : 'hidden'
      held.push(scroller.animate({ overflowY: [overflowY, overflowY] }, { duration }))
    }
    // This frame is drawn from where the sheet was.
    last.shown = before.shown
  })
  const watch = () => {
    for (const part of watched) observer.observe(part)
  }
  // Resizing the dialog from a callback about its resize raises the window's "ResizeObserver loop"
  // error, which the error reports would send: it looks away until the next frame. Another observer
  // of the sheet in it, deeper (sheetBehind.ts), hears of it in the same frame.
  let frame = 0
  const rest = () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(watch)
  }
  watch()
  return () => {
    cancelAnimationFrame(frame)
    observer.disconnect()
  }
}
