import { useEffect, useRef } from 'react'
import { titleOpened, type UsageLocation } from '../logic/usageEvents'
import { captureUsage } from './usage'

/**
 * Captures a `title_opened` each time the app goes to a title's page from another screen while
 * `showing` (the app's screens, as `usePageviews` counts them), saying where from (`titleOpened`):
 * the screen shown before it, and on Search whether it had a query, never the query or the title.
 * For a torrent opened over a page, `page` is that page's path: the title showing is its, so a
 * torrent opening and closing over a title opens it no second time, while a title opened from the
 * torrent comes from Downloads.
 * Back and Forward (`back`, the router's `POP`) open none: they return to a page already opened.
 * The first screen shown counts, a `POP` too (a link, a reload).
 */
export function useTitleOpens(pathname: string, search: string, page: string | undefined, showing: boolean, back: boolean): void {
  // The screen shown last, kept up to date as Search's query changes on it.
  const previous = useRef<UsageLocation | null>(null)
  useEffect(() => {
    if (!showing) return
    const last = previous.current
    previous.current = { pathname, searched: Boolean(new URLSearchParams(search).get('q')?.trim()), page }
    // Back and Forward return to a page already opened. The same title shown again (a connection
    // lost and found, React's second run of effects in development) opens none either (`titleOpened`).
    if (last && back) return
    const properties = titleOpened(last, page ?? pathname)
    if (properties) captureUsage('title_opened', properties)
  }, [pathname, search, page, showing, back])
}
