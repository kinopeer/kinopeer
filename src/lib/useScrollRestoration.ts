import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { useLocation, useNavigationType, type Location } from 'react-router'
import { isTabReturn, saveTabPlace, tabPlace } from './tabPlaces'

/**
 * The window's scroll position per history entry and page (`placeOf`), and under `rowPlace` those of
 * the rows that scroll sideways, in sessionStorage so they outlive a reload.
 */
const STORAGE_PREFIX = 'kinopeer.scroll:'

/**
 * The name a page's place in a history entry is kept under: the entry's key and the page's path. React
 * Router gives every entry it didn't make the same key (`FIRST_ENTRY`), so the key alone would mix up two
 * screens opened by address (#921).
 */
const placeOf = (key: string, pathname: string) => `${key}:${pathname}`

/** The name a row's position is kept under: its page (`placeOf`, or the path for the tab's link) and the row's own id. */
const rowPlace = (page: string, row: string) => `${page}:${row}`

function savedPosition(key: string): number | undefined {
  try {
    const value = sessionStorage.getItem(STORAGE_PREFIX + key)
    return value === null ? undefined : Number(value)
  } catch {
    return undefined
  }
}

/**
 * Where the page is scrolled to. While a modal with a field holds the page (`holdPage` in
 * src/lib/holdPage.ts, its `pin`), the window waits a pixel from the top and the body's negative
 * margin stands in for the rest of the page's offset, so a screen that goes away under it (a link or
 * a reload from the modal) adds the margin back (#553).
 */
// The margin is holdPage's stand-in for the page's offset: subtracting it gives the real position.
const pageScrollY = () => window.scrollY - (parseFloat(document.body.style.marginTop) || 0)

function savePosition(key: string, y: number): void {
  try {
    sessionStorage.setItem(STORAGE_PREFIX + key, String(y))
  } catch {
    // Storage is full or blocked: the screen comes back at the top, as before.
  }
}

/** React Router's key for a document's first history entry, which has no history state yet. */
const FIRST_ENTRY = 'default'

let firstLoadChecked = false

/**
 * Every document's first entry has the same key, so a document opened afresh in the tab (a typed
 * address, a link from elsewhere) would find the position an earlier one saved for its own first
 * entry, likely another screen's. Such a load forgets it, once per document; a reload and Back into
 * the document keep it, since it's theirs.
 */
function forgetEarlierFirstEntry(): void {
  if (firstLoadChecked) return
  firstLoadChecked = true
  const [load] = performance.getEntriesByType?.('navigation') ?? []
  if ((load as PerformanceNavigationTiming | undefined)?.type !== 'navigate') return
  try {
    // The window's and the rows'.
    for (const name of Object.keys(sessionStorage)) if (name.startsWith(STORAGE_PREFIX + FIRST_ENTRY)) sessionStorage.removeItem(name)
  } catch {
    // Storage is blocked: nothing was saved under them either.
  }
}

/**
 * Calls `save` as the page is hidden or goes away, until the returned call: a reload or the page
 * closing runs no cleanup. Shown again, the page is where it was, so saving then changes nothing.
 */
function onPageHidden(save: () => void): () => void {
  window.addEventListener('pagehide', save)
  document.addEventListener('visibilitychange', save)
  return () => {
    window.removeEventListener('pagehide', save)
    document.removeEventListener('visibilitychange', save)
  }
}

/**
 * Brings a screen back to where it was scrolled when the user returns to it through history (Back or
 * Forward), and a tab's screen (`tab`, the tab's path) to where the tab was left when the tab's link
 * opens it (the link sends `TAB_RETURN`). The browser tries the first itself, but the screen's content
 * loads after it renders, so the page is still short when the browser scrolls and the position gets
 * lost; before a phone's screens slide it's held off (`holdBrowserScroll`). `ready` says the content is
 * on the page: the position is restored once it turns true, then left alone. The position is saved when
 * the screen goes away, its entry changes or the page is hidden, and the tab's place when the screen
 * goes away. Another navigation is `useNewScreenAtTop`'s.
 */
export function useScrollRestoration(ready: boolean, tab?: string): void {
  const { key, pathname, search, state } = useLocation()
  const place = placeOf(key, pathname)
  // The place whose restore is done (or wasn't needed). Until then its position is left as saved,
  // so the browser's own, clamped attempt doesn't overwrite it.
  const settled = useRef<string | null>(null)
  // A tab's link brings the screen back only when it opens it: on a screen already shown (Downloads
  // under the desktop drawer) it stays where it is.
  const mountedKey = useRef(key)
  // The entry and query shown last, for the tab's place when the screen goes away.
  const shown = useRef({ place, search })

  useLayoutEffect(() => {
    forgetEarlierFirstEntry()
    shown.current = { place, search }
    if (settled.current === place) return
    // Only an entry shown before has a position saved, so this is Back, Forward or a reload. Not
    // `useNavigationType()`: under App's `<Routes location>` every navigation reads as POP.
    const tabReturn = tab !== undefined && key === mountedKey.current && isTabReturn(state)
    const saved = savedPosition(place) ?? (tabReturn ? (tabPlace(tab)?.y ?? 0) : undefined)
    if (saved === undefined) {
      settled.current = place
      return
    }
    if (!ready && saved > 0) return
    window.scrollTo(0, saved)
    settled.current = place
  }, [key, place, search, ready, state, tab])

  useLayoutEffect(
    () => () => {
      // Runs before the next screen's content replaces this one, so the position is still intact.
      if (settled.current === place) savePosition(place, pageScrollY())
    },
    [place],
  )

  // The tab's place only when the screen goes away: Search replaces its entry on every keystroke,
  // and only the last one matters.
  useLayoutEffect(
    () => () => {
      if (tab !== undefined && settled.current === shown.current.place) saveTabPlace(tab, { search: shown.current.search, y: pageScrollY() })
    },
    [tab],
  )

  // The entry's position is saved as the page is hidden or goes away too. Otherwise a reload of an entry
  // the tab's link opened would go back to where the tab was left before it, rather than where the user was.
  useEffect(
    () =>
      onPageHidden(() => {
        if (settled.current === place) savePosition(place, pageScrollY())
      }),
    [place],
  )
}

/**
 * Keeps how far a row that scrolls sideways is scrolled (the returned ref is the element's), as
 * `useScrollRestoration` does the window: Back, Forward or a reload brings it back to where its history
 * entry had it, and a tab's link to where it was as the page went away last. `row` tells it from the
 * page's other rows. The row renders once its content is there, so it's put back as it mounts, and is
 * left alone when the entry changes under it (Search's type is in the address, which it replaces).
 */
export function useRowScrollRestoration<T extends HTMLElement>(row: string): RefObject<T | null> {
  const { key, pathname, state } = useLocation()
  const ref = useRef<T>(null)

  useLayoutEffect(() => {
    // Runs before the screen's own effects, which would forget it later.
    forgetEarlierFirstEntry()
    const element = ref.current!
    const entry = placeOf(key, pathname)
    const saved = savedPosition(rowPlace(entry, row)) ?? (isTabReturn(state) ? savedPosition(rowPlace(pathname, row)) : undefined)
    if (saved !== undefined) element.scrollLeft = saved
    const save = () => savePosition(rowPlace(entry, row), element.scrollLeft)
    const unfollow = onPageHidden(save)
    return () => {
      unfollow()
      // Runs before the row leaves the page, so its position is still intact.
      save()
      savePosition(rowPlace(pathname, row), element.scrollLeft)
    }
  }, [key, pathname, state, row])
  return ref
}

/**
 * Opens a new screen at the top. The window is the only scroller, so a screen would otherwise open
 * where the last one was scrolled to. `screen` names what's shown, at `location`, so a drawer opening
 * over a page or a query typed into the URL leaves it alone. Back and Forward to a screen with a place
 * kept are `useScrollRestoration`'s, and a tab's link the screen's own. React Router says POP of an
 * address typed after the WebUI build's `#` too, so it's the place kept that tells the two apart (#921).
 */
export function useNewScreenAtTop(screen: string, { key, pathname, state }: Location): void {
  const navigationType = useNavigationType()
  const shown = useRef(screen)

  useLayoutEffect(() => {
    if (shown.current === screen) return
    shown.current = screen
    const known = navigationType === 'POP' && savedPosition(placeOf(key, pathname)) !== undefined
    if (!known && !isTabReturn(state)) window.scrollTo(0, 0)
  }, [screen, navigationType, key, pathname, state])
}

