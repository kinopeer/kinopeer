/**
 * Marks <html data-press="canceled"> as the browser takes a press for a scroll of its own
 * (`pointercancel`), and removes it on the next press; base.css shows no pressed state under it.
 * Safari on iOS keeps `:active` until the finger lifts, so a row would stay lit for the whole scroll:
 * it ends it sooner only for a page with a touch listener that may stop the scroll, which then waits
 * for the page's scripts each time. Returns a function that stops it.
 */
export function trackCanceledPress(root: HTMLElement = document.documentElement): () => void {
  const doc = root.ownerDocument
  const onDown = (event: PointerEvent) => {
    // A second finger put down in a scroll is no new press.
    if (event.isPrimary) delete root.dataset.press
  }
  const onCancel = () => {
    root.dataset.press = 'canceled'
  }
  doc.addEventListener('pointerdown', onDown, true)
  doc.addEventListener('pointercancel', onCancel, true)
  return () => {
    doc.removeEventListener('pointerdown', onDown, true)
    doc.removeEventListener('pointercancel', onCancel, true)
    delete root.dataset.press
  }
}
