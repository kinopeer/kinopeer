import { useEffect, useRef } from 'react'
import { getLanguagePreference, resolveLanguage } from '../i18n/language'
import { routeTemplate } from '../logic/usageEvents'
import { runningAsApp } from '../pwa/install'
import { getThemePreference } from '../theme/theme'
import { captureUsage } from './usage'

/**
 * Captures a pageview each time the screen's path changes while `showing` (the app's screens, not
 * the connect, sign-in or onboarding screens), as the route's template only: never the path, which
 * holds a title's TMDB id or a torrent's hash. Each view also says this browser's setup as it is
 * then (the language shown, the theme chosen, a tab or the installed app), which the server's
 * heartbeat can't know.
 */
export function usePageviews(pathname: string, showing: boolean): void {
  // The path last counted, so the screens shown again on it (a connection lost and found) count no
  // second view of a screen that wasn't left.
  const counted = useRef<string | null>(null)
  useEffect(() => {
    if (!showing || counted.current === pathname) return
    counted.current = pathname
    const template = routeTemplate(pathname)
    if (!template) return
    captureUsage('$pageview', {
      $pathname: template,
      language: resolveLanguage(getLanguagePreference()),
      theme: getThemePreference(),
      display: runningAsApp() ? 'app' : 'browser',
    })
  }, [pathname, showing])
}
