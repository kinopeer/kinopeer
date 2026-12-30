import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { NavigationType, useLocation, useNavigationType, type Location } from 'react-router'
import { browserMoved, canSlide, historyIndex, holdBrowserScroll, modalOpen, slideOf } from './slide'
import './slide.css'

/**
 * The location for the app's screens to show. It's the address's, at once, but for a move that slides
 * (`slideOf`): then the screens stay for a moment, until the browser has a picture of the one being left
 * and asks for the next. `enabled` is off on desktop, where screens change at once.
 */
export function useSlidingLocation(enabled: boolean): Location {
  const location = useLocation()
  const navigationType = useNavigationType()
  const [shown, setShown] = useState(() => ({ location, index: historyIndex() }))
  const next = shown.location === location ? shown : { location, index: historyIndex() }
  // The browser asks for the next screen a moment later, when the address may have changed again.
  const latest = useRef(next)
  const running = useRef<ViewTransition>(undefined)

  const slide =
    next !== shown && enabled && canSlide() && !modalOpen() && !(navigationType === NavigationType.Pop && browserMoved())
      ? slideOf({ ...shown.location, index: shown.index }, { ...location, index: next.index }, navigationType)
      : undefined
  if (next !== shown && !slide) setShown(next)

  useEffect(() => (enabled ? holdBrowserScroll() : undefined), [enabled])

  useLayoutEffect(() => {
    latest.current = next
  })
  const onMove = useEffectEvent(() => {
    // Changed at once, the screen isn't part of the slide still going: iOS's swipe in the middle of one.
    if (!slide) return running.current?.skipTransition()
    // A slide still going is skipped by the browser, but its update is run all the same, before the picture
    // for this one is taken: only the last slide's shows the next screen.
    const transition = document.startViewTransition({
      update: () => {
        if (running.current === transition) flushSync(() => setShown(latest.current))
      },
      types: [slide],
    })
    running.current = transition
    // Skipped (a move that came next, the page hidden), it isn't ready, and that's no error.
    transition.ready.catch(() => {})
  })
  // By the path alone: `slide` goes as the next screen shows, and a query typed there isn't a move.
  const { pathname } = location
  useLayoutEffect(() => onMove(), [pathname])

  return slide ? shown.location : location
}
