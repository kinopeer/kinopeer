/** What base.css lights up under a finger. */
const PRESSED = 'a, button, select, label'

/**
 * Marks the link or button under a finger with `data-canceled` as the browser takes the press for a
 * scroll of its own (`pointercancel`), and removes the mark on the next press; base.css shows no
 * pressed state under it. Chrome ends `:active` there itself. Safari on iOS keeps it until the finger
 * lifts, so a row would stay lit for the whole scroll: it ends it sooner only for a page with a touch
 * listener that may stop the scroll, which then waits for the page's scripts each time. Returns a
 * function that stops it.
 */
export function trackCanceledPress(doc: Document = document): () => void {
  let canceled: HTMLElement | null = null
  const onDown = () => {
    delete canceled?.dataset.canceled
    canceled = null
  }
  const onCancel = (event: Event) => {
    canceled = (event.target as Element).closest<HTMLElement>(PRESSED)
    if (canceled) canceled.dataset.canceled = ''
  }
  doc.addEventListener('pointerdown', onDown, true)
  doc.addEventListener('pointercancel', onCancel, true)
  return () => {
    doc.removeEventListener('pointerdown', onDown, true)
    doc.removeEventListener('pointercancel', onCancel, true)
    onDown()
  }
}
