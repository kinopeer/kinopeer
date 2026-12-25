import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'
import { setSignInNeed } from './api/auth/signInNeed'
import { resetTelemetry } from './api/settings/telemetryState'
import { resetWebuiUpdateCheck } from './api/settings/webui'
import i18n from './i18n'
import { connectionChecks } from './logic/connectionChecks'
import { saves } from './logic/saves'
import { sharedRequests } from './logic/sharedRequests'
import { LANGUAGE_STORAGE_KEY, resetLanguagePreference } from './i18n/language'
import { giveBothLanguages } from './test/languages'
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
  // Answers one test's mocks gave aren't kept for the next.
  sharedRequests.clear()
  connectionChecks.clear()
  // A save one test left in flight doesn't hold the next test's sheet busy.
  saves.clear()
  // A request one test's server held back doesn't keep the next test's app at the sign-in.
  setSignInNeed(null)
  // The telemetry switches one test's settings said aren't known in the next.
  resetTelemetry()
  // Each test is a new page for the WebUI build's update check, which runs once a page.
  resetWebuiUpdateCheck()
  // What one test's poll said of incoming connections, and that its warning was seen, aren't known in the next.
  localStorage.removeItem(INCOMING_STORAGE_KEY)
  resetIncoming()
  resetThemePreference()
  // Every test starts in English (above), so a language chosen in one test doesn't stay saved for the next.
  localStorage.removeItem(LANGUAGE_STORAGE_KEY)
  resetLanguagePreference()
})
