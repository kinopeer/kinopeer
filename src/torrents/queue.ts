/**
 * The queue's and seeding limits' fields: what each shows for qBittorrent's value and what its text
 * sends. Each takes -1 for none, as qBittorrent does, shown as an empty field.
 */

/** The most torrents a field takes: more than anyone runs, short of qBittorrent's int. */
export const MAX_COUNT = 9999
/** qBittorrent's own bounds: a ratio up to 9998, a time up to a year, in minutes. */
export const MAX_RATIO = 9998
export const MAX_HOURS = 8760

/** A decimal as typed, either separator, either side of it possibly empty (`5.`, `,5`). */
function decimalOf(text: string): number | null {
  return /^(\d+([.,]\d*)?|[.,]\d+)$/.test(text) ? Number(text.replace(',', '.')) : null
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
  return ratio >= 0 ? ratio.toLocaleString(language, { maximumFractionDigits: 2, useGrouping: false }) : ''
}

/** The field's text as a ratio: -1 when empty, null when it isn't a number above 0 up to `MAX_RATIO`. */
export function fieldToRatio(text: string): number | null {
  const trimmed = text.trim()
  if (!trimmed) return -1
  const typed = decimalOf(trimmed)
  const ratio = typed === null ? null : Math.round(typed * 100) / 100
  // qBittorrent 4.6 doesn't stop at 0, and 5.3 stops at once: neither is a limit to set here, also
  // when what's typed rounds to it.
  return ratio !== null && ratio > 0 && ratio <= MAX_RATIO ? ratio : null
}

/** A seeding time in minutes as the field's text in hours, empty for none. */
export function minutesToField(minutes: number, language: string): string {
  return minutes >= 0 ? (minutes / 60).toLocaleString(language, { maximumFractionDigits: 2, useGrouping: false }) : ''
}

/** The field's text in hours as minutes: -1 when empty, null when it isn't at least a minute and up to `MAX_HOURS`. */
export function fieldToMinutes(text: string): number | null {
  const trimmed = text.trim()
  if (!trimmed) return -1
  const hours = decimalOf(trimmed)
  if (hours === null || hours > MAX_HOURS) return null
  const minutes = Math.round(hours * 60)
  return minutes >= 1 ? minutes : null
}
