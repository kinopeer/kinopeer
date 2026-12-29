import { TITLE_FRESH_MS, TmdbKeyError, browseRowKey, discoverTitles, type Title } from '../api/tmdb'
import { useRequest } from '../lib/useRequest'
import { browseRowQueries, type BrowseRowQuery } from '../search/browseRows'

interface BrowseRow {
  key: BrowseRowQuery['key']
  type: BrowseRowQuery['type']
  titles?: Title[]
  error?: unknown
  loading: boolean
  retry: () => void
}

function useBrowseRow(key: BrowseRow['key'], type: BrowseRow['type'], language: string, wanted: boolean): BrowseRow {
  const { data, error, loading, retry } = useRequest(
    wanted ? browseRowKey(key, language) : null,
    async (signal) => {
      const { params } = browseRowQueries(new Date()).find((query) => query.key === key)!
      return (await discoverTitles(type, params, { language, signal })).titles
    },
    // A failure from before a search isn't the row's any more: it's asked for again.
    { freshFor: TITLE_FRESH_MS, forgetOnLeave: true },
  )
  return { key, type, titles: data, error, loading, retry }
}

export interface BrowseRows {
  /** The rows with titles, in their order: one that came back empty or failed is left out. */
  rows: { key: BrowseRow['key']; titles: Title[] }[]
  /** Why there's nothing to show: a wrong key, or no row of the type with titles, one of them failed. */
  error?: unknown
  loading: boolean
  /** Asks again for the rows with nothing to show: those with titles are fresh. */
  retry: () => void
}

/**
 * The rows Search shows before a search, of the type picked; asked for only while `wanted`. Each is
 * shared on the page for an hour under a key of its own, so Back shows them at once and the scroll comes
 * back over them (#897), and one that failed is asked for again without the others. They show together
 * once each has settled, so none comes in over the others.
 */
export function useBrowseRows(type: 'all' | BrowseRow['type'], language: string, wanted: boolean): BrowseRows {
  const all = [
    useBrowseRow('newOnDigital', 'movie', language, wanted),
    useBrowseRow('newEpisodes', 'tv', language, wanted),
    useBrowseRow('bestOfYear', 'movie', language, wanted),
  ]
  const ofType = all.filter((row) => type === 'all' || row.type === type)
  const loading = ofType.some((row) => row.loading)
  const shown = ofType.flatMap(({ key, titles = [] }) => (titles.length > 0 ? [{ key, titles }] : []))
  // A wrong key fails every row, so any row's shows the key screen.
  const keyError = all.find((row) => row.error instanceof TmdbKeyError)?.error
  const failure = !loading && shown.length === 0 ? ofType.find((row) => row.error !== undefined)?.error : undefined
  const retry = () => all.filter((row) => !row.titles?.length).forEach((row) => row.retry())
  return { rows: shown, error: keyError ?? failure, loading, retry }
}
