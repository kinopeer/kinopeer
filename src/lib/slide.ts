import type { NavigationType } from 'react-router'

/**
 * How a phone's screens slide (#902): a screen opened from another comes in from the right, and goes back
 * out to the right on Back. The browser's View Transitions animate it (slide.css has the phases) and its
 * Navigation API says where a move goes in the history, which `useSlidingLocation` puts together.
 */

/** `forward`: the new screen comes in from the right. `back`: the screen being left goes out to the right. */
export type Slide = 'forward' | 'back'

export interface Place {
  pathname: string
  /** Where its entry is in the history: `navigation.currentEntry.index`. */
  index: number
}

const TABS = ['/', '/search', '/settings']

/**
 * How the screens slide on a move, if they do. Of two entries the later one was opened from the earlier,
 * and it slides when it isn't a tab, which changes at once. Up from a screen to the one it belongs to (a
 * title's releases opened by a link, whose Back opens the title) goes back too, though its entry is new.
 * The index tells Back from Forward only: once the history is full, a new entry's is the last one's.
 */
export function slideOf(from: Place, to: Place, move: `${NavigationType}`): Slide | undefined {
  if (from.pathname === to.pathname || move === 'REPLACE') return undefined
  const back = move === 'POP' ? to.index < from.index : from.pathname.startsWith(`${to.pathname}/`)
  if (TABS.includes((back ? from : to).pathname)) return undefined
  return back ? 'back' : 'forward'
}

/** Whether this browser can slide the screens, and the person wants motion. Safari can from 26.2. */
export const canSlide = (): boolean =>
  'navigation' in window &&
  typeof ViewTransition === 'function' &&
  'types' in ViewTransition.prototype &&
  !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Whether a sheet or a dialog is open. A move from it doesn't slide: the tab bar's picture would show over it as the slide starts. */
export const modalOpen = (): boolean => document.querySelector('dialog[open]') !== null

/** The place of the entry shown now, or 0 for all in a browser that doesn't say, where nothing slides. */
export const historyIndex = (): number => window.navigation?.currentEntry?.index ?? 0

let movedByBrowser = false

/** Whether the browser itself animated the last Back or Forward: iOS's swipe from the edge. */
export const browserMoved = (): boolean => movedByBrowser

/**
 * Leaves the scroll of Back and Forward to `useScrollRestoration`, until the returned call. The browser
 * would put it back right as the address changes, while the screen being left is still there to be
 * pictured for the slide, and that screen would jump. Every one but those the browser animates itself,
 * whether it slides or not: the hook brings any screen to its place, at once as the browser would. Not
 * `history.scrollRestoration = 'manual'`, which does the same for every move: with it iOS shows a blank
 * page under the finger that swipes back.
 */
export function holdBrowserScroll(): () => void {
  const onNavigate = (event: NavigateEvent) => {
    if (event.navigationType !== 'traverse') return
    movedByBrowser = event.hasUAVisualTransition
    if (!movedByBrowser && event.canIntercept && canSlide()) event.intercept({ scroll: 'manual', focusReset: 'manual' })
  }
  window.navigation?.addEventListener('navigate', onNavigate)
  return () => window.navigation?.removeEventListener('navigate', onNavigate)
}
