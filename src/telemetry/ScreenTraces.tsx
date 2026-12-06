import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { traceScreen } from './tracing'

/**
 * Tells request tracing which screen the app is on (#645). Rendered before the app, beside it, so its
 * effect runs before the screens' own in the same commit and their calls go with the screen's
 * transaction: React runs a commit's effects child before parent, sibling after sibling.
 */
export function ScreenTraces() {
  const { pathname } = useLocation()
  useEffect(() => traceScreen(pathname), [pathname])
  return null
}
