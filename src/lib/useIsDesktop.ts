import { useCallback, useSyncExternalStore } from 'react'
import { DESKTOP_QUERY } from './breakpoints'

/** A media query's answer as all who follow it have it, and the browser's one listener for them. */
interface Followed {
  matches: boolean
  followers: Set<() => void>
  stop: () => void
}

const followed = new Map<string, Followed>()

// False where matchMedia is missing (the tests: src/test-setup.ts).
const answer = (query: string) => window.matchMedia?.(query).matches ?? false

/**
 * Calls `onChange` when the query's answer changes, until the returned call. All who follow a query share
 * one listener and one answer, changed with the event: the browser calls its listeners one by one, and
 * answers anew before it calls them, so React would render a screen in the new layout inside an app still
 * in the old one.
 */
function follow(query: string, onChange: () => void): () => void {
  const shared = followed.get(query) ?? listen(query)
  shared.followers.add(onChange)
  return () => {
    shared.followers.delete(onChange)
    if (shared.followers.size > 0) return
    shared.stop()
    followed.delete(query)
  }
}

function listen(query: string): Followed {
  const list = window.matchMedia?.(query)
  const tell = () => {
    shared.matches = answer(query)
    for (const follower of shared.followers) follower()
  }
  list?.addEventListener('change', tell)
  const shared: Followed = { matches: answer(query), followers: new Set(), stop: () => list?.removeEventListener('change', tell) }
  followed.set(query, shared)
  return shared
}

/** Whether the media query matches, kept up to date, for every component in one render. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((onChange: () => void) => follow(query, onChange), [query])
  return useSyncExternalStore(subscribe, () => followed.get(query)?.matches ?? answer(query))
}

/**
 * Whether the desktop layout applies (`DESKTOP_QUERY`). For behavior that differs on desktop, such
 * as what renders; differences only in looks belong in CSS media queries.
 */
export function useIsDesktop(): boolean {
  return useMediaQuery(DESKTOP_QUERY)
}
