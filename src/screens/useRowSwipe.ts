import { useEffect, useState } from 'react'

const ROW = '.dl-swipe'

function sendBack(row: HTMLElement) {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  row.scrollTo({ left: 0, behavior: reduced ? 'auto' : 'smooth' })
}

/**
 * Which rows of the list are swiped aside, by `data-hash`. The browser scrolls and snaps a row
 * (`.dl-swipe`); this follows its scroll through one listener for the whole list, and closes the
 * rows when another is swiped, the page scrolls or anything is tapped. A tap on the list outside a
 * row's shortcuts only closes.
 */
export function useRowSwipe(enabled: boolean): ReadonlySet<string> {
  const [hashes, setHashes] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!enabled) return
    // Each row aside, by how far.
    const aside = new Map<HTMLElement, number>()
    // Those sent back since they were last touched. The rest of a swipe may still carry one aside,
    // from its place at rest too, or leave it a little short of it, so it's sent again.
    const closed = new WeakSet<HTMLElement>()
    let open: HTMLElement | null = null
    const show = () => setHashes(new Set([...aside.keys()].map((row) => row.dataset.hash!)))
    const close = () => {
      open = null
      for (const row of aside.keys()) {
        closed.add(row)
        sendBack(row)
      }
    }
    const onScroll = ({ target }: Event) => {
      if (target === document) return close()
      if (!(target instanceof HTMLElement) || !target.matches(ROW)) return
      const left = target.scrollLeft
      const before = aside.get(target)
      if (left <= 0) {
        aside.delete(target)
        if (before !== undefined) show()
        return
      }
      if (closed.has(target)) {
        if (left >= (before ?? 0)) sendBack(target)
      } else if (target !== open) {
        aside.delete(target)
        close()
        open = target
      }
      aside.set(target, left)
      if (before === undefined) show()
    }
    const onTouch = ({ target }: Event) => {
      const row = (target as Element).closest<HTMLElement>(ROW)
      if (row) closed.delete(row)
    }
    const onClick = (event: MouseEvent) => {
      for (const row of aside.keys()) if (!row.isConnected) aside.delete(row)
      if (aside.size === 0) return
      close()
      const target = event.target as Element
      if (target.closest(ROW) && !target.closest('.dl-swipe-actions')) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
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
      setHashes(new Set())
    }
  }, [enabled])
  return hashes
}
