// What the browser's senders of telemetry (Sentry for error reports, PostHog for usage statistics)
// read, on both builds (#641): whether each kind may be sent now, undefined until the setting is
// known, false until the install was told about telemetry, and each change as it comes, a switch
// turned off in Settings the moment it's turned off and the line about telemetry once it's kept.
// .claude/rules/architecture/setup.md → Telemetry switches says how a sender uses it.
import { getSharedServerSettings } from '../sharedAnswers'
import type { TelemetryKind } from './types'

export { followTelemetryConsent, telemetryConsent } from './telemetryState'
export type { TelemetryConsent, TelemetryKind } from './types'

/**
 * The variable of the server's environment that sets each switch, which Settings names under one it
 * sets: the server's `TELEMETRY_ENV` (server/telemetry.ts), which the image can't import from here.
 */
export const TELEMETRY_ENV_NAMES = { errors: 'KINOPEER_ERROR_REPORTS', usage: 'KINOPEER_USAGE_STATISTICS' } as const satisfies Record<TelemetryKind, string>

/**
 * Has the page learn the switches, if it doesn't know them yet, from its shared answer of the
 * settings: no request of its own when the app has asked already or is asking. One that fails
 * (Kinopeer's sign-in or qBittorrent's login not passed yet) leaves them unknown, and the next answer
 * of the settings the app gets says them. Resolves once the answer is in, or has failed, so a sender
 * can wait for it (the error reports' `beforeSend`, which asks only when an error comes).
 */
export function loadTelemetryConsent(): Promise<void> {
  return getSharedServerSettings().then(
    () => {},
    () => {},
  )
}
