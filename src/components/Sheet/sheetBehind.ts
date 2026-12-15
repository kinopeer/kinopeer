/**
 * The sheet under the one in front follows it: as a finger drags the front one down it comes
 * forward by as much (`--behind`, 1 all the way back, 0 in front, which `Sheet.css` turns into its
 * transforms), and as the front one slides out it comes forward along the same timing (#759).
 *
 * Each function takes the modal's dialog. On a phone the dialog is the sheet's scroller: it steps
 * back by a translate, and the sheet in it (`.ks-sheet-inner`) by the scale, since WebKit places a
 * sticky element in a scaled scroller against the scaled box, and again only at a later layout, so
 * the footer of a sheet that stepped back jumped as it came forward (#773). The translate stays on the
 * dialog, which nothing clips, so the sheet's top isn't cut off by its scroller. A modal without a
 * sheet in it (a `Dialog`) is moved alone.
 */

/** The id of the animation that brings it forward, so it's dropped once it's in front for good. */
const FORWARD = 'ks-sheet-forward'

/** The sheet in the modal's dialog, which takes the scale, or null in a modal without one. */
function sheetIn(modal: HTMLElement): HTMLElement | null {
  return modal.querySelector<HTMLElement>(':scope > .ks-sheet-inner')
}

/** What moves as the modal steps back or comes forward: the dialog, and the sheet in it. */
function moving(modal: HTMLElement): HTMLElement[] {
  const sheet = sheetIn(modal)
  return sheet ? [modal, sheet] : [modal]
}

/** As far back as the drag leaves it: 1 where the front sheet rests, 0 once it's dragged off. */
export function followDrag(under: HTMLElement, back: number): void {
  for (const element of moving(under)) element.style.transition = 'none'
  under.style.setProperty('--behind', String(Math.min(1, Math.max(0, back))))
}

/** The modals whose sheet's origin follows their scroll and room, with what stops it. */
const following = new WeakMap<HTMLElement, () => void>()

/**
 * The sheet scales about the dialog's top in view, in its own coordinates, as the dialog did when it
 * took the scale, and rounds its top there (`--behind-clip` in Sheet.css). That point moves when the
 * dialog's scroll does or the room above the sheet changes height (the keyboard closing, the window
 * resized), which a sheet behind still meets though it isn't scrolled: it follows both while the
 * sheet is behind, so what's in view stays in place, its title row and rounded top included.
 */
function follow(modal: HTMLElement, sheet: HTMLElement): void {
  const place = () => sheet.style.setProperty('--behind-top', `${modal.scrollTop - sheet.offsetTop}px`)
  place()
  if (following.has(modal)) return
  modal.addEventListener('scroll', place)
  const room = modal.querySelector(':scope > .ks-sheet-space')
  let observer: ResizeObserver | null = null
  if (room && typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(place)
    observer.observe(room)
  }
  following.set(modal, () => {
    modal.removeEventListener('scroll', place)
    observer?.disconnect()
    following.delete(modal)
  })
}

/** In front again, or on its way there: where it scales about stays, so it doesn't jump on the way. */
function unfollow(modal: HTMLElement): void {
  following.get(modal)?.()
}

/**
 * Behind another, or the drag let go and the front sheet springs back: it steps back, by the
 * stylesheet's transitions, its sheet scaling about the dialog's top in view (`follow`).
 */
export function stepBack(under: HTMLElement): void {
  for (const element of moving(under)) {
    for (const animation of element.getAnimations?.() ?? []) if (animation.id === FORWARD) animation.cancel()
    element.style.transition = ''
  }
  const sheet = sheetIn(under)
  if (sheet) follow(under, sheet)
  under.style.removeProperty('--behind')
}

/**
 * Brings one element to `none` from where it is, with the slide's timing; dropped once through. The
 * sheet in a dialog keeps its rounded top in view meanwhile (`--behind-clip` in Sheet.css), which it
 * loses with the class.
 */
function forward(element: HTMLElement, slide: Animation): void {
  if (typeof element.animate !== 'function') return
  const timing = slide.effect?.getTiming()
  try {
    const style = getComputedStyle(element)
    const clip = style.getPropertyValue('--behind-clip').trim()
    const held = clip ? { clipPath: clip } : {}
    const animation = element.animate([{ transform: style.transform, ...held }, { transform: 'none', ...held }], {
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

/** Comes forward from where it is, as long and on the same curve as the front sheet's slide out. */
export function comeForward(under: HTMLElement, slide: Animation): void {
  unfollow(under)
  for (const element of moving(under)) forward(element, slide)
}

/**
 * Sliding off itself while stepped back (a done action closes the whole stack): the dialog's slide
 * takes it from its translate, and the sheet in it comes back to its size along that slide, as it
 * did when the dialog took the scale.
 */
export function growWith(dialog: HTMLElement, slide: Animation): void {
  unfollow(dialog)
  const sheet = sheetIn(dialog)
  if (sheet) forward(sheet, slide)
}

/**
 * In front for good: what the drag left on it goes, with no transition, since it's where it shows
 * already. A slide forward on its way runs on, and goes once it's through.
 */
export function settle(modal: HTMLElement): void {
  unfollow(modal)
  for (const element of moving(modal)) element.style.transition = ''
  modal.style.removeProperty('--behind')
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
