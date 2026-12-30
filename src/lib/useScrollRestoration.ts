import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { useLocation, type Location } from 'react-router'
import { screenKeyOf } from './screenKey'
import { isTabReturn, saveTabPlace, tabPlace } from './tabPlaces'
import { useIsDesktop } from './useIsDesktop'

/**
 * The window's scroll position per history entry and screen (`placeOf`), and under `rowPlace` those of
 * the rows that scroll sideways. In sessionStorage, so they outlive a reload, and in `positions`, so
 * without a storage they last as long as the page.
 */
const STORAGE_PREFIX = 'kinopeer.scroll:'
const positions = new Map<string, number>()

/**
 * The name a place in a history entry is kept under: the entry's key and the screen (`screenKeyOf`; a
 * row's page, its path). React Router gives every entry it didn't make the same key (`FIRST_ENTRY`), so
 * the key alone would mix up two screens opened by address (#921), and one address may be another screen
 * in the other layout (a torrent's, a title's releases), whose scroll isn't this one's.
 */
const placeOf = (key: string, screen: string) => `${key}:${screen}`

/** The name a row's position is kept under: its page (`placeOf`, or the path for the tab's link) and the row's own id. */
const rowPlace = (page: string, row: string) => `${page}:${row}`

function savedPosition(key: string): number | undefined {
  const kept = positions.get(key)
  if (kept !== undefined) return kept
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
  positions.set(key, y)
  try {
    sessionStorage.setItem(STORAGE_PREFIX + key, String(y))
  } catch {
    // Storage is full or blocked: the positions last as long as the page. An older one, kept while the
    // storage still took them, would come back on a reload in place of where the browser has the page.
    try {
      sessionStorage.removeItem(STORAGE_PREFIX + key)
    } catch {
      // Blocked: nothing is read from it either.
    }
  }
}

/** Forgets the positions kept in the page (tests start from none; sessionStorage they clear themselves). */
export function forgetPositions(): void {
  positions.clear()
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
 * opens it (the link sends `TAB_RETURN`). The browser does the first itself, but once, and the screen's
 * content loads after it renders, so the page may still be short then and the position gets lost; and on
 * a phone whose screens slide it's held off (`holdBrowserScroll`). So the position is restored twice: at
 * once, as far as the page goes, and once `ready` says the content is on the page. Then it's left alone.
 * It's saved when the screen goes away, its entry changes or the page is hidden, and the tab's place
 * when the screen goes away. Another navigation is `useNewScreenAtTop`'s.
 */
export function useScrollRestoration(ready: boolean, tab?: string): void {
  const { key, pathname, search, state } = useLocation()
  const place = placeOf(key, screenKeyOf(pathname, useIsDesktop()))
  // The place whose restore is done (or wasn't needed). Until then its position is left as saved,
  // so a first, clamped attempt, the browser's or the one below, doesn't overwrite it.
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
    window.scrollTo(0, saved)
    // Above the top too, where Safari on iOS has the page while it bounces.
    if (ready || saved <= 0) settled.current = place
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
 * where the last one was scrolled to. `screen` names what's shown (`screenKeyOf`), at `location`, so a drawer opening
 * over a page or a query typed into the URL leaves it alone. An entry with a place kept is Back's or
 * Forward's, which `useScrollRestoration` brings back, and a tab's link is the screen's own. Not by
 * `useNavigationType()`: an address typed after the WebUI build's `#` is POP too (#921). Called from beside
 * the screens and before them, so its scroll comes first: a title opened at its releases goes down to them,
 * also when a phone turned to the desktop's width opens it.
 */
export function useNewScreenAtTop(screen: string, { key, state }: Location): void {
  const shown = useRef(screen)

  useLayoutEffect(() => {
    if (shown.current === screen) return
    shown.current = screen
    if (savedPosition(placeOf(key, screen)) === undefined && !isTabReturn(state)) window.scrollTo(0, 0)
  }, [screen, key, state])
}

