import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router'
import { failureOf, type ConnectionFailure } from '../api/connectionFailure'
import { unreachable, type Torrent, type Unreachable } from '../api/qbittorrent'
import { ProwlarrKeyReadError, ProwlarrSetupError, getFailingIndexers, searchReleases, type Release } from '../api/prowlarr'
import { clickedOrder, cycledOrder, reversedOrder, usualOrder } from '../logic/sortOrder'
import { TITLE_FRESH_MS, titleDetailsKey } from '../api/tmdb'
import { isDeepLink, type DeepLinkState } from '../lib/deepLink'
import { useRequest } from '../lib/useRequest'
import {
  NOT_STATED,
  NO_FILTERS,
  NO_REMEMBERED_FILTERS,
  RELEASES_USUALLY_DESCENDING,
  SORT_KEYS,
  filterCounts,
  filterPicks,
  filterReleases,
  presentValues,
  remember,
  split,
  startingFilters,
  toggle,
  type AudioFilter,
  type FilterCounts,
  type Filters,
  type PresentValues,
  type ReleaseRow,
  type RememberedFilters,
  type ResolutionFilter,
  type Sort,
  type SortKey,
  type SourceFilter,
} from '../releases/filterReleases'
import { parseRelease } from '../releases/parseRelease'
import { sourceName } from '../releases/qualityBadges'
import { mergeReleases } from '../releases/mergeReleases'
import { ENGLISH, needsEnglishTitle, releaseQueries, releaseQuery, type TitleDetails } from '../releases/releaseQuery'
import { useSettings } from '../settings/settings'
import { heldIds, sameIds, torrentId } from '../torrents/sameTorrent'
import { useLastTorrents } from '../torrents/useMainData'
import { resultBucket } from '../logic/usageEvents'
import { unreachableText } from '../lib/unreachable'
import { captureUsage } from '../telemetry/usage'
import { screenMeasurer } from '../telemetry/tracing'
import type { MeasurementValues } from '../logic/tracingMeasurements'
import { loadTitleDetails } from './useTitleDetails'

export const AUDIO_LABEL = {
  dub: 'releases.audioDub',
  mvo: 'releases.audioMvo',
  avo2: 'releases.audioAvo2',
  avo1: 'releases.audioAvo1',
  orig: 'releases.audioOrig',
  none: 'releases.audioNotStated',
  subs: 'releases.audioSubs',
} as const

export const SORT_LABEL = { seeds: 'fields.seeds', size: 'fields.size', date: 'fields.date' } as const

/** The address's parameter that holds a query the user edited (#582). */
export const QUERY_PARAM = 'q'

/** A picked filter value, shown as a removable chip. */
export interface ActiveFilter {
  key: string
  label: string
  /** The filters without this value. */
  remove: Partial<Filters>
}

/**
 * 'setup': the server has no address or key for Prowlarr; 'rejected': Prowlarr rejected the server's
 * key; 'error': Prowlarr or Kinopeer's server didn't answer (`unreachable` says which), something in
 * front of the server answering for it (a proxy's error page on a long search) among them.
 */
export type ReleasesStatus = 'loading' | 'setup' | 'rejected' | 'error' | 'none' | 'ready'

export interface Releases {
  status: ReleasesStatus
  /** With `error`: why Prowlarr didn't answer, where the server could tell (#508). */
  failure?: ConnectionFailure
  /** With `error`: who didn't answer, Kinopeer's server or Prowlarr behind it (`qbittorrent`, #566). */
  unreachable?: Unreachable
  /** With `error`, in the WebUI build: qBittorrent didn't give Prowlarr's address and key (`ProwlarrKeyReadError`). */
  unread?: boolean
  retry: () => void
  /** The query the field shows: the one edited, else the one Kinopeer builds from the title. */
  query: string
  /** Whether the search goes by a query the user edited, kept in the address. */
  edited: boolean
  /** Searches by the text given; the built query, or nothing, goes back to it. */
  searchBy: (text: string) => void
  /** Goes back to the query Kinopeer builds. */
  resetQuery: () => void
  /** Names of the indexers that didn't answer this search, so their releases are missing. */
  failing: string[]
  /** Every release found. */
  rows: ReleaseRow[]
  /** The releases the filters let through, sorted. */
  visible: ReleaseRow[]
  present: PresentValues
  /** How many releases each filter value would leave, the other filters as they are (#583). */
  counts: FilterCounts
  filters: Filters
  updateFilters: (change: Partial<Filters>) => void
  clearFilters: () => void
  active: ActiveFilter[]
  /** Remembered filters this search doesn't apply, because no release (or none together) meets them. */
  aside: RememberedFilters
  /** Forgets the remembered filters this search doesn't apply. */
  forgetAside: () => void
  sort: Sort
  /** A pick of a sort beside the list: that sort in its usual direction, the current one included. */
  pickSort: (key: SortKey) => void
  /** A click on a sort's column: the current sort reversed, another in its usual direction. */
  clickSort: (key: SortKey) => void
  /** The direction button: the same sort the other way. */
  reverseSort: () => void
  /** The phone's sort chip: the current sort the other way, then the next sort in its usual direction. */
  cycleSort: () => void
  /** Filter values as the screens show them: resolutions and sources as named, but Not stated. */
  resolutionLabel: (value: ResolutionFilter) => string
  audioLabel: (value: AudioFilter) => string
  sourceLabel: (value: SourceFilter) => string
  /**
   * A filter's label as an option in its own group, under the filter's name: Not stated says just
   * that there, while chips and notes outside the group need the filter's name in it.
   */
  optionLabel: <T extends string>(label: (value: T) => string) => (value: T) => string
  /**
   * The torrent qBittorrent has for a release, by the release's info hash: its hash, for opening it
   * in place of adding the release again. Undefined for a release it doesn't have, or one whose
   * indexer gives no hash.
   */
  inDownloads: (row: ReleaseRow) => string | undefined
  /** The release whose add sheet is open. */
  adding?: ReleaseRow
  setAdding: (row: ReleaseRow | undefined) => void
}

interface Found {
  releases: Release[]
  /** performance.now() when the search started. */
  started: number
  /** Sets speed metrics on the screen the search started on, while its transaction is open (#646). */
  measure: (values: MeasurementValues) => void
}

async function find(queries: string[], signal: AbortSignal): Promise<Found> {
  const started = performance.now()
  const measure = screenMeasurer()
  // No category filter: some indexers file every release under "Other". The searches go at once, and
  // one that fails fails them all, so the list is never part of what was asked for without saying so.
  const lists = await Promise.all(queries.map((query) => searchReleases(query, { signal })))
  const releases = mergeReleases(lists)
  // How long it took and how many indexers its releases came from: numbers only, never a name.
  measure({ search: performance.now() - started, indexers_with_results: new Set(releases.map((release) => release.indexer)).size })
  return { releases, started, measure }
}

/**
 * Searches Prowlarr for the title's releases once `details` is known and `enabled`, and keeps the
 * filters, the sort and the release being added: what the phone's releases screen and the desktop
 * title page share. The filters start from the ones picked last (`startingFilters`), and a pick is
 * remembered for the next title; the sort is remembered as it is.
 */
export function useReleases(details: TitleDetails | undefined, enabled = true): Releases {
  const { t } = useTranslation()
  const location = useLocation()
  // A query the user edited lives in the address, so Back to the screen and a reload keep it, and
  // another title, opened without it, starts from its own (#582). It's searched as written, alone.
  const [params, setParams] = useSearchParams()
  const edited = params.get(QUERY_PARAM)?.trim() || undefined
  const built = details ? releaseQuery(details) : ''
  // A title whose original name indexers don't list it by is searched by its English name too (#581):
  // its details in English, shared as the title page's are, so a page in English asks nothing more.
  const wantsEnglish = details !== undefined && enabled && !edited && needsEnglishTitle(details)
  const english = useRequest<TitleDetails>(
    wantsEnglish ? titleDetailsKey(details.type, details.id, ENGLISH) : null,
    (signal) => loadTitleDetails(details!.type, details!.id, ENGLISH, signal),
    { freshFor: TITLE_FRESH_MS },
  )
  // The search waits for the English name; without it (TMDB didn't answer) it goes by the original alone.
  const englishSettled = !wantsEnglish || english.data !== undefined || english.error !== undefined
  const queries = details && enabled && englishSettled ? (edited ? [edited] : releaseQueries(details, english.data)) : null
  // Try again after the English name failed asks for it again, and the search after it is a new one
  // (`tries`), so the last one's outcome doesn't show while it's on its way, even with the same queries.
  const [tries, setTries] = useState(0)
  const key = queries ? `${details!.type}|${tries}|${queries.join('|')}` : null
  const search = useRequest<Found>(key, (signal) => find(queries!, signal))
  // Prowlarr answers with what the working indexers found and says nothing about the rest, so once
  // the search answers, ask which failed since it started. The releases don't wait for it, and
  // without an answer there's just no note.
  const started = search.data?.started
  const failing = useRequest<string[]>(started === undefined ? null : `${key}|${started}`, (signal) =>
    getFailingIndexers(performance.now() - started!, signal),
  )

  const [settings, updateSettings] = useSettings()
  // Unset until the user changes a filter in this search; till then they follow the remembered ones.
  // Picks belong to the title, so they last through Try again and the English name's search.
  const title = details ? `${details.type}|${details.id}` : null
  const [picked, setPicked] = useState<{ key: string | null; filters: Filters }>()
  const [adding, setAdding] = useState<ReleaseRow>()

  const rows = useMemo<ReleaseRow[]>(
    () => (search.data?.releases ?? []).map((release) => ({ release, info: parseRelease(release.title) })),
    [search.data],
  )
  // Prowlarr dates an indexer's last failure from any client's query (Sonarr, Radarr, its own tests),
  // so an indexer whose releases are in these results did answer this search.
  const missing = useMemo(() => {
    const answered = new Set(rows.map((row) => row.release.indexer))
    return (failing.data ?? []).filter((name) => !answered.has(name))
  }, [failing.data, rows])

  // How many indexers failed during the search, once Prowlarr says, on the screen it started on (#646).
  const measure = search.data?.measure
  const failedCount = failing.data === undefined ? undefined : missing.length
  useEffect(() => {
    if (measure && failedCount !== undefined) measure({ indexers_failed: failedCount })
  }, [measure, failedCount])
  // Which releases qBittorrent has (#375), from the torrents the page has without starting the poll,
  // asked for once if it has none; worked out inside the subscription, so a poll that changes none
  // of them renders nothing. A hybrid torrent named by its v2 hash isn't found: qBittorrent knows it
  // by its v1 hash (sameTorrent.ts).
  const ids = useMemo(() => new Set(rows.flatMap((row) => torrentId(row.release.infoHash) ?? [])), [rows])
  const held = useLastTorrents(
    useCallback((torrents: Torrent[] | undefined) => heldIds(torrents, ids), [ids]),
    sameIds,
  )
  const present = useMemo(() => presentValues(rows), [rows])
  const { releaseFilters: remembered, releaseSort: sort } = settings
  // Picks from another title don't carry over.
  const own = picked?.key === title ? picked.filters : undefined
  // The starting filters are worked out only until the first pick, which every later pick builds on.
  const filters = useMemo(() => own ?? startingFilters(remembered, rows, present), [own, remembered, rows, present])
  const visible = useMemo(() => filterReleases(rows, filters, sort), [rows, filters, sort])
  const counts = useMemo(() => filterCounts(rows, filters), [rows, filters])
  const { applied, aside } = useMemo(() => split(remembered, filters), [remembered, filters])

  // Resolutions and sources show as named; Not stated says which filter, as AUDIO_LABEL.none does.
  const resolutionLabel = (value: ResolutionFilter) => (value === NOT_STATED ? t('releases.resolutionNotStated') : value)
  const audioLabel = (value: AudioFilter) => t(AUDIO_LABEL[value])
  const sourceLabel = (value: SourceFilter) => (value === NOT_STATED ? t('releases.sourceNotStated') : sourceName(t)(value))
  const optionLabel =
    <T extends string>(label: (value: T) => string) =>
    (value: T) =>
      value === NOT_STATED ? t('releases.notStated') : label(value)
  const active: ActiveFilter[] = [
    ...filters.resolution.map((value) => ({ key: `r-${value}`, label: resolutionLabel(value), remove: { resolution: toggle(filters.resolution, value) } })),
    ...filters.audio.map((value) => ({ key: `a-${value}`, label: audioLabel(value), remove: { audio: toggle(filters.audio, value) } })),
    ...filters.source.map((value) => ({ key: `s-${value}`, label: sourceLabel(value), remove: { source: toggle(filters.source, value) } })),
    ...filters.indexer.map((value) => ({ key: `i-${value}`, label: value, remove: { indexer: toggle(filters.indexer, value) } })),
    ...(filters.minSeeds
      ? [{ key: 'seeds', label: t('releases.seedsPlus', { count: filters.minSeeds }), remove: { minSeeds: 0 } }]
      : []),
  ]

  // In place of the address's entry, so Back leaves the releases rather than going through the queries,
  // saying whether it was opened from a link, which a replaced entry's key no longer says (as the title
  // page's Find releases does), and keeping the rest of the entry's state: on desktop the title page's
  // start (#900). The query already searched searches again once that search has
  // settled, since the address, and so the search's key, stays the same.
  const searchBy = (text: string) => {
    const query = text.trim()
    const wanted = query && query !== built ? query : undefined
    if (wanted === edited) {
      if (search.data || search.error) search.retry()
      return
    }
    const next = new URLSearchParams(params)
    if (wanted) next.set(QUERY_PARAM, wanted)
    else next.delete(QUERY_PARAM)
    setParams(next, { replace: true, state: { ...(location.state as DeepLinkState | null), deepLink: isDeepLink(location) } satisfies DeepLinkState })
  }

  const status: ReleasesStatus =
    search.error instanceof ProwlarrSetupError
      ? search.error.code === 'unauthorized'
        ? 'rejected'
        : 'setup'
      : search.error
        ? 'error'
        : !search.data
          ? 'loading'
          : rows.length
            ? 'ready'
            : 'none'

  // Counted in usage statistics once per answer, a Try again's too (what the effect follows changes
  // only with one): never the query, a release or an indexer.
  const answer = search.data ?? search.error
  const found = rows.length
  const isEdited = edited !== undefined
  useEffect(() => {
    // Loading exactly while there's no answer yet, a Try again's included.
    if (status === 'loading') return
    const outcome =
      status === 'ready'
        ? 'found'
        : status !== 'error'
          ? status
          : __WEBUI__ && answer instanceof ProwlarrKeyReadError
            ? 'unread'
            : unreachableText(unreachable(answer))
              ? 'unreachable'
              : 'error'
    captureUsage('releases_listed', {
      outcome,
      edited_query: isEdited,
      ...((status === 'ready' || status === 'none') && { results: resultBucket(found) }),
    })
  }, [answer, status, found, isEdited])

  // A pick that changes the filters or the sort is counted in usage statistics: each value picked or
  // cleared, an indexer only as one, never its name.
  const pick = (next: Filters) => {
    setPicked({ key: title, filters: next })
    for (const properties of filterPicks(filters, next)) captureUsage('releases_filtered', properties)
  }
  const setSort = (next: Sort) => {
    updateSettings({ releaseSort: next })
    if (next.key !== sort.key || next.descending !== sort.descending) captureUsage('releases_sorted', { sort: next.key, descending: next.descending })
  }

  return {
    status,
    failure: failureOf(search.error),
    unreachable: status === 'error' ? unreachable(search.error) : undefined,
    // Only the WebUI build reads Prowlarr's address and key from qBittorrent.
    ...(__WEBUI__ && { unread: search.error instanceof ProwlarrKeyReadError }),
    // Try again asks TMDB for the English name again when it failed, and searches with what comes.
    retry:
      english.error === undefined
        ? search.retry
        : () => {
            english.retry()
            setTries((count) => count + 1)
          },
    query: edited ?? built,
    edited: edited !== undefined,
    searchBy,
    resetQuery: () => searchBy(built),
    failing: missing,
    rows,
    visible,
    present,
    counts,
    filters,
    updateFilters: (change) => {
      pick({ ...filters, ...change })
      // The indexer isn't remembered: a pick of it alone leaves the settings as they are.
      if (Object.keys(change).some((name) => name !== 'indexer')) {
        updateSettings({ releaseFilters: remember(remembered, change, filters) })
      }
    },
    clearFilters: () => {
      pick(NO_FILTERS)
      updateSettings({ releaseFilters: NO_REMEMBERED_FILTERS })
    },
    active,
    aside,
    forgetAside: () => updateSettings({ releaseFilters: applied }),
    sort,
    pickSort: (sortKey) => setSort(usualOrder(sortKey, RELEASES_USUALLY_DESCENDING)),
    clickSort: (sortKey) => setSort(clickedOrder(sort, sortKey, RELEASES_USUALLY_DESCENDING)),
    reverseSort: () => setSort(reversedOrder(sort)),
    cycleSort: () => setSort(cycledOrder(sort, SORT_KEYS, RELEASES_USUALLY_DESCENDING)),
    resolutionLabel,
    audioLabel,
    sourceLabel,
    optionLabel,
    inDownloads: (row) => {
      // No release without an ID is held: '' isn't one.
      const id = torrentId(row.release.infoHash) ?? ''
      return held.has(id) ? id : undefined
    },
    adding,
    setAdding,
  }
}
