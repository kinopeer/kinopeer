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
 * Downloads' filters, kept for the history entry that shows them, so Downloads opened on it again by Back
 * or Forward has them back with the list and its scroll (#898). The tab's link opens a new entry, which
 * starts with none: a filter left on and forgotten makes the list look incomplete. While the screen stays
 * open, as under a torrent's drawer, an entry that comes under it takes what the list shows: on a phone
 * `App` opens the screen anew for each entry.
 */
export function useDownloadsFilters(): [DownloadsFilters, (change: Partial<DownloadsFilters>) => void] {
  const { key } = useLocation()
  const [filters, setFilters] = useState(() => kept.get(key) ?? NO_FILTERS)
  useEffect(() => {
    kept.set(key, filters)
  }, [key, filters])
  const change = useCallback((next: Partial<DownloadsFilters>) => setFilters((current) => ({ ...current, ...next })), [])
  return [filters, change]
}

/** Forgets every entry's filters (tests start from none). */
export function forgetDownloadsFilters(): void {
  kept.clear()
}
