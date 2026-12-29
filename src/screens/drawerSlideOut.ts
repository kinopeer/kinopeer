/**
 * A drawer that closed, sliding out (#910): a picture of it, a copy of what it showed, while the
 * drawer itself is gone. React takes the drawer away with its route, so everything about closing
 * happens at once (the page behind can be used, focus is back on the row, nothing in it loads or
 * answers), and only the picture stays, inert, until its slide (TorrentScreen.css) is over.
 *
 * Called as the drawer's component goes, before React takes the dialog out of the page. The picture
 * is shown once it's out, before the next frame; a dialog that stays (React runs its effects twice in
 * development) shows none, nor does one `closeSlidingOut` closed.
 */
export function slideOut(dialog: HTMLDialogElement): void {
  const show = takePicture(dialog)
  queueMicrotask(() => {
    if (!dialog.isConnected) show?.()
  })
}

/**
 * Closes the drawer ahead of its component, its picture in its place at once: for a close the browser
 * makes itself, which leaves a closed dialog, nothing to take a picture of.
 */
export function closeSlidingOut(dialog: HTMLDialogElement): void {
  takePicture(dialog)?.()
  // jsdom has no close either.
  if (typeof dialog.close === 'function') dialog.close()
  else dialog.removeAttribute('open')
}

/** A picture of the open drawer as it is now, and what shows it. */
function takePicture(dialog: HTMLDialogElement): (() => void) | undefined {
  // jsdom has no popovers, nor do old browsers: there the drawer goes at once.
  if (!dialog.open || typeof dialog.showPopover !== 'function') return undefined
  const picture = document.createElement('div')
  picture.className = `${dialog.className} is-leaving`
  picture.inert = true
  // In the top layer as the drawer was, with a backdrop, but not modal.
  picture.popover = 'manual'
  picture.append(...dialog.cloneNode(true).childNodes)
  // What a copy doesn't carry over: the choice in each menu of a list, and the scroll, once it's shown.
  const chosen = [...dialog.querySelectorAll('select')].map((select) => select.selectedIndex)
  picture.querySelectorAll('select').forEach((select, index) => (select.selectedIndex = chosen[index]))
  // What was open over the drawer went with it: a confirmation, the toasts, a menu.
  for (const over of picture.querySelectorAll('dialog, [popover], .ks-pop')) over.remove()
  // Closed while it was still sliding in: it leaves from where it got.
  const { transform, opacity } = getComputedStyle(dialog)
  Object.assign(picture.style, { transform, opacity })
  picture.style.setProperty('--backdrop-was', getComputedStyle(dialog, '::backdrop').opacity)
  const scrolled = dialog.querySelector('.torrent')?.scrollTop ?? 0

  return () => {
    document.body.append(picture)
    picture.showPopover()
    const content = picture.querySelector('.torrent')
    if (content) content.scrollTop = scrolled
    void Promise.allSettled(picture.getAnimations().map((animation) => animation.finished)).then(() => picture.remove())
  }
}
