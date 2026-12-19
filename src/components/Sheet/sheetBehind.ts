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

/** The slide forward each sheet's rounded top is held along, until it's through or stepped back. */
const holds = new WeakMap<HTMLElement, Animation>()

/** Whether the sheet's height is watched: behind another, and on its way forward. */
export function isFollowed(modal: HTMLElement): boolean {
  return following.has(modal)
}

/**
 * The sheet scales about the dialog's top in view, in its own coordinates, as the dialog did when it
 * took the scale, and rounds its top there (`--behind-clip` in Sheet.css). That point moves when the
 * dialog's scroll does, or the room above the sheet or the sheet itself changes height (the keyboard
 * closing, the window resized, its list shorter), which a sheet behind still meets though it isn't
 * scrolled: it follows them for as long as the sheet is scaled, behind and on its way forward, so
 * what's in view stays in place, its title row and rounded top included.
 */
function follow(modal: HTMLElement, sheet: HTMLElement): void {
  const place = () => sheet.style.setProperty('--behind-top', `${modal.scrollTop - sheet.offsetTop}px`)
  place()
  if (following.has(modal)) return
  modal.addEventListener('scroll', place)
  const room = modal.querySelector(':scope > .ks-sheet-space')
  let observer: ResizeObserver | null = null
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(place)
    // Its own height too: a scroll the browser takes back reports itself only after that frame.
    for (const resized of [room, sheet]) if (resized) observer.observe(resized)
  }
  following.set(modal, () => {
    modal.removeEventListener('scroll', place)
    observer?.disconnect()
    following.delete(modal)
  })
}

/** Its own size again: where it scaled about stays, as nothing scales about it. */
function unfollow(modal: HTMLElement): void {
  following.get(modal)?.()
}

/**
 * On its way forward, the sheet keeps its rounded top in view from the followed point, as the class
 * that gave it is gone (`--behind-clip` in Sheet.css), and is followed until it's through. A slide
 * cut short as another opens over it leaves both to the step back, which takes the clip away; one cut
 * short otherwise ends as one through.
 */
function holdAlong(modal: HTMLElement, sheet: HTMLElement, animation: Animation | undefined): void {
  if (!animation) return
  holds.set(sheet, animation)
  sheet.style.clipPath = 'var(--behind-clip)'
  const through = () => {
    // Its own hold still, not one the step back took or a later slide's.
    if (holds.get(sheet) !== animation) return
    sheet.style.removeProperty('clip-path')
    unfollow(modal)
  }
  animation.finished.then(through, through)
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
  if (sheet) {
    holds.delete(sheet)
    sheet.style.removeProperty('clip-path')
    follow(under, sheet)
  }
  under.style.removeProperty('--behind')
}

/**
 * Brings one element to `none` from where it is, with the slide's timing; dropped once through.
 */
function forward(element: HTMLElement, slide: Animation): Animation | undefined {
  if (typeof element.animate !== 'function') return undefined
  const timing = slide.effect?.getTiming()
  try {
    const animation = element.animate([{ transform: getComputedStyle(element).transform }, { transform: 'none' }], {
      duration: timing?.duration,
      easing: timing?.easing,
      fill: 'forwards',
    })
    animation.id = FORWARD
    // Through: the stylesheet decides where it shows again, in front or stepped back.
    animation.finished.then(() => animation.cancel(), () => {})
    return animation
  } catch {
    // A browser that refuses it: it comes forward by the stylesheet's transition once the front one is gone.
  }
}

/** Comes forward from where it is, as long and on the same curve as the front sheet's slide out. */
export function comeForward(under: HTMLElement, slide: Animation): void {
  forward(under, slide)
  const sheet = sheetIn(under)
  if (sheet) holdAlong(under, sheet, forward(sheet, slide))
}

/**
 * Sliding off itself while stepped back (a done action closes the whole stack): the dialog's slide
 * takes it from its translate, and the sheet in it comes back to its size along that slide, as it
 * did when the dialog took the scale.
 */
export function growWith(dialog: HTMLElement, slide: Animation): void {
  const sheet = sheetIn(dialog)
  if (sheet) holdAlong(dialog, sheet, forward(sheet, slide))
}

/**
 * In front for good: what the drag left on it goes, with no transition, since it's where it shows
 * already. A slide forward on its way runs on, its sheet still followed, and goes once it's through.
 */
export function settle(modal: HTMLElement): void {
  // The slide forward starts before this runs (`comeForward` in the close's passive effect, which
  // React flushes before the render that leaves the stack, or in the swipe's `slideOut`).
  const sliding = sheetIn(modal)?.getAnimations?.().some((animation) => animation.id === FORWARD)
  if (!sliding) unfollow(modal)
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
