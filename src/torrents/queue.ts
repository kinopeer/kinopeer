import { decimalOf } from './speedLimits'

/**
 * The queue's and seeding limits' fields: what each shows for qBittorrent's value and what its text
 * sends. Each takes -1 for none, as qBittorrent does, shown as an empty field.
 */

/** The most torrents a field takes: more than anyone runs, short of qBittorrent's int. */
export const MAX_COUNT = 9999
/** qBittorrent's own bounds: a ratio up to 9998, a time up to a year, in minutes. */
export const MAX_RATIO = 9998
export const MAX_HOURS = 8760

/** A value as the field's text in `unit`s of it, up to 2 decimals in the language's way, empty for none. */
function toField(value: number, unit: number, language: string): string {
  return value >= 0 ? (value / unit).toLocaleString(language, { maximumFractionDigits: 2, useGrouping: false }) : ''
}

/**
 * The field's text in `unit`s as a whole number of what's kept: -1 when empty, null when it isn't a
 * number up to `max` units or comes under one of what's kept.
 */
function fromField(text: string, unit: number, max: number): number | null {
  const trimmed = text.trim()
  if (!trimmed) return -1
  const typed = decimalOf(trimmed)
  const kept = typed === null || typed > max ? 0 : Math.round(typed * unit)
  return kept >= 1 ? kept : null
}

/** A number of torrents as the field's text, empty for no limit. */
export function countToField(count: number): string {
  return count >= 0 ? String(count) : ''
}

/** The field's text as a number of torrents: -1 when empty, null when it isn't a whole number up to `MAX_COUNT`. */
export function fieldToCount(text: string): number | null {
  const trimmed = text.trim()
  if (!trimmed) return -1
  return /^\d+$/.test(trimmed) && Number(trimmed) <= MAX_COUNT ? Number(trimmed) : null
}

/** A ratio as the field's text, with the language's decimal separator, empty for none. */
export function ratioToField(ratio: number, language: string): string {
  return toField(ratio, 1, language)
}

/** The field's text as a ratio: -1 when empty, null when it isn't a number above 0 up to `MAX_RATIO`. */
export function fieldToRatio(text: string): number | null {
  // In hundredths, at least one: qBittorrent 4.6 doesn't stop at 0, and 5.3 stops at once, so
  // neither is a limit to set here, also when what's typed rounds to it.
  const hundredths = fromField(text, 100, MAX_RATIO)
  return hundredths === null || hundredths < 0 ? hundredths : hundredths / 100
}

/** A seeding time in minutes as the field's text in hours, empty for none. */
export function minutesToField(minutes: number, language: string): string {
  return toField(minutes, 60, language)
}

/** The field's text in hours as minutes: -1 when empty, null when it isn't at least a minute and up to `MAX_HOURS`. */
export function fieldToMinutes(text: string): number | null {
  return fromField(text, 60, MAX_HOURS)
}
