import { useEffect, useEffectEvent, useRef } from 'react'
import { getLanguagePreference, resolveLanguage } from '../i18n/language'
import { routeTemplate } from '../logic/usageEvents'
import { runningAsApp } from '../pwa/install'
import { getThemePreference } from '../theme/theme'
import { captureUsage, followUsageAllowed } from './usage'

/**
 * Captures a pageview each time the screen's path changes while `showing` (the app's screens, not
 * the connect, sign-in or onboarding screens), as the route's template only: never the path, which
 * holds a title's TMDB id or a torrent's hash. Each view also says this browser's setup as it is
 * then (the language shown, the theme chosen, a tab or the installed app, the phone's layout or the
 * desktop's), which the server's heartbeat can't know. The layout is the one the screen is counted in:
 * crossing the breakpoint while it shows counts no new view.
 *
 * A view that comes before usage statistics may be sent (the settings not known yet, the install not
 * told about telemetry) is dropped, as every event is, and the screen is counted, as of then, once
 * they may be if it's still the one showing (#836).
 */
export function usePageviews(pathname: string, showing: boolean, isDesktop: boolean): void {
  // The path last counted, so the screens shown again on it (a connection lost and found) count no
  // second view of a screen that wasn't left.
  const counted = useRef<string | null>(null)
  // As App shows it (`useIsDesktop`), asked for as a view is counted, so a new layout counts none.
  const layout = useEffectEvent(() => (isDesktop ? 'desktop' : 'phone'))
  useEffect(() => {
    if (!showing || counted.current === pathname) return
    counted.current = null
    const template = routeTemplate(pathname)
    if (!template) return
    const count = () => {
      const queued = captureUsage('$pageview', {
        $pathname: template,
        language: resolveLanguage(getLanguagePreference()),
        theme: getThemePreference(),
        display: runningAsApp() ? 'app' : 'browser',
        layout: layout(),
      })
      if (queued) counted.current = pathname
      return queued
    }
    if (count()) return
    const unfollow = followUsageAllowed(() => {
      if (count()) unfollow()
    })
    return unfollow
  }, [pathname, showing])
}
