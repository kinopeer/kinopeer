import { setSignInNeed } from '../api/auth/signInNeed'
import { resetTelemetry } from '../api/settings/telemetryState'
import { resetWebuiUpdateCheck } from '../api/settings/webui'
import { connectionChecks } from '../logic/connectionChecks'
import { saves } from '../logic/saves'
import { sharedRequests } from '../logic/sharedRequests'

/**
 * Puts back what the app's modules keep for as long as the page is open and need no DOM to keep, so
 * one test's state isn't the next one's. Both of `src/`'s projects run it after each test: `app` from
 * `src/test-setup.ts`, `logic` from `src/test/logicSetup.ts`.
 */
export function resetSharedState(): void {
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
}
