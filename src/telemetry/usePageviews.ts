import { useEffect, useRef } from 'react'
import { routeTemplate } from '../logic/usageEvents'
import { captureUsage } from './usage'

/**
 * Captures a pageview each time the screen's path changes while `showing` (the app's screens, not
 * the connect, sign-in or onboarding screens), as the route's template only: never the path, which
 * holds a title's TMDB id or a torrent's hash.
 */
export function usePageviews(pathname: string, showing: boolean): void {
  // The path last counted, so the screens shown again on it (a connection lost and found) count no
  // second view of a screen that wasn't left.
  const counted = useRef<string | null>(null)
  useEffect(() => {
    if (!showing || counted.current === pathname) return
    counted.current = pathname
    const template = routeTemplate(pathname)
    if (template) captureUsage('$pageview', { $pathname: template })
  }, [pathname, showing])
}
