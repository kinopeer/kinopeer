import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import {
  TmdbKeyError,
  TmdbKeyReadError,
  posterUrl,
  searchTitles,
  type MediaType,
} from '../api/tmdb'
import { unreachable } from '../api/qbittorrent'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { IconButton } from '../components/IconButton'
import { Input } from '../components/Input'
import { PosterCard, PosterCardSkeleton } from '../components/PosterCard'
import { cx } from '../lib/cx'
import { useDebouncedValue } from '../lib/useDebouncedValue'
import { useIsDesktop } from '../lib/useIsDesktop'
import { unreachableText, useMayOpenAgain } from '../lib/unreachable'
import { useScrollRestoration } from '../lib/useScrollRestoration'
import { loadPastTheShell } from '../pwa/proxySignIn'
import { isYearOutOfRange, parseYear } from '../search/year'
import { useSearchSubmits } from '../telemetry/useSearchSubmits'
import { useTmdbLanguage } from '../settings/settings'
import { titleKey } from '../torrents/titleDownloads'
import { useTitlesInDownloads } from '../torrents/useTitlesInDownloads'
import { InDownloadsMark } from './InDownloadsMark'
import { PosterRow } from './PosterRow'
import { TmdbFailedState } from './TmdbFailedState'
import './SearchScreen.css'
import { titleState } from './titleStart'
import { titleSubtitle } from './titleSubtitle'
import { useBrowseRows } from './useBrowseRows'
import { useSearchResults } from './useSearchResults'
import { SEARCH_FIELD_ID, usesCommandKey } from './useSearchShortcut'

type TypeFilter = 'all' | MediaType

const TYPE_FILTERS = [
  { value: 'all', label: 'common.all' },
  { value: 'movie', label: 'types.movie' },
  { value: 'tv', label: 'types.tv' },
] as const

/** Wait this long after the last keystroke before searching. */
export const SEARCH_DEBOUNCE_MS = 350

function parseType(value: string | null): TypeFilter {
  return value === 'movie' || value === 'tv' ? value : 'all'
}

export function SearchScreen() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const type = parseType(params.get('type'))
  const yearText = params.get('year') ?? ''
  const language = useTmdbLanguage()
  // The shortcut is the desktop layout's alone (useSearchShortcut, in the sidebar).
  const isDesktop = useIsDesktop()

  const term = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS)
  const year = parseYear(useDebouncedValue(yearText, SEARCH_DEBOUNCE_MS))
  const searching = query.trim().length > 0
  // A type searches TMDB for that type alone, so its count and its pages are of that type.
  const searchType = type === 'all' ? undefined : type
  const search = useSearchResults(searching && term ? `${language}|${term}|${year}` : null, type, (page, signal) =>
    searchTitles(term, { language, signal, year, page, type: searchType }),
  )
  // Counted in usage statistics as the search goes: by the query, the year and the type, not the language.
  useSearchSubmits(searching && term ? `${term}|${year}|${type}` : null, type, year !== undefined)
  const browse = useBrowseRows(type, language, !searching)
  // Which of the titles shown are in downloads, from what's known without a poll or a lookup.
  const inDownloads = useTitlesInDownloads()

  // Kept in the URL so going back to search restores the query and filter.
  const update = (changes: { q?: string; type?: TypeFilter; year?: string }) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value && value !== 'all') next.set(key, value)
      else next.delete(key)
    }
    setParams(next, { replace: true })
  }

  const results = search.results?.titles ?? []
  const request = searching ? search : browse
  // A wrong key found by a next page shows the key screen too: Try again under the results would only fail again.
  // So does a key the WebUI build couldn't read from qBittorrent, which names qBittorrent and brings back its login.
  const moreKeyError =
    search.moreError instanceof TmdbKeyError || (__WEBUI__ && search.moreError instanceof TmdbKeyReadError)
      ? search.moreError
      : undefined
  // Whether Kinopeer's server didn't answer for the next page (#553): `qbittorrent` here is TMDB.
  const moreWho = unreachable(search.moreError)
  const moreKinopeer = unreachableText(moreWho)
  const moreOpenAgain = useMayOpenAgain(moreWho)
  const error = request.error ?? moreKeyError
  // Between a keystroke and the debounced request there's nothing to show for the new query yet.
  const loading = request.loading || (searching && (term !== query.trim() || year !== parseYear(yearText)))
  // Back from a title or the Search tab: after a reload the browse rows load again (so do search results that
  // weren't kept), so the browser can't bring the scroll back itself.
  useScrollRestoration(!loading, '/search')

  return (
    <main className="search status-strip">
      <header className="search-head">
        <h1 className="t-h1 search-title">{t('nav.search')}</h1>
        {/* Pinned under the status bar's strip, while the title scrolls away. */}
        <div className="search-bar">
          <div className="search-field">
            <Input
              id={SEARCH_FIELD_ID}
              aria-keyshortcuts={isDesktop ? (usesCommandKey() ? 'Meta+K' : 'Control+K') : undefined}
              icon="search"
              type="search"
              aria-label={t('nav.search')}
              placeholder={t('search.placeholder')}
              value={query}
              // An emptied query starts over, as the clear button does.
              onChange={(event) => update({ q: event.target.value, ...(event.target.value.trim() ? {} : { year: '' }) })}
              enterKeyHint="search"
              autoComplete="off"
            />
            {query ? (
              <IconButton
                icon="close"
                label={t('search.clear')}
                iconSize={18}
                className="search-clear"
                onClick={() => update({ q: '', year: '' })}
              />
            ) : (
              isDesktop && (
                <kbd className="search-shortcut" aria-hidden="true">
                  {t(usesCommandKey() ? 'search.shortcutMac' : 'search.shortcut')}
                </kbd>
              )
            )}
          </div>
          <div className="search-filters">
            <div className="ks-tabs search-types" role="group" aria-label={t('common.type')}>
              {TYPE_FILTERS.map((filter) => (
                <button
                  key={filter.value}
                  type="button"
                  className={cx(type === filter.value && 'is-on')}
                  aria-pressed={type === filter.value}
                  onClick={() => update({ type: filter.value })}
                >
                  {t(filter.label)}
                </button>
              ))}
            </div>
            {/* The browse rows are what's popular now, so the year only filters a search. */}
            {searching && (
              // A label around the field makes the whole height of the tabs' row its touch target.
              <label className="search-year">
                <Input
                  aria-label={t('search.yearLabel')}
                  placeholder={t('search.year')}
                  value={yearText}
                  error={isYearOutOfRange(yearText)}
                  onChange={(event) => update({ year: event.target.value.replace(/\D/g, '').slice(0, 4) })}
                  inputMode="numeric"
                  enterKeyHint="search"
                  autoComplete="off"
                />
              </label>
            )}
          </div>
        </div>
      </header>

      <section className="search-body" aria-busy={loading}>
        {error ? (
          // A next page whose key the WebUI build couldn't read is tried again by Show more: the first page is
          // kept, so retry would ask nothing. A key error's state has no Try again.
          <TmdbFailedState error={error} onRetry={__WEBUI__ && error === moreKeyError ? search.showMore : request.retry} />
        ) : loading ? (
          <div className="ks-poster-grid" role="status">
            <span className="sr-only">{t('search.loading')}</span>
            {Array.from({ length: 6 }, (_, index) => (
              <PosterCardSkeleton key={index} />
            ))}
          </div>
        ) : searching ? (
          results.length > 0 ? (
            <>
              <p className="t-cap c3 ks-num search-count">
                {t('search.results', { count: search.results!.totalResults })}
              </p>
              <ul className="ks-poster-grid">
                {results.map((title) => {
                  const mark = inDownloads.get(titleKey(title.type, title.id))
                  return (
                    <li key={`${title.type}-${title.id}`}>
                      <PosterCard
                        title={title.title}
                        subtitle={titleSubtitle(t, title)}
                        posterUrl={posterUrl(title.posterPath, 'w342')}
                        to={`/title/${title.type}/${title.id}`}
                        state={titleState(title, 'w342')}
                        overlay={mark && <InDownloadsMark mark={mark} />}
                      />
                    </li>
                  )
                })}
              </ul>
              {search.hasMore &&
                (search.moreError !== undefined ? (
                  <Banner
                    tone="error"
                    title={t(moreKinopeer ? 'search.moreErrorTitle' : 'search.errorTitle')}
                    actionLabel={t('common.retry')}
                    onAction={search.showMore}
                    secondaryActionLabel={moreOpenAgain ? t('common.openAgain') : undefined}
                    onSecondaryAction={() => loadPastTheShell()}
                  >
                    {moreKinopeer ? t('connect.unreachableBody', { context: moreOpenAgain ? 'openAgain' : moreKinopeer }) : t('search.errorBody')}
                  </Banner>
                ) : (
                  <Button
                    variant="secondary"
                    className="search-more"
                    loading={search.loadingMore}
                    disabled={search.loadingMore}
                    onClick={search.showMore}
                  >
                    {t('search.showMore')}
                  </Button>
                ))}
            </>
          ) : (
            <EmptyState
              icon="search"
              tone="muted"
              title={t('search.noResultsTitle', { query: query.trim() })}
              actionLabel={t(year === undefined ? 'search.clear' : 'search.clearYear')}
              onAction={() => update(year === undefined ? { q: '', year: '' } : { year: '' })}
            >
              {year === undefined ? t('search.noResultsBody') : t('search.noResultsYearBody', { year })}
            </EmptyState>
          )
        ) : browse.rows.length === 0 ? (
          <EmptyState
            icon="search"
            tone="muted"
            title={t('search.browseEmptyTitle')}
            actionLabel={t('common.retry')}
            onAction={request.retry}
          >
            {t('search.browseEmptyBody')}
          </EmptyState>
        ) : (
          browse.rows.map((row) => (
            <PosterRow
              key={row.key}
              id={`search-row-${row.key}`}
              heading={t(`search.${row.key}`)}
              titles={row.titles}
              inDownloads={inDownloads}
            />
          ))
        )}
      </section>
    </main>
  )
}
