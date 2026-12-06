import { useEffect, useRef } from 'react'
import { captureUsage } from './usage'

/**
 * Captures a `search_submitted` each time Search's query, once the typing pauses, goes as a new one
 * (`term`: the debounced query, year and type, null while nothing is searched), with the type and
 * whether a year narrows it, never the query or the year: a type picked counts too, as most people
 * type first and pick a type after. A query the
 * screen opens with (Back to Search, a reload, a link) was searched before and counts no second time;
 * the same query typed again after it was cleared counts.
 */
export function useSearchSubmits(term: string | null, type: 'all' | 'movie' | 'tv', withYear: boolean): void {
  const last = useRef(term)
  useEffect(() => {
    if (term === last.current) return
    last.current = term
    if (term !== null) captureUsage('search_submitted', { type, with_year: withYear })
  }, [term, type, withYear])
}
