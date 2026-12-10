import type { TelemetryBody, TelemetryConsent, TelemetryKind, TelemetryStatus } from '../src/api/settings/types.ts'
import { isInstallId } from '../src/logic/installId.ts'

/**
 * The telemetry switches (#641): error reports and usage statistics, both on by default, saved from
 * the app in settings.json (`StoredSettings.telemetry`), each turned on or off for good by a variable
 * of the server's environment, for automated installs, which Settings then shows as set on the server.
 */

/** The variable that sets each switch; `on` or `off`. */
export const TELEMETRY_ENV = {
  errors: 'KINOPEER_ERROR_REPORTS',
  usage: 'KINOPEER_USAGE_STATISTICS',
} as const satisfies Record<TelemetryKind, string>

export const TELEMETRY_KINDS = Object.keys(TELEMETRY_ENV) as TelemetryKind[]

/** What the environment sets: a switch it leaves alone is undefined. */
export type TelemetryEnv = TelemetryBody

/**
 * The switches `env` sets. Throws for a value other than `on` or `off` (in any case, spaces around
 * it ignored), so the server doesn't start, as for `KINOPEER_AUTH`: an operator who meant to turn
 * telemetry off and mistyped would otherwise send it.
 */
export function telemetryEnv(env: Record<string, string | undefined>): TelemetryEnv {
  // Read by name, so the check of the variables the server reads (unraid/template.test.ts) sees them.
  const given: Record<TelemetryKind, string | undefined> = { errors: env.KINOPEER_ERROR_REPORTS, usage: env.KINOPEER_USAGE_STATISTICS }
  const set: TelemetryEnv = {}
  for (const kind of TELEMETRY_KINDS) {
    const value = given[kind]?.trim().toLowerCase()
    if (!value) continue
    if (value !== 'on' && value !== 'off') throw new Error(`${TELEMETRY_ENV[kind]} must be "on" or "off", not "${given[kind]}"`)
    set[kind] = value === 'on'
  }
  return set
}

/**
 * Each switch: the environment's, else the one saved from the app, else on; and the install ID
 * kept in settings.json (#642), null without one or for a hand-edited value that isn't one, as the
 * WebUI build reads its own; whether the install was told about telemetry (`StoredSettings.telemetryNoticed`);
 * and whether Downloads' sheet about it was dismissed (`StoredSettings.telemetryDismissed`).
 */
export function telemetryStatus(
  saved: TelemetryBody | undefined,
  env: TelemetryEnv | undefined,
  installId: unknown,
  noticed?: unknown,
  dismissed?: unknown,
): TelemetryStatus {
  const one = (kind: TelemetryKind) => {
    const fromEnv = env?.[kind]
    if (fromEnv !== undefined) return { on: fromEnv, source: 'env' as const }
    const fromApp = saved?.[kind]
    if (typeof fromApp === 'boolean') return { on: fromApp, source: 'saved' as const }
    return { on: true, source: null }
  }
  return { errors: one('errors'), usage: one('usage'), installId: isInstallId(installId) ? installId : null, noticed: noticed === true, dismissed: dismissed === true }
}

/**
 * Whether each kind may be sent, and the install ID to send it with, as the senders read it: its
 * switch on, and the install told once that it's sent (`noticed`), since nothing may be sent before
 * the person was told (GDPR Art. 13 and 21(4)).
 */
export function telemetryConsent(status: TelemetryStatus): TelemetryConsent {
  return { errors: status.errors.on && status.noticed, usage: status.usage.on && status.noticed, installId: status.installId }
}

/**
 * The changes in a PATCH body, or undefined when it holds anything but the switches, each a boolean.
 */
export function telemetryChanges(body: unknown): TelemetryBody | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined
  const changes: TelemetryBody = {}
  for (const [key, value] of Object.entries(body)) {
    if (!Object.hasOwn(TELEMETRY_ENV, key) || typeof value !== 'boolean') return undefined
    changes[key as TelemetryKind] = value
  }
  return changes
}
