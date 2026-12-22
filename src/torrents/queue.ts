/** The queue's fields: what each shows for qBittorrent's count and what its text sends. -1 is none, shown as an empty field. */

/** The most torrents a field takes: more than anyone runs, short of qBittorrent's int. */
export const MAX_COUNT = 9999

/** A number of torrents as the field's text, empty for no limit. */
export function countToField(count: number): string {
  return count >= 0 ? String(count) : ''
}

/**
 * The field's text as a number of torrents: -1 when empty, null when it isn't a whole number from
 * 1 to `MAX_COUNT`. Not 0, which keeps every torrent waiting, while an empty field is no limit.
 */
export function fieldToCount(text: string): number | null {
  const trimmed = text.trim()
  if (!trimmed) return -1
  return /^\d+$/.test(trimmed) && Number(trimmed) >= 1 && Number(trimmed) <= MAX_COUNT ? Number(trimmed) : null
}
