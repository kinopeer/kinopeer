import { TITLE_FRESH_MS, TmdbKeyError, browseRowKey, discoverTitles, type Title } from '../api/tmdb'
import { useLastAnswer } from '../lib/useLastAnswer'
import { useRequest } from '../lib/useRequest'
import { browseRowQueries, type BrowseRowQuery } from '../search/browseRows'

interface BrowseRow {
  key: BrowseRowQuery['key']
  type: BrowseRowQuery['type']
  /** The page's last answer for the row, however old; undefined while it has none. */
  titles?: Title[]
  /** Why asking for it failed, if it did; `titles` are then from before. */
  error?: unknown
  loading: boolean
  retry: () => void
}

function useBrowseRow(key: BrowseRow['key'], type: BrowseRow['type'], language: string, wanted: boolean): BrowseRow {
  const sharedKey = browseRowKey(key, language)
  const { error, loading, retry } = useRequest(
    wanted ? sharedKey : null,
    async (signal) => {
      const { params } = browseRowQueries(new Date()).find((query) => query.key === key)!
      return (await discoverTitles(type, params, { language, signal })).titles
    },
    { freshFor: TITLE_FRESH_MS },
  )
  return { key, type, titles: useLastAnswer<Title[]>(sharedKey), error, loading, retry }
}

export interface BrowseRows {
  /** The rows with titles, in their order: an empty one is left out, and one that failed with none from before. */
  rows: { key: BrowseRow['key']; titles: Title[] }[]
  /** Why there's nothing to show, or nothing newer: a wrong key, or no row shown that didn't fail. */
  error?: unknown
  loading: boolean
  retry: () => void
}

/**
 * The rows Search shows before a search, of the type picked; asked for only while `wanted`. Each is
 * shared on the page for an hour under a key of its own, so Back shows them at once and the scroll comes
 * back over them (#897), and one that failed is asked for again without the others. One that's asked for
 * again shows as it was until its answer comes. They wait for a row the page has nothing of yet, so none
 * comes in over the others once they show.
 */
export function useBrowseRows(type: 'all' | BrowseRow['type'], language: string, wanted: boolean): BrowseRows {
  const all = [
    useBrowseRow('newOnDigital', 'movie', language, wanted),
    useBrowseRow('newEpisodes', 'tv', language, wanted),
    useBrowseRow('bestOfYear', 'movie', language, wanted),
  ]
  const ofType = all.filter((row) => type === 'all' || row.type === type)
  const loading = ofType.some((row) => row.loading && row.titles === undefined)
  const shown = ofType.flatMap(({ key, titles = [], error }) => (titles.length > 0 ? [{ key, titles, error }] : []))
  // A wrong key fails every row, so any row's shows the key screen.
  const keyError = all.find((row) => row.error instanceof TmdbKeyError)?.error
  const failure = !loading && shown.every((row) => row.error !== undefined) ? ofType.find((row) => row.error !== undefined)?.error : undefined
  return { rows: shown, error: keyError ?? failure, loading, retry: () => all.forEach((row) => row.retry()) }
}
