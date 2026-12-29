import { useCallback, useLayoutEffect, useRef, useState, type RefCallback } from 'react'

const ROW = '.dl-swipe'

function sendBack(row: HTMLElement) {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  row.scrollTo({ left: 0, behavior: reduced ? 'auto' : 'smooth' })
}

/**
 * Which rows of the list are swiped aside, by `data-hash`. The browser scrolls and snaps a row
 * (`.dl-swipe`); this follows its scroll through one listener for the whole list, and closes the
 * open one as anything else is touched, or on a tap on it. A tap on the list outside a row's
 * shortcuts then only closes it. The page's scroll closes nothing: the browser scrolls it too, to
 * keep the view in place as the list changes above it, and the event doesn't say who did. `list` is
 * the ref of the list with such rows, so nothing listens where there's none (the grid, desktop).
 */
export function useRowSwipe(): { swiped: ReadonlySet<string>; list: RefCallback<HTMLElement> } {
  const [hashes, setHashes] = useState<ReadonlySet<string>>(new Set())
  const keepOpen = useRef<() => void>(undefined)
  const list = useCallback(() => {
    // Each row aside, by how far.
    const aside = new Map<HTMLElement, number>()
    // Those sent back since they were last touched. The rest of a swipe may still carry one aside,
    // from its place at rest too, or leave it a little short of it, so it's sent again. A row aside
    // is either one of these or the open one.
    const closed = new WeakSet<HTMLElement>()
    let open: HTMLElement | null = null
    // Whether the last touch closed a row, and so its click, the next one, does nothing else on the list.
    let closing = false
    const show = () => setHashes(new Set([...aside.keys()].map((row) => row.dataset.hash!)))
    const drop = (row: HTMLElement) => {
      if (row === open) open = null
      if (aside.delete(row)) show()
    }
    const close = (touched?: Element | null) => {
      if (!open) return
      open = null
      for (const row of aside.keys()) {
        if (row === touched) continue
        closed.add(row)
        sendBack(row)
      }
    }
    const onScroll = ({ target }: Event) => {
      if (!(target instanceof HTMLElement) || !target.matches(ROW)) return
      const left = target.scrollLeft
      const before = aside.get(target)
      if (left <= 0) return drop(target)
      if (closed.has(target)) {
        if (left >= (before ?? 0)) sendBack(target)
      } else if (target !== open) {
        close()
        open = target
      }
      aside.set(target, left)
      if (before === undefined) show()
    }
    const onTouch = ({ target }: Event) => {
      const row = (target as Element).closest<HTMLElement>(ROW)
      closing = !!open && row !== open
      if (closing) close(row)
      if (!row) return
      closed.delete(row)
      // One on its way back still has its card under a finger that meant its shortcuts.
      if (aside.has(row)) open = row
    }
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element
      const row = target.closest(ROW)
      if (!open && !closing) return
      closing = false
      close()
      if (row && !target.closest('.dl-swipe-actions')) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    keepOpen.current = () => {
      for (const [row, left] of aside) {
        if (row === open && row.scrollLeft <= 0) row.scrollLeft = left
        if (!row.isConnected || row.scrollLeft <= 0) drop(row)
      }
    }
    document.addEventListener('scroll', onScroll, true)
    document.addEventListener('scrollend', onScroll, true)
    document.addEventListener('pointerdown', onTouch, true)
    document.addEventListener('wheel', onTouch, { capture: true, passive: true })
    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('scrollend', onScroll, true)
      document.removeEventListener('pointerdown', onTouch, true)
      document.removeEventListener('wheel', onTouch, true)
      document.removeEventListener('click', onClick, true)
    }
  }, [])
  // As rows change places React puts some into the list anew, not only those that moved, and the
  // browser starts the scroll of each over, with no scroll event: the open one goes back to where it was.
  useLayoutEffect(() => keepOpen.current?.())
  return { swiped: hashes, list }
}
