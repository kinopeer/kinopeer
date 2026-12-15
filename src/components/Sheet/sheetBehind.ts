/**
 * The sheet under the one in front follows it: as a finger drags the front one down it comes
 * forward by as much (`--behind`, 1 all the way back, 0 in front, which `Sheet.css` turns into its
 * transform), and as the front one slides out it comes forward along the same timing (#759).
 *
 * Each function takes the modal's dialog and moves the sheet inside it (`.ks-sheet-inner`), not the
 * dialog: on a phone the dialog is the sheet's scroller, and WebKit places a sticky element in a
 * scaled scroller against the scaled box, and again only at a later layout, so the footer of a sheet
 * that stepped back jumped as it came forward (#773). A modal without one (a `Dialog`) is moved itself.
 */

/** The id of the animation that brings it forward, so it's dropped once it's in front for good. */
const FORWARD = 'ks-sheet-forward'

/** What steps back in the modal: the sheet in its dialog, or the modal itself. */
function steppingIn(modal: HTMLElement): HTMLElement {
  return modal.querySelector<HTMLElement>(':scope > .ks-sheet-inner') ?? modal
}

/** As far back as the drag leaves it: 1 where the front sheet rests, 0 once it's dragged off. */
export function followDrag(under: HTMLElement, back: number): void {
  const sheet = steppingIn(under)
  sheet.style.transition = 'none'
  sheet.style.setProperty('--behind', String(Math.min(1, Math.max(0, back))))
}

/**
 * Behind another, or the drag let go and the front sheet springs back: it steps back, by the
 * stylesheet's transition, about the dialog's top in view, as it did when the dialog itself stepped
 * back. That point, in the sheet's own coordinates, stays as it comes forward, so the sheet doesn't
 * jump on the way; a sheet behind doesn't scroll, so it stays right.
 */
export function stepBack(under: HTMLElement): void {
  const sheet = steppingIn(under)
  for (const animation of sheet.getAnimations?.() ?? []) if (animation.id === FORWARD) animation.cancel()
  if (sheet !== under) sheet.style.setProperty('--behind-top', `${under.scrollTop - sheet.offsetTop}px`)
  sheet.style.transition = ''
  sheet.style.removeProperty('--behind')
}

/** Comes forward from where it is, as long and on the same curve as the front sheet's slide out. */
export function comeForward(under: HTMLElement, slide: Animation): void {
  const sheet = steppingIn(under)
  if (typeof sheet.animate !== 'function') return
  const timing = slide.effect?.getTiming()
  try {
    const animation = sheet.animate([{ transform: getComputedStyle(sheet).transform }, { transform: 'none' }], {
      duration: timing?.duration,
      easing: timing?.easing,
      fill: 'forwards',
    })
    animation.id = FORWARD
    // Through: the stylesheet decides where it shows again, in front or stepped back.
    animation.finished.then(() => animation.cancel(), () => {})
  } catch {
    // A browser that refuses it: it comes forward by the stylesheet's transition once the front one is gone.
  }
}

/**
 * In front for good: what the drag left on it goes, with no transition, since it's where it shows
 * already. A slide forward on its way runs on, and goes once it's through.
 */
export function settle(modal: HTMLElement): void {
  const sheet = steppingIn(modal)
  sheet.style.removeProperty('--behind')
  sheet.style.transition = ''
}

/** The share of the sheet still in view as a finger drags it down, which its backdrop fades by. */
export function followShown(dialog: HTMLElement, shown: number): void {
  dialog.style.setProperty('--sheet-shown', String(Math.min(1, Math.max(0, shown))))
}

/** The drag let go: its backdrop is whole again. */
export function shownAgain(dialog: HTMLElement): void {
  dialog.style.removeProperty('--sheet-shown')
}

/**
 * The backdrop fading from where it is as the sheet slides out, so what's under it clears with it.
 * Held at the end until the caller cancels it, once the dialog is closed.
 */
export function fadeBackdrop(dialog: HTMLElement, slide: Animation): Animation | null {
  if (typeof dialog.animate !== 'function') return null
  const timing = slide.effect?.getTiming()
  try {
    const from = getComputedStyle(dialog, '::backdrop').opacity || '1'
    return dialog.animate({ opacity: [from, '0'] }, {
      duration: timing?.duration,
      easing: timing?.easing,
      fill: 'forwards',
      pseudoElement: '::backdrop',
    })
  } catch {
    // A browser without animations of a pseudo-element: the backdrop goes as the dialog closes.
    return null
  }
}
