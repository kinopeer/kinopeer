import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { matchPath, useLocation, useNavigate } from 'react-router'
import { getTorrentTrackers, type Torrent } from '../api/qbittorrent'
import { posterUrl } from '../api/tmdb'
import { Accordion } from '../components/Accordion'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { IconButton } from '../components/IconButton'
import { PageBar } from '../components/PageBar'
import { Poster } from '../components/Poster'
import { ProgressBar } from '../components/ProgressBar'
import { SheetPresence } from '../components/Sheet'
import { StatusChip } from '../components/StatusChip'
import { cx } from '../lib/cx'
import { useFormatters } from '../lib/format'
import { useIsDesktop } from '../lib/useIsDesktop'
import { useRequest } from '../lib/useRequest'
import { inIncompleteFolder } from '../torrents/folders'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { limitInMb, ownLimits } from '../torrents/speedLimits'
import { downloadStatus, isRunning } from '../torrents/status'
import { useTitleMatches } from '../torrents/useTitleMatches'
import { trackerHosts } from '../torrents/trackers'
import { temporaryFor } from '../torrents/deleteUnselected'
import { useMainData } from '../torrents/useMainData'
import { OfflineBanner } from './OfflineBanner'
import { TorrentActionsSheet } from './TorrentActionsSheet'
import { DownloadSettings } from './DownloadSettings'
import { useAutoManagement } from './useAutoManagement'
import { useChangeCategory } from './useChangeCategory'
import { useDeleteTorrents } from './useDeleteTorrents'
import { useMediaNames } from './useMediaNames'
import { useMoveTorrent } from './useMoveTorrent'
import { usePauseResume } from './usePauseResume'
import { useRecheck } from './useRecheck'
import { useSpeedLimits } from './useSpeedLimits'
import { useChangeTitle } from './useTitleChoice'
import { useTorrentAction } from './useTorrentAction'
import { useTorrentOverlay } from './useTorrentOverlay'
import { TorrentFiles } from './TorrentFiles'
import { UnreachableState } from './UnreachableState'
import './TorrentScreen.css'

export interface TorrentDetailsProps {
  /** The torrent's info hash. */
  hash: string
  /** qBittorrent rejected the session cookie (expired or signed out elsewhere). */
  onSessionLost?: () => void
  /**
   * Set in the desktop drawer: a Close button replaces Back and calls it, and the title is an h2
   * with `titleId`, so the drawer can be named by it. Unset, this is the phone's full screen.
   */
  onClose?: () => void
  titleId?: string
  /** After deleting the torrent, in place of going to Downloads. */
  onDeleted?: () => void
  /** The path of the page the drawer is over, when it isn't Downloads. */
  behind?: string
}

/** "12 (340)": connected, then in the swarm when a tracker reported it. */
function peerCount(connected: number, total: number | undefined): string {
  return total !== undefined && total >= 0 ? `${connected} (${total})` : String(connected)
}

/**
 * What Kinopeer shows about a torrent: status and progress, pause, resume and delete (recheck and
 * reannounce in its More menu), the title (fixing a match in the More menu, which has a dot when
 * none was found), its download settings
 * (the category, automatic management, sequential download, first and last pieces first), details and files. A
 * screen of its own on a phone, the content of the details drawer on desktop.
 */
export function TorrentDetails({ hash, onSessionLost, onClose, titleId, onDeleted, behind }: TorrentDetailsProps) {
  const { t, i18n } = useTranslation()
  const format = useFormatters()
  const navigate = useNavigate()
  const location = useLocation()
  const { data, offline, unreachable, updatedAt, refresh } = useMainData(onSessionLost)
  const move = useMoveTorrent({ torrents: data?.torrents, offline, refresh })
  const live: Torrent | undefined = data?.torrents[hash]
  const torrents = useMemo(() => (live ? [live] : []), [live])
  const found = useTitleMatches(torrents)[hash]
  // From when this screen sends its torrent's delete until it's left, or the delete fails: the torrent
  // and its title as last shown, and nothing that changes it to press. qBittorrent's answer takes
  // away all three, and Back leaves the screen later still.
  const [removing, setRemoving] = useState<{ torrent: Torrent; match: typeof found }>()
  if (removing && live && (removing.torrent !== live || removing.match !== found)) setRemoving({ torrent: live, match: found })
  const { torrent, match } = live || !removing ? { torrent: live, match: found } : removing

  // Only this screen's torrent, so its title is the one the sheet and a failure's toast name.
  const loaded = data !== null
  const own = useMemo(() => (loaded ? (live ? { [hash]: live } : {}) : undefined), [loaded, live, hash])
  const titleOf = (item: Torrent) => match?.title ?? item.name
  const limits = useSpeedLimits({ torrents: own, offline, refresh, titleOf })
  const recheck = useRecheck({ torrents: own, titleOf })
  const category = useChangeCategory({ torrents: own, offline })
  const autoManagement = useAutoManagement({ torrents: own, offline })
  const names = useMediaNames({ torrents: own, listed: data?.torrents, offline, matchOf: () => match })
  // Once it's deleted there's nothing to show here: on to Downloads, or what the drawer says.
  const remove = useDeleteTorrents({
    torrents: own,
    titleOf,
    onDeleting: (sending) => setRemoving(sending && live ? { torrent: live, match: found } : undefined),
    onDeleted: () => (onDeleted ? onDeleted() : void navigate('/', { replace: true })),
  })

  const [detailsOpen, setDetailsOpen] = useState(false)
  const pauseResume = usePauseResume()
  // Nothing is sent for a torrent being deleted, from here or elsewhere.
  const deleting = useTorrentAction(REQUEST_KINDS.delete).busy(hash) || removing !== undefined
  // Closes when another torrent with the same hash replaces this screen's.
  const menu = useTorrentOverlay(own)
  // The More button that opened the actions, which on desktop are a menu next to it.
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  const menuOpen = menu.torrent ? menuAnchor : null
  const closeMenu = () => {
    setMenuAnchor(null)
    menu.close()
  }
  // As in Downloads: on a phone the menu stays under what it opens until that's done (#759).
  const isDesktop = useIsDesktop()
  const fromMenu = (open: (onDone?: () => void) => void) => {
    if (isDesktop) closeMenu()
    open(isDesktop ? undefined : closeMenu)
  }
  const retitle = useChangeTitle({ torrents: own, matchOf: () => match })

  const trackers = useRequest(detailsOpen && torrent ? `trackers|${hash}` : null, (signal) => getTorrentTrackers(hash, signal))

  const drawer = onClose !== undefined
  const Root = drawer ? 'div' : 'main'
  const Heading = drawer ? 'h2' : 'h1'
  // Opened from inside the app: go back. Opened from a shared link: there's nothing to go back to.
  const goBack = () => (location.key !== 'default' ? navigate(-1) : navigate('/'))
  // The first in every state, so its button stays the same one.
  const bar = (more?: ReactNode) =>
    drawer ? (
      <>
        <IconButton icon="close" variant="glass" label={t('common.close')} className="torrent-close" onClick={onClose} />
        {more}
      </>
    ) : (
      <PageBar name={torrent && titleOf(torrent)} onBack={goBack}>
        {more}
      </PageBar>
    )

  if (data === null && offline) {
    return (
      <Root className={cx('torrent torrent-message', drawer && 'is-drawer')}>
        {bar()}
        <UnreachableState unreachable={unreachable} onRetry={refresh} />
      </Root>
    )
  }

  if (data === null) {
    return (
      <Root className={cx('torrent', drawer && 'is-drawer')} aria-busy="true">
        {bar()}
        {/* Keyed as the loaded page's are, so they stay in place when it comes. */}
        <div key="hero" className="torrent-hero" />
        <div key="body" className="torrent-body" role="status">
          <span className="sr-only">{t('torrent.loading')}</span>
          <div className="torrent-head" aria-hidden="true">
            <div className="ks-skel torrent-poster torrent-skel-poster" />
            <div className="torrent-head-text">
              <div className="ks-skel" style={{ height: 22, width: '80%' }} />
              <div className="ks-skel" style={{ height: 12, width: '60%' }} />
            </div>
          </div>
          <div className="ks-skel torrent-skel-card" aria-hidden="true" />
        </div>
      </Root>
    )
  }

  if (!torrent) {
    return (
      <Root className={cx('torrent torrent-message', drawer && 'is-drawer')}>
        {bar()}
        <EmptyState
          icon="download"
          tone="muted"
          title={t('torrent.notFoundTitle')}
          actionLabel={drawer ? t('common.close') : t('torrent.backToDownloads')}
          onAction={drawer ? onClose : () => navigate('/')}
        >
          {t('torrent.notFoundBody')}
        </EmptyState>
        {/* A move or limits sent before the torrent went away still say how they went. */}
        {move.element}
        {limits.element}
        {category.element}
        {autoManagement.element}
      </Root>
    )
  }

  const status = downloadStatus(torrent)
  const running = isRunning(status)
  const downloading = status === 'downloading'
  const title = titleOf(torrent)
  const poster = match ? posterUrl(match.posterPath, 'w342') : undefined
  const locale = i18n.resolvedLanguage ?? i18n.language
  const ratio = torrent.ratio.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const hosts = trackers.data ? trackerHosts(trackers.data) : undefined

  // Busy while a pause or resume sent from anywhere (a row's button under the drawer) is in flight.
  const toggling = pauseResume.busy(hash)
  const toggleRunning = () => void pauseResume.toggle(torrent)

  // The drawer is over this title's own page: going to the page is just closing the drawer.
  const page = behind !== undefined ? matchPath({ path: '/title/:type/:id', end: false }, behind) : null
  const onTitlePage =
    match && page?.params.type === match.type && page.params.id === String(match.id) ? onClose : undefined

  const torrentLimits = ownLimits(torrent)
  const details: { key: string; label: string; value: string; mono?: boolean }[] = [
    { key: 'down', label: t('common.downloadSpeed'), value: downloading ? format.speed(torrent.dlspeed) : '—' },
    { key: 'up', label: t('common.uploadSpeed'), value: format.speed(torrent.upspeed) },
    ...(torrentLimits?.download !== undefined
      ? [{ key: 'dl-limit', label: t('limits.downloadRow'), value: format.limit(limitInMb(torrentLimits.download)) }]
      : []),
    ...(torrentLimits?.upload !== undefined
      ? [{ key: 'up-limit', label: t('limits.uploadRow'), value: format.limit(limitInMb(torrentLimits.upload)) }]
      : []),
    {
      key: 'peers',
      label: t('torrent.seedsPeers'),
      value: `${peerCount(torrent.num_seeds, torrent.num_complete)} · ${peerCount(torrent.num_leechs, torrent.num_incomplete)}`,
    },
    { key: 'ratio', label: t('torrent.ratio'), value: ratio },
    { key: 'path', label: t('common.folder'), value: torrent.save_path, mono: true },
    // Kept in qBittorrent's folder for incomplete downloads until complete: named while the files
    // are there, by where they are, since a recheck of a finished torrent drops its progress with
    // its files staying in the save path.
    ...(torrent.download_path && inIncompleteFolder(torrent.content_path, torrent.save_path, torrent.download_path)
      ? [{ key: 'download-path', label: t('torrent.untilComplete'), value: torrent.download_path, mono: true }]
      : []),
    {
      key: 'added',
      label: t('torrent.added'),
      value: torrent.added_on
        ? new Date(torrent.added_on * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
        : '—',
    },
    { key: 'hash', label: t('torrent.hash'), value: torrent.hash, mono: true },
    {
      key: 'trackers',
      label: t('torrent.trackers'),
      value: hosts ? hosts.join(', ') || '—' : trackers.error ? t('torrent.trackersFailed') : '…',
    },
  ]

  return (
    <Root className={cx('torrent', drawer && 'is-drawer')}>
      {bar(
        <IconButton
          icon="more"
          variant="glass"
          label={t('downloads.moreActions', { name: title })}
          iconSize={22}
          className={drawer ? 'torrent-more' : undefined}
          dot={match === null ? t('match.unmatched') : undefined}
          aria-haspopup={drawer ? 'menu' : undefined}
          aria-expanded={drawer ? menuOpen !== null : undefined}
          onClick={(event) => {
            if (menuOpen && drawer) return closeMenu()
            setMenuAnchor(event.currentTarget)
            menu.open(hash)
          }}
        />,
      )}
      <div key="hero" className="ks-hero torrent-hero" aria-hidden="true">
        {poster && <img src={poster} alt="" className="ks-hero-art torrent-hero-art" />}
        <div className="torrent-hero-fade" />
      </div>
      <div key="body" className="torrent-body">
        <div className="torrent-head">
          <Poster src={poster} className="torrent-poster" />
          <div className="torrent-head-text">
            <Heading id={titleId} className="t-h2">
              {title}
            </Heading>
            {match && <p className="t-cap torrent-release c2">{torrent.name}</p>}
          </div>
        </div>

        {offline && <OfflineBanner unreachable={unreachable} updatedAt={updatedAt} onRetry={refresh} />}

        <section className="ks-card torrent-card" aria-label={t('fields.progress')}>
          <div className="torrent-card-row">
            {/* The page has room for the words: elsewhere the mark alone, named for screen readers. */}
            <StatusChip status={status} pastQueue={torrent.force_start ? t('status.pastQueue') : undefined} pastQueueSaid>
              {torrent.force_start ? t('status.withPastQueue', { status: t(`status.${status}`) }) : t(`status.${status}`)}
            </StatusChip>
            <span className="t-cap ks-num c2 torrent-size">
              {torrent.progress < 1
                ? `${format.size(torrent.size * torrent.progress)} / ${format.size(torrent.size)}`
                : format.size(torrent.size)}
            </span>
          </div>
          <div className="torrent-card-row torrent-pct-row">
            <span className="t-h1 ks-num torrent-pct">{format.percent(torrent.progress)}</span>
            {downloading && (
              <span className="t-label c2 ks-num">{t('torrent.eta', { eta: format.eta(torrent.eta) })}</span>
            )}
          </div>
          <ProgressBar
            value={torrent.progress}
            status={status}
            size="lg"
            label={t('common.progressOf', { name: title })}
          />
          <p className="t-cap ks-num c2 torrent-speeds">
            <span>
              <Icon name="arrow-down" size={14} />
              <span className="sr-only">{t('common.downloadSpeed')}</span>
              {downloading ? format.speed(torrent.dlspeed) : '—'}
            </span>
            <span>
              <Icon name="arrow-up" size={14} />
              <span className="sr-only">{t('common.uploadSpeed')}</span>
              {format.speed(torrent.upspeed)}
            </span>
            <span>{t('torrent.ratioValue', { ratio })}</span>
          </p>
          {status === 'error' && (
            <Banner tone="error">
              {torrent.state === 'missingFiles' ? t('torrent.missingFiles') : t('torrent.errorBody')}
            </Banner>
          )}
        </section>

        <div className="torrent-actions">
          {running ? (
            <Button variant="secondary" icon="pause" block loading={toggling} disabled={offline || toggling || deleting} onClick={toggleRunning}>
              {t('torrent.pause')}
            </Button>
          ) : (
            <Button variant="primary" icon="play" block loading={toggling} disabled={offline || toggling || deleting} onClick={toggleRunning}>
              {t('torrent.resume')}
            </Button>
          )}
          <Button
            variant="danger-ghost"
            icon="trash"
            block
            loading={deleting}
            disabled={offline || deleting}
            onClick={() => remove.open([torrent])}
          >
            {t('torrent.delete')}
          </Button>
        </div>

        <div className="torrent-sections">
          <DownloadSettings
            torrent={torrent}
            disabled={offline || deleting}
            categoryBusy={category.busy(hash)}
            onCategory={() => category.open(hash)}
            autoManagement={{
              on: autoManagement.value(torrent),
              // A move turns automatic management off, so the switch waits for it.
              busy: autoManagement.busy(hash) || move.busy(hash),
              onChange: (on) => autoManagement.set(torrent, on),
            }}
          />

          <Accordion heading title={t('torrent.details')} open={detailsOpen} onOpenChange={setDetailsOpen}>
            <dl className="torrent-kv">
              {details.map((row) => (
                <div key={row.key} className="ks-kv">
                  <dt>{row.label}</dt>
                  <dd className={row.mono ? 't-mono' : 'ks-num'}>{row.value}</dd>
                </div>
              ))}
            </dl>
          </Accordion>

          <TorrentFiles
            torrent={torrent}
            status={status}
            disabled={offline || deleting}
            interrupted={temporaryFor(Object.values(data.temporary), hash).length > 0}
          />
        </div>
      </div>

      {remove.element}

      <SheetPresence>
        {menuOpen && (
          <TorrentActionsSheet
            torrent={torrent}
            match={match}
            offline={offline}
            showDetails={false}
            anchor={menuOpen}
            onTitlePage={onTitlePage}
            onClose={closeMenu}
            onDelete={() => fromMenu((done) => remove.open([torrent], done))}
            onMove={() => fromMenu((done) => move.open(torrent.hash, done))}
            onRecheck={() => fromMenu((done) => recheck.open(hash, done))}
            onSpeedLimits={() => fromMenu((done) => limits.open(torrent.hash, done))}
            onChangeTitle={() => fromMenu((done) => retitle.open(hash, done))}
            onMediaNames={() => fromMenu((done) => names.open(hash, done))}
          />
        )}
      </SheetPresence>

      {move.element}
      {names.element}
      {recheck.element}
      {category.element}
      {autoManagement.element}

      {limits.element}

      {retitle.element}
    </Root>
  )
}
