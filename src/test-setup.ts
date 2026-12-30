import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'
import i18n from './i18n'
import { LANGUAGE_STORAGE_KEY, resetLanguagePreference } from './i18n/language'
import { giveBothLanguages } from './test/languages'
import { forgetPositions } from './lib/useScrollRestoration'
import { forgetDownloadsFilters } from './screens/useDownloadsFilters'
import { resetSharedState } from './test/sharedState'
import { INCOMING_STORAGE_KEY, resetIncoming } from './torrents/useIncoming'
import { resetThemePreference } from './theme/theme'

// findBy* waits up to 1 s by default; the first test of a file on a busy CI runner can take longer.
configure({ asyncUtilTimeout: 3000 })

// jsdom has no layout, so window.scrollTo only logs "Not implemented" (useScrollRestoration calls it
// when a screen comes back through history). Every browser has it, so the stub lives here, not in
// the code. A test that checks the scrolling replaces it with its own mock.
window.scrollTo = () => {}

// jsdom's page is a phone with a mouse unless a test says otherwise. Its own matchMedia answers for a
// window 1024px wide, which is the desktop layout, and takes no other size; without it every query is
// false, until a test stubs one (src/lib/stubDesktop.ts, src/lib/stubTouchScreen.ts).
Reflect.deleteProperty(window, 'matchMedia')
// Its own setPointerCapture throws for every pointer id but its mouse's, 1, so a drag a test fires with
// another never starts, and a test of what such a drag leaves behind passes without checking it.
Reflect.deleteProperty(Element.prototype, 'setPointerCapture')

// jsdom's performance has no list of entries, which every browser's has (useScrollRestoration reads how
// the page was loaded from it): an empty one, until a test says otherwise.
performance.getEntriesByType ??= () => []

// jsdom has no fetch, and Node's, which Vitest gives it, throws errors of Node's own classes: a request no
// test mocks would fail with a TypeError that isn't the window's, so the app's `instanceof TypeError`
// wouldn't know it (docs/TESTING.md → Layers). This one fails as a browser's does when nothing answers.
window.fetch = () => Promise.reject(new TypeError('Failed to fetch'))

// Taken before any test can fake it (the afterEach below).
const realSetTimeout = globalThis.setTimeout

beforeEach(async () => {
  // The app loads a language's texts when it shows it (src/i18n/language.ts); every test has both
  // from the start, so it switches the language with i18n.changeLanguage and waits for nothing, and
  // one that took them away (src/test/languages.ts) leaves none missing for the next.
  giveBothLanguages()
  await i18n.changeLanguage('en')
})

afterEach(async () => {
  cleanup()
  // A timer of no delay that an unmount leaves, as the shared poll's stop once its last screen leaves
  // (useMainData.ts), runs now, while the file's jsdom is still there: after the file's last test it
  // would run once jsdom is gone, and throw where the process lives on, as Stryker's runner does
  // (#630). Node runs timers of one delay in the order they were set, so it runs before this one. The
  // real setTimeout, so a test that left fake timers on doesn't hold the hook up on their clock.
  await new Promise((resolve) => realSetTimeout(resolve, 0))
  resetSharedState()
  // Every test's router calls its first entry "default", so one's filters and scroll would be the next one's.
  forgetDownloadsFilters()
  forgetPositions()
  // What one test's poll said of incoming connections, and that its warning was seen, aren't known in the next.
  localStorage.removeItem(INCOMING_STORAGE_KEY)
  resetIncoming()
  resetThemePreference()
  // Every test starts in English (above), so a language chosen in one test doesn't stay saved for the next.
  localStorage.removeItem(LANGUAGE_STORAGE_KEY)
  resetLanguagePreference()
})
