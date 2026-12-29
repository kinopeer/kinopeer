import { useCallback, useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import type { StatusFilter } from '../torrents/status'
import type { TypeFilter } from '../torrents/titleLookup'

export interface DownloadsFilters {
  status: StatusFilter
  type: TypeFilter
  /** The name filter, as typed. */
  query: string
}

const NO_FILTERS: DownloadsFilters = { status: 'all', type: 'all', query: '' }

/** What each history entry's Downloads was filtered by, until the page reloads. */
const kept = new Map<string, DownloadsFilters>()

/**
 * Downloads' filters, kept for the history entry that shows them, so Back and Forward to it bring them
 * back with the list and its scroll (#898). The tab's link opens a new entry, which starts with none: a
 * filter left on and forgotten makes the list look incomplete.
 */
export function useDownloadsFilters(): [DownloadsFilters, (change: Partial<DownloadsFilters>) => void] {
  const { key } = useLocation()
  const [shown, setShown] = useState(() => ({ key, filters: kept.get(key) ?? NO_FILTERS }))
  // Another entry on the same screen shows its own filters; one never shown, as a torrent's drawer opens
  // over the list, takes the list's. Set while rendering, so nothing of this render is used.
  if (shown.key !== key) setShown({ key, filters: kept.get(key) ?? shown.filters })
  useEffect(() => {
    kept.set(shown.key, shown.filters)
  }, [shown])
  const change = useCallback((next: Partial<DownloadsFilters>) => setShown((current) => ({ ...current, filters: { ...current.filters, ...next } })), [])
  return [shown.filters, change]
}

/** Forgets every entry's filters (tests start from none). */
export function forgetDownloadsFilters(): void {
  kept.clear()
}
