import { useEffect } from 'react'
import { routeTemplate } from '../logic/usageEvents'
import { captureUsage } from './usage'

/**
 * Captures a pageview each time the screen's path changes while `showing` (the app's screens, not
 * the connect, sign-in or onboarding screens), as the route's template only: never the path, which
 * holds a title's TMDB id or a torrent's hash.
 */
export function usePageviews(pathname: string, showing: boolean): void {
  useEffect(() => {
    if (!showing) return
    const template = routeTemplate(pathname)
    if (template) captureUsage('$pageview', { $pathname: template })
  }, [pathname, showing])
}
