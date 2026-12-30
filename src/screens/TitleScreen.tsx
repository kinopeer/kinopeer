import type { TFunction } from 'i18next'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useMatch, useNavigate, useParams } from 'react-router'
import { TmdbError, posterUrl, toTitle } from '../api/tmdb'
import { Badge } from '../components/Badge'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { PageBar } from '../components/PageBar'
import { Poster } from '../components/Poster'
import { isDeepLink, replacedState } from '../lib/deepLink'
import { useFormatters, type Formatters } from '../lib/format'
import { useIsDesktop } from '../lib/useIsDesktop'
import { useScrollRestoration } from '../lib/useScrollRestoration'
import type { TitleDetails as Details } from '../releases/releaseQuery'
import { useTmdbLanguage } from '../settings/settings'
import { downloadsMark } from '../torrents/titleDownloads'
import { useTitleTorrents } from '../torrents/useTitleMatches'
import { useMainData } from '../torrents/useMainData'
import { inDownloadsText } from './inDownloadsText'
import { ReleasesScreen } from './ReleasesScreen'
import { TmdbFailedState } from './TmdbFailedState'
import { TitleDownloads } from './TitleDownloads'
import { TitleOverview } from './TitleOverview'
import { TitleRelated } from './TitleRelated'
import { TitleReleases } from './TitleReleases'
import { useTitleDetails } from './useTitleDetails'
import { startLine, startPosterUrl, type TitleLocationState } from './titleStart'
import './TitleScreen.css'

function year(date: string | null | undefined): string | undefined {
  return date ? date.slice(0, 4) : undefined
}

/** "2024 · 2h 46m" for a movie, "2022–2025 · 2 seasons · 24 episodes" for a series. */
function metaLine(t: TFunction, format: Formatters, details: Details): string {
  if (details.type === 'movie') {
    return [year(details.release_date), details.runtime ? format.duration(details.runtime * 60) : undefined]
      .filter(Boolean)
      .join(' · ')
  }
  const from = year(details.first_air_date)
  const to = year(details.last_air_date)
  const years = !from
    ? undefined
    : details.in_production
      ? t('title.yearsOngoing', { from })
      : to && to !== from
        ? `${from}–${to}`
        : from
  return [
    years,
    details.number_of_seasons ? t('title.seasons', { count: details.number_of_seasons }) : undefined,
    details.number_of_episodes ? t('title.episodes', { count: details.number_of_episodes }) : undefined,
  ]
    .filter(Boolean)
    .join(' · ')
}

export const TITLE_PATH = '/title/:type/:id'
export const RELEASES_PATH = `${TITLE_PATH}/releases`

export interface TitleScreenProps {
  /** qBittorrent rejected the session cookie (expired or signed out elsewhere). */
  onSessionLost: () => void
}

/**
 * The title's routes. On a phone its releases are a screen of their own; on desktop they're on the
 * title page, under the hero, and the releases path opens it with them searched.
 */
export function TitleRoute({ onSessionLost }: TitleScreenProps) {
  const desktop = useIsDesktop()
  const releases = useMatch(RELEASES_PATH) !== null
  return releases && !desktop ? <ReleasesScreen /> : <TitleScreen onSessionLost={onSessionLost} />
}

export function TitleScreen({ onSessionLost }: TitleScreenProps) {
  const { t, i18n } = useTranslation()
  const format = useFormatters()
  const navigate = useNavigate()
  const location = useLocation()
  const params = useParams()
  const type = params.type === 'movie' || params.type === 'tv' ? params.type : undefined
  const id = Number(params.id)
  const valid = type !== undefined && Number.isInteger(id) && id > 0
  const language = useTmdbLanguage()
  const desktop = useIsDesktop()
  // On desktop the releases path is the title page with its releases searched.
  const searched = useMatch(RELEASES_PATH) !== null && desktop
  const releasesRef = useRef<HTMLElement>(null)
  const downloadsRef = useRef<HTMLElement>(null)

  // The title's torrents. While qBittorrent doesn't answer, the last known ones stay.
  const { data } = useMainData(onSessionLost)
  const torrents = useMemo(() => (data ? Object.values(data.torrents) : []), [data])
  const downloads = useTitleTorrents(torrents, type ?? 'movie', valid ? id : 0)

  const request = useTitleDetails(valid ? type : undefined, id, language)
  // Before the jump to the releases below, which has the last word at their address.
  useScrollRestoration(request.data !== undefined)

  // Opened from inside the app: go back. Opened from a shared link: there's nothing to go back to.
  const deepLink = isDeepLink(location)
  const state = location.state as TitleLocationState | null
  const goBack = () => (deepLink ? navigate('/search') : navigate(-1))

  const scrollTo = (section: HTMLElement | null, behavior: ScrollBehavior = 'smooth') =>
    section?.scrollIntoView?.({
      block: 'start',
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : behavior,
    })
  const scrollToReleases = (behavior?: ScrollBehavior) => scrollTo(releasesRef.current, behavior)
  const hasDetails = request.data !== undefined
  // The page opened at the releases' address (a link, a reload, Back to it), so it starts at them.
  const [openedAtReleases] = useState(searched)
  const jumpToReleases = useRef(openedAtReleases)
  // The releases appear once searched: show them. From the button, the page scrolls down to them.
  // Opened at their address, it jumps there before it's painted: the user hasn't seen the hero, so
  // there's nothing to scroll from, and a smooth scroll while the page is still loading is fragile
  // (layout shifts from fonts and images, and the browser's own scrolling on load, cut it short).
  useLayoutEffect(() => {
    if (!searched || !hasDetails) return
    const instant = jumpToReleases.current
    jumpToReleases.current = false
    scrollToReleases(instant ? 'auto' : 'smooth')
  }, [searched, hasDetails])

  const findReleases = () => {
    if (!desktop) return navigate(`/title/${type}/${id}/releases`)
    if (searched) return scrollToReleases()
    // The releases are part of the page, so Back still leaves it rather than hiding them.
    navigate(`/title/${type}/${id}/releases`, { replace: true, state: replacedState(location) })
  }

  const details = request.data
  // Until TMDB answers, what the link that opened the page knew of the title (#900); nothing for an
  // address opened by itself, nor, unless TMDB fails, at the releases' address, where the page goes
  // down to them once they're there: a start would be shown only to be taken away.
  const title = details ? toTitle(details, details.type) : openedAtReleases && !request.error ? undefined : state?.start
  const backButton = desktop ? (
    <Button variant="ghost" size="sm" icon="chevron-left" className="title-dback" onClick={goBack}>
      {t('common.back')}
    </Button>
  ) : (
    <PageBar name={title?.title} onBack={goBack} />
  )

  const notFound = !valid || (request.error instanceof TmdbError && request.error.status === 404)
  // With a start, the page stays and says under it why the rest didn't come.
  const failed = request.error !== undefined && <TmdbFailedState error={request.error} onRetry={request.retry} />
  if (notFound || (failed && !title)) {
    return (
      <main className="title title-message">
        {backButton}
        {notFound ? (
          <EmptyState
            icon="film"
            tone="muted"
            title={t('title.notFoundTitle')}
            actionLabel={t('title.backToSearch')}
            onAction={() => navigate('/search')}
          >
            {t('title.notFoundBody')}
          </EmptyState>
        ) : (
          failed
        )}
      </main>
    )
  }

  if (!title && desktop) {
    return (
      <main className="title title-desktop" aria-busy="true">
        <div className="title-dhero">
          {backButton}
          <div className="title-dhead" role="status">
            <span className="sr-only">{t('title.loading')}</span>
            <div className="ks-skel title-dposter title-skel-poster" aria-hidden="true" />
            <div className="title-dtext" aria-hidden="true">
              <div className="ks-skel" style={{ height: 46, width: '60%' }} />
              <div className="ks-skel" style={{ height: 16, width: '40%' }} />
              <div className="ks-skel" style={{ height: 52, width: '80%' }} />
            </div>
          </div>
        </div>
      </main>
    )
  }

  if (!title) {
    return (
      <main className="title" aria-busy="true">
        {backButton}
        <div className="title-hero" />
        <div className="title-body" role="status">
          <span className="sr-only">{t('title.loading')}</span>
          <div className="title-head" aria-hidden="true">
            <div className="ks-skel title-poster title-skel-poster" />
            <div className="title-head-text">
              <div className="ks-skel" style={{ height: 24, width: '80%' }} />
              <div className="ks-skel" style={{ height: 14, width: '50%' }} />
            </div>
          </div>
        </div>
      </main>
    )
  }

  const originalName = title.originalTitle
  const originalLine = originalName && originalName !== title.title && (
    <p className={desktop ? 't-label c2' : 't-cap c2'} lang={details?.original_language}>
      {originalName}
    </p>
  )
  const line = details ? metaLine(t, format, details) : startLine(t, title)
  const posterSize = desktop ? 'w500' : 'w342'
  const poster = posterUrl(title.posterPath, posterSize)
  // The poster the link showed, already loaded, is under the page's own until that one is in.
  const startPoster = poster && startPosterUrl(state, posterSize)
  const under = startPoster
    ? // Placed as the header's art is (`.title-hero-art`, `.title-dhero-art`); the poster's frame has the image's own shape.
      { backgroundImage: `url("${startPoster}")`, backgroundSize: 'cover', backgroundPosition: desktop ? '50% 0' : '50% 50%' }
    : undefined
  // Says at the top that the title is in Downloads and takes the page down to its block, at the
  // page's end. It sits above the name out of the flow, so it pushes nothing as the torrents come
  // (#394).
  const mark = downloadsMark(downloads)
  const inDownloads = mark && (
    <button type="button" className="title-in-dl" onClick={() => scrollTo(downloadsRef.current)}>
      <Badge kind="coverage" icon="check" opaque>
        {inDownloadsText(t, format, mark)}
      </Badge>
    </button>
  )
  // Its section is there from the start, empty while the page and the row above load, so the badge always has
  // the place to take the page to.
  const titleDownloads = (settled: boolean) => <TitleDownloads torrents={downloads} sectionRef={downloadsRef} waiting={!settled} />
  const related = details ? (
    <TitleRelated type={details.type} id={details.id} language={language} after={titleDownloads} />
  ) : (
    <>
      {failed}
      {titleDownloads(!!failed)}
    </>
  )
  // What the link didn't know keeps its room, a skeleton, until TMDB answers.
  const waiting = !details && !failed
  const rating =
    title.rating === undefined ? (
      waiting && <div className="ks-skel title-skel-rating" aria-hidden="true" />
    ) : (
      title.rating > 0 && (
        <p className="t-label title-rating">
          <Icon name="star" size={16} filled className="title-star" />
          <span className="sr-only">{t('title.rating')}</span>
          <span className="ks-num">{title.rating.toLocaleString(i18n.language, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}</span>
          <span className="t-cap c2">{t('common.tmdb')}</span>
        </p>
      )
    )
  const genres = !details ? (
    waiting && <div className="ks-skel title-skel-genres" aria-hidden="true" />
  ) : (
    details.genres.length > 0 && (
      <ul className="title-genres">
        {details.genres.map((genre) => (
          <li key={genre.id}>
            <Badge>{genre.name}</Badge>
          </li>
        ))}
      </ul>
    )
  )
  const overviewSkeleton = waiting && title.overview === undefined && (
    <div className="title-skel-overview" aria-hidden="true">
      {[1, 2, 3, 4].map((row) => (
        <div key={row} className="ks-skel" />
      ))}
    </div>
  )
  // Last in the page, so nothing before it is made anew as it goes: a press on Back meanwhile isn't lost.
  const loading = waiting && (
    <span className="sr-only" role="status">
      {t('title.loading')}
    </span>
  )

  if (desktop) {
    return (
      <main className="title title-desktop" aria-busy={waiting}>
        <div className="title-dhero">
          <div className="ks-hero title-dhero-backdrop" aria-hidden="true">
            {poster && <img src={poster} alt="" className="ks-hero-art title-dhero-art" style={under} />}
            <div className="title-hero-fade" />
          </div>
          {backButton}
          <div className="title-dhead">
            <Poster src={poster} className="title-dposter" style={under} />
            <div className="title-dtext">
              {inDownloads}
              <h1 className="t-display title-dname">{title.title}</h1>
              <div className="title-dmeta">
                {originalLine}
                <p className="t-label c2 ks-num">{line}</p>
                {rating}
                {genres}
              </div>
              {title.overview && <TitleOverview key={`${type}:${id}`} text={title.overview} />}
              {overviewSkeleton}
              {!failed && (
                <div className="title-dactions">
                  {/* Pressed before the details are in, it waits for them: the search needs the original name. */}
                  <Button size="lg" icon={searched ? 'arrow-down' : 'search'} loading={searched && !details} onClick={findReleases}>
                    {t('title.findReleases')}
                  </Button>
                  {type === 'tv' && <p className="t-cap c2 title-dhint">{t('title.seriesHint')}</p>}
                </div>
              )}
            </div>
          </div>
        </div>
        {details && searched && <TitleReleases details={details} sectionRef={releasesRef} />}
        {/* "In downloads" last, under the row once it has settled, so neither pushes the other (#394). */}
        {related}
        {loading}
      </main>
    )
  }

  return (
    <main className="title" aria-busy={waiting}>
      {backButton}
      <div className="ks-hero title-hero" aria-hidden="true">
        {poster && <img src={poster} alt="" className="ks-hero-art title-hero-art" style={under} />}
        <div className="title-hero-fade" />
      </div>
      <div className="title-body">
        <div className="title-head">
          <Poster src={poster} className="title-poster" style={under} />
          <div className="title-head-text">
            {inDownloads}
            <h1 className="t-h2 title-name">{title.title}</h1>
            {originalLine}
            <p className="t-cap c2 ks-num">{line}</p>
            {rating}
          </div>
        </div>

        {genres}

        {(title.overview || overviewSkeleton) && (
          <section className="title-overview" aria-labelledby="title-overview">
            <h2 id="title-overview" className="t-h3">
              {t('title.overview')}
            </h2>
            {overviewSkeleton || <p className="t-body c2">{title.overview}</p>}
          </section>
        )}
        {type === 'tv' && !overviewSkeleton && !failed && <Banner tone="info">{t('title.seriesHint')}</Banner>}
        {/* "In downloads" last, under the row once it has settled, so neither pushes the other (#394). */}
        {related}
      </div>
      {/* The releases need the details too. */}
      {!failed && (
        <div className="title-actions">
          <Button size="lg" icon="search" block onClick={findReleases}>
            {t('title.findReleases')}
          </Button>
        </div>
      )}
      {loading}
    </main>
  )
}
