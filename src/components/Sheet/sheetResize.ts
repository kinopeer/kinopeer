/**
 * A sheet whose content changes while it's open (a list that loaded, an error, an accordion) glides
 * to its new height instead of jumping: up from the bottom on a phone, from its middle on desktop.
 *
 * CSS can't: the height is `auto` before and after, so no transition starts. So the content is laid
 * out at once, and the dialog's height is animated from the old one to the new. On the way the sheet
 * is one whose content doesn't fit yet, or leaves room, which the stylesheet lays out anyway: its
 * footer at the bottom and its content scrolling.
 */
import { isFollowed } from './sheetBehind'
import { transitionDuration } from './transitionDuration'

/** The id of a glide's animations, so a drag can end them. */
const GLIDE = 'ks-sheet-glide'

/** Shows a phone's sheet on its way at its new height at once, for a drag that moves and measures it. */
export function finishGlide(dialog: HTMLElement): void {
  for (const animation of dialog.getAnimations?.() ?? []) if (animation.id === GLIDE) animation.finish()
}

/**
 * Has the open sheet glide to each new height of its content, until the returned function is called.
 * A glide on its way by then runs on.
 *
 * It watches what's in the sheet and not the dialog, whose height the glide itself changes, as do the
 * keyboard, the window and the stylesheet's transitions, which move the sheet their own way.
 *
 * `glided` is called as a glide is through, not as the next one takes over: a glide holds the scroller's
 * overflow, so what was to be scrolled into view meanwhile wasn't. Not from the observer, where a
 * scrollbar that takes up room would come back with the scroll and raise the error below (#818).
 */
export function glideToContent(dialog: HTMLElement, glided?: () => void): () => void {
  const content = dialog.querySelector<HTMLElement>(':scope > .ks-sheet-inner > .ks-sheet-body > .ks-sheet-content')
  if (!content || typeof ResizeObserver !== 'function' || typeof dialog.animate !== 'function') return () => {}
  // Both named by the selector it was found by.
  const body = content.parentElement!
  const inner = body.parentElement!
  const space = dialog.querySelector<HTMLElement>(':scope > .ks-sheet-space')
  /** The sheet's height with all of its content, and what else the dialog's depends on. */
  let last: { height: number; room: string } | null = null
  let glide: Animation[] = []
  let overflowY = ''

  const observer = new ResizeObserver(() => {
    const before = last
    // The sheet's own padding too, which a footer takes over on a phone.
    let around = parseFloat(getComputedStyle(inner).paddingBottom)
    for (const part of inner.children) if (part !== body) around += (part as HTMLElement).offsetHeight
    last = { height: content.offsetHeight + around, room: `${dialog.offsetWidth} ${space?.offsetHeight}` }
    if (!before || (before.height === last.height && before.room === last.room)) return
    // Under another sheet, sheetBehind.ts watches the sheet's height, which a glide started or cut
    // short here changes again: the window's "ResizeObserver loop" error.
    if (isFollowed(dialog)) return
    // A change on its way starts the next glide from where this one is by this frame.
    const gliding = glide[0]?.playState === 'running'
    let from = dialog.offsetHeight
    for (const animation of glide) animation.cancel()
    glide = []
    const style = getComputedStyle(dialog)
    // As the sheet follows the keyboard: its own transition on height, which reduced motion cuts out.
    const duration = transitionDuration(style, 'height')
    if (!duration || before.room !== last.room) return
    // Scrolled to something in the new content already, such as a field it moved the focus to, which a
    // glide would take out of view.
    if (dialog.scrollTop > 0 || body.scrollTop > 0) return
    const to = dialog.offsetHeight
    if (!gliding) {
      // Laid out once at the old height, whatever else the sheet's depends on by now. A margin takes
      // away what a new footer has over all the old content, such as a spinner's line.
      const old = before.height - around
      content.style.height = `${Math.max(0, old)}px`
      inner.style.marginBottom = `${Math.min(0, old)}px`
      from = dialog.offsetHeight
      content.style.height = inner.style.marginBottom = ''
    }
    // One on its way that the change left at its new height already glides on in place: let go here, the
    // scrollbar it holds could go in this report and wrap the content anew, for the same error (#818).
    if (from === to && !gliding) return
    // A scrollbar that takes up room (Windows) stays as it will be at rest: one that came or went on
    // the way would wrap the content anew. A change on its way leaves it as it is to the glide's end:
    // wrapped anew in this report, the content raises the same error.
    const scroller = style.overflowY === 'auto' ? dialog : body
    if (!gliding) overflowY = scroller.scrollHeight > scroller.clientHeight ? 'scroll' : 'hidden'
    last.height = content.offsetHeight + around
    glide = [
      dialog.animate({ height: [`${from}px`, `${to}px`] }, { id: GLIDE, duration, easing: style.getPropertyValue('--ease').trim() || 'ease-out' }),
      scroller.animate({ overflowY: [overflowY, overflowY] }, { id: GLIDE, duration }),
    ]
    glide[1].onfinish = () => glided?.()
  })
  // The title row and the footer too, which may come or go alone, as an error's banner does.
  const watch = () => {
    for (const part of inner.children) observer.observe(part === body ? content : part)
  }
  const parts = new MutationObserver(watch)
  parts.observe(inner, { childList: true })
  watch()
  if (space) observer.observe(space)
  return () => {
    parts.disconnect()
    observer.disconnect()
  }
}
