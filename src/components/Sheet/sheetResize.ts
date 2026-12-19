/**
 * A sheet whose content changes while it's open (a list that loaded, an error, an accordion) glides
 * to its new height instead of jumping: up from the bottom on a phone, from its middle on desktop.
 *
 * CSS can't: the height is `auto` before and after, so no transition starts. So the content is laid
 * out at once, and a margin under the sheet's body, animated from the difference to none, has the box
 * around it catch up: negative as it grows, when the body goes on under the footer and out of sight,
 * positive as it shrinks. The body itself keeps its size, so nothing in it is laid out again, and the
 * footer stays at the bottom throughout.
 */
import { transitionDuration } from './transitionDuration'

/** What the sheet's height comes from, read once it's laid out. */
interface Size {
  /** Its content's whole height, which neither the box around it nor the margin changes. */
  content: number
  /** The height it shows at where it rests: all its content, or as much as fits. */
  shown: number
  /** What else its height depends on: one that changed (the keyboard, the window) moves it its own way. */
  room: string
}

/**
 * Has the open sheet glide to each new height of its content, until the returned function is called.
 * A glide on its way by then runs on.
 */
export function glideToContent(dialog: HTMLElement): () => void {
  const inner = dialog.querySelector<HTMLElement>(':scope > .ks-sheet-inner')
  const body = inner?.querySelector<HTMLElement>(':scope > .ks-sheet-body')
  if (!inner || !body || typeof ResizeObserver !== 'function' || typeof body.animate !== 'function') return () => {}
  const space = dialog.querySelector<HTMLElement>(':scope > .ks-sheet-space')
  let last: Size | null = null
  let glide: Animation | null = null

  const measure = (): Size => {
    const room = space?.offsetHeight ?? 0
    const page = dialog.ownerDocument.documentElement.style
    let content = body.scrollHeight
    for (const part of inner.children) if (part !== body) content += (part as HTMLElement).offsetHeight
    return {
      content,
      shown: dialog.offsetHeight - room,
      room: [room, dialog.offsetWidth, page.getPropertyValue('--visible-height'), page.getPropertyValue('--keyboard-inset')].join(),
    }
  }

  const watched = [dialog, space, inner].filter((part) => part !== null)
  const observer = new ResizeObserver(() => {
    let now = measure()
    // Each frame of a glide resizes the box too: where it has got to, for a change that cuts it short.
    const gliding = glide?.playState === 'running'
    if (gliding && last && now.content === last.content && now.room === last.room) {
      last.shown = now.shown
      return
    }
    if (gliding) {
      rest()
      glide?.cancel()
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
    glide = body.animate(
      { marginBottom: [`${before.shown - now.shown - hidden}px`, `${-hidden}px`] },
      { duration, easing: style.getPropertyValue('--ease').trim() || 'ease-out' },
    )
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
