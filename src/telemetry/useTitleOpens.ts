import { useEffect, useRef } from 'react'
import { titleOpened, type UsageLocation } from '../logic/usageEvents'
import { captureUsage } from './usage'

/**
 * Captures a `title_opened` each time the app goes to a title's page from another screen while
 * `showing` (the app's screens, as `usePageviews` counts them), saying where from (`titleOpened`):
 * the screen shown before it, and on Search whether it had a query, never the query or the title.
 * Back and Forward (`back`, the router's `POP`) open none: they return to a page already opened.
 * The first screen shown counts, a `POP` too (a link, a reload).
 */
export function useTitleOpens(pathname: string, search: string, showing: boolean, back: boolean): void {
  // The screen shown last, kept up to date as Search's query changes on it.
  const previous = useRef<UsageLocation | null>(null)
  useEffect(() => {
    if (!showing) return
    const last = previous.current
    previous.current = { pathname, searched: Boolean(new URLSearchParams(search).get('q')?.trim()) }
    // Back and Forward return to a page already opened. The same title shown again (a connection
    // lost and found, React's second run of effects in development) opens none either (`titleOpened`).
    if (last && back) return
    const properties = titleOpened(last, pathname)
    if (properties) captureUsage('title_opened', properties)
  }, [pathname, search, showing, back])
}
