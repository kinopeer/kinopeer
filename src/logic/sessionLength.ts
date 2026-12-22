/**
 * How long qBittorrent keeps a browser signed in (`web_ui_session_timeout`), offered in Settings of
 * the WebUI build (#802).
 */

const HOUR = 3600
const DAY = 24 * HOUR
const WEEK = 7 * DAY

/** The choices Settings offers, in seconds: an hour (qBittorrent's default), a day, a week, a month. */
export const SESSION_CHOICES = [
  { key: 'hour', seconds: HOUR },
  { key: 'day', seconds: DAY },
  { key: 'week', seconds: WEEK },
  { key: 'month', seconds: 30 * DAY },
] as const

export type SessionChoice = (typeof SESSION_CHOICES)[number]['key']

/** A length qBittorrent keeps that isn't one of the choices, in its largest whole unit, for Intl to word. */
export type SessionLength =
  | { unit: 'week' | 'day' | 'hour' | 'minute' | 'second'; count: number }
  // 0 or less: qBittorrent never signs a browser out (WebSession::hasExpired).
  | 'unlimited'

const UNITS = [
  ['week', WEEK],
  ['day', DAY],
  ['hour', HOUR],
  ['minute', 60],
] as const

/** The choice `seconds` is, if it's one. */
export function sessionChoice(seconds: number): SessionChoice | undefined {
  return SESSION_CHOICES.find((choice) => choice.seconds === seconds)?.key
}

/** `seconds` as qBittorrent keeps it, for a value set elsewhere. */
export function sessionLength(seconds: number): SessionLength {
  if (seconds <= 0) return 'unlimited'
  for (const [unit, size] of UNITS) if (seconds % size === 0) return { unit, count: seconds / size }
  return { unit: 'second', count: seconds }
}
