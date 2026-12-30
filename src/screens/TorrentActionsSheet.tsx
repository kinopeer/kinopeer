import { useId, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import type { Torrent } from '../api/qbittorrent'
import { posterUrl, type PosterSize } from '../api/tmdb'
import { Banner } from '../components/Banner'
import { Icon } from '../components/Icon'
import { Menu, MenuDivider, MenuItem, MenuLink } from '../components/Menu'
import type { Point } from '../components/Popover'
import { Poster } from '../components/Poster'
import { Sheet } from '../components/Sheet'
import { StatusChip } from '../components/StatusChip'
import { qbtFailedText } from '../lib/unreachable'
import { cx } from '../lib/cx'
import { useFormatters } from '../lib/format'
import { useIsDesktop } from '../lib/useIsDesktop'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { describeLimits, ownLimits } from '../torrents/speedLimits'
import { downloadStatus, hasMetadata, isRunning, queueAction } from '../torrents/status'
import { useForceStart } from './useForceStart'
import type { TitleMatch } from '../torrents/titleLookup'
import { titleState } from './titleStart'
import { usePauseResume } from './usePauseResume'
import { useReannounce } from './useReannounce'
import { useTorrentAction, type ActionWatcher } from './useTorrentAction'

export interface TorrentActionsSheetProps {
  torrent: Torrent
  match?: TitleMatch | null
  /** The size of the poster shown where the desktop menu opens, which the title's page starts from (`titleState`). */
  poster?: PosterSize
  /** qBittorrent is unreachable: only opening the details and changing the title work. */
  offline: boolean
  /** Off on the torrent screen itself. */
  showDetails?: boolean
  /** The More button that opened it: on desktop the actions are a menu next to it rather than a sheet. */
  anchor?: HTMLElement | null
  /** Where a right click opened it: the menu opens there instead of next to the button. */
  at?: Point
  /** Set when the title's page is already open under a drawer: its item closes the drawer instead. */
  onTitlePage?: () => void
  /** Also once qBittorrent took a pause, resume or reannounce for its torrent, from here or elsewhere. */
  onClose: () => void
  onDelete: () => void
  /** Opens "Move files". */
  onMove: () => void
  /** Opens the recheck confirmation. */
  onRecheck: () => void
  /** Opens the speed limits sheet. */
  onSpeedLimits: () => void
  /** Opens the title search: Fix match, or Match title for a torrent without one. */
  onChangeTitle: () => void
  /** Opens "Name for a media server", offered for a torrent matched to a movie. */
  onMediaNames?: () => void
}

/** A download's actions, opened from its More button: a bottom sheet, or a menu on desktop. */
export function TorrentActionsSheet({
  torrent,
  match,
  poster = 'w342',
  offline,
  showDetails = true,
  anchor,
  at,
  onTitlePage,
  onClose,
  onDelete,
  onMove,
  onRecheck,
  onSpeedLimits,
  onChangeTitle,
  onMediaNames,
}: TorrentActionsSheetProps) {
  const { t } = useTranslation()
  const [failure, setFailure] = useState<{ error: unknown }>()
  // The menu shows the torrent, so it says how its pause, resume or reannounce went, wherever it was
  // sent from: it closes, or shows the failure.
  const watcher: ActionWatcher = {
    torrents: [torrent],
    settled: (outcome) => (outcome.ok ? onClose() : setFailure({ error: outcome.error })),
  }
  const pauseResume = usePauseResume(watcher)
  const reannounce = useReannounce(watcher)
  const forceStart = useForceStart(watcher)
  // A recheck or a delete is sent from its confirmation, and says itself how it went.
  const recheck = useTorrentAction(REQUEST_KINDS.recheck)
  // Nothing is sent for a torrent being deleted: a title saved after it would stay for a torrent
  // that's gone.
  const deleting = useTorrentAction(REQUEST_KINDS.delete).busy(torrent.hash)
  // Automatic management on its way would put the files back where it says, undoing a move sent meanwhile.
  const managing = useTorrentAction(REQUEST_KINDS.autoManagement).busy(torrent.hash)
  // One of its requests at a time, from here or elsewhere.
  const busy =
    pauseResume.busy(torrent.hash) ||
    reannounce.busy(torrent.hash) ||
    forceStart.busy(torrent.hash) ||
    recheck.busy(torrent.hash) ||
    deleting
  const status = downloadStatus(torrent)
  const running = isRunning(status)
  // qBittorrent ignores both where they can't run (libtorrent announces only for a started torrent,
  // and there's nothing to check before a magnet link has its metadata, whatever its state), so the
  // toast would be untrue.
  const canReannounce = status === 'downloading' || status === 'seeding'
  const noMetadata = !hasMetadata(torrent)
  const canRecheck = status !== 'checking' && !noMetadata
  // Why an item is off, under its label.
  const reannounceHint = canReannounce ? undefined : t('torrent.reannounceOff')
  const recheckHint = canRecheck
    ? undefined
    : noMetadata
      ? t('torrent.recheckNoMetadata')
      : t('torrent.recheckChecking')
  // The torrent's own limits under their item's label.
  const format = useFormatters()
  const limits = ownLimits(torrent)
  const limitsHint = limits ? describeLimits(limits, 'value', t, format) : undefined
  const hintId = useId()
  // For a torrent matched to a movie or a series, once qBittorrent knows its files.
  const offersNames = !!onMediaNames && !!match
  const namesHint = noMetadata ? t('torrent.recheckNoMetadata') : undefined

  const toggle = () => {
    setFailure(undefined)
    void pauseResume.toggle(torrent)
  }

  // Past the queue for one it holds back, or back under it for one started past it.
  const queue = queueAction(torrent)
  const queueLabel = queue === 'unforce' ? t('torrent.backToQueue') : queue === 'seed' ? t('torrent.seedNow') : t('torrent.downloadNow')
  const queueHint = queue === 'unforce' ? t('torrent.pastQueueHint') : undefined
  // Back into the queue is the list again, not an arrow: an arrow down reads as Download.
  const queueIcon = queue === 'unforce' ? 'list' : 'move-top'
  const force = () => {
    setFailure(undefined)
    void forceStart.set(torrent, queue !== 'unforce')
  }

  const announce = () => {
    setFailure(undefined)
    void reannounce.reannounce(torrent)
  }

  // One item for the match: fixing it, or matching a torrent that has no title.
  const changeTitle = match ? t('match.changeTitle') : t('match.pickTitle')
  const openTitle = (event: MouseEvent) => {
    if (!onTitlePage) return onClose()
    event.preventDefault()
    onTitlePage()
  }
  const isDesktop = useIsDesktop()
  const errors = failure && <Banner tone="error">{qbtFailedText(t, failure.error)}</Banner>

  if (isDesktop && anchor) {
    return (
      <Menu
        anchor={anchor}
        at={at}
        label={t('downloads.moreActions', { name: match?.title ?? torrent.name })}
        onClose={onClose}
        footer={errors}
      >
        <MenuItem icon={running ? 'pause' : 'play'} disabled={offline || busy} onClick={toggle}>
          {running ? t('torrent.pause') : t('torrent.resume')}
        </MenuItem>
        {queue && (
          <MenuItem icon={queueIcon} disabled={offline || busy} hint={queueHint} onClick={force}>
            {queueLabel}
          </MenuItem>
        )}
        <MenuItem icon="refresh" disabled={offline || busy || !canReannounce} hint={reannounceHint} onClick={announce}>
          {t('torrent.reannounce')}
        </MenuItem>
        <MenuItem icon="check-circle" disabled={offline || busy || !canRecheck} hint={recheckHint} onClick={onRecheck}>
          {t('torrent.recheck')}
        </MenuItem>
        <MenuItem icon="gauge" disabled={offline || deleting} hint={limitsHint} onClick={onSpeedLimits}>
          {t('limits.title')}
        </MenuItem>
        {showDetails && (
          <MenuLink to={`/torrent/${torrent.hash}`} icon="info" onClick={onClose}>
            {t('downloads.openDetails')}
          </MenuLink>
        )}
        {match && (
          <MenuLink to={`/title/${match.type}/${match.id}`} state={titleState(match, poster)} icon={match.type === 'tv' ? 'tv' : 'film'} onClick={openTitle}>
            {match.type === 'tv' ? t('downloads.seriesPage') : t('downloads.moviePage')}
          </MenuLink>
        )}
        <MenuItem icon="search" highlight={match === null} disabled={deleting} onClick={onChangeTitle}>
          {changeTitle}
        </MenuItem>
        <MenuItem icon="folder" disabled={offline || deleting || managing} onClick={onMove}>
          {t('torrent.move')}
        </MenuItem>
        {offersNames && (
          <MenuItem icon="server" disabled={offline || deleting || noMetadata} hint={namesHint} onClick={onMediaNames}>
            {t('names.title')}
          </MenuItem>
        )}
        <MenuDivider />
        <MenuItem icon="trash" danger disabled={offline || deleting} onClick={onDelete}>
          {t('torrent.delete')}
        </MenuItem>
      </Menu>
    )
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={match?.title ?? torrent.name}
      subtitle={match ? torrent.name : undefined}
      leading={<Poster src={match ? posterUrl(match.posterPath, 'w185') : undefined} className="actions-poster" />}
      action={<StatusChip status={status} pastQueue={torrent.force_start ? t('status.pastQueue') : undefined}>{t(`status.${status}`)}</StatusChip>}
      className="actions-sheet"
      failure={errors}
    >
      <ul className="actions-list">
        <li>
          <button type="button" className="ks-row-btn" disabled={offline || busy} onClick={toggle}>
            <Icon name={running ? 'pause' : 'play'} />
            {running ? t('torrent.pause') : t('torrent.resume')}
          </button>
        </li>
        {queue && (
          <li>
            <button
              type="button"
              className="ks-row-btn"
              disabled={offline || busy}
              aria-describedby={queueHint ? `${hintId}-queue` : undefined}
              onClick={force}
            >
              <Icon name={queueIcon} />
              <RowText id={`${hintId}-queue`} hint={queueHint}>
                {queueLabel}
              </RowText>
            </button>
          </li>
        )}
        <li>
          <button
            type="button"
            className="ks-row-btn"
            disabled={offline || busy || !canReannounce}
            aria-describedby={reannounceHint ? `${hintId}-reannounce` : undefined}
            onClick={announce}
          >
            <Icon name="refresh" />
            <RowText id={`${hintId}-reannounce`} hint={reannounceHint}>
              {t('torrent.reannounce')}
            </RowText>
          </button>
        </li>
        <li>
          <button
            type="button"
            className="ks-row-btn"
            disabled={offline || busy || !canRecheck}
            aria-describedby={recheckHint ? `${hintId}-recheck` : undefined}
            onClick={onRecheck}
          >
            <Icon name="check-circle" />
            <RowText id={`${hintId}-recheck`} hint={recheckHint}>
              {t('torrent.recheck')}
            </RowText>
          </button>
        </li>
        <li>
          <button
            type="button"
            className="ks-row-btn"
            disabled={offline || deleting}
            aria-describedby={limitsHint ? `${hintId}-limits` : undefined}
            onClick={onSpeedLimits}
          >
            <Icon name="gauge" />
            <RowText id={`${hintId}-limits`} hint={limitsHint}>
              {t('limits.title')}
            </RowText>
          </button>
        </li>
        {showDetails && (
          <li>
            <Link to={`/torrent/${torrent.hash}`} className="ks-row-btn">
              <Icon name="info" />
              {t('downloads.openDetails')}
            </Link>
          </li>
        )}
        {match && (
          <li>
            <Link to={`/title/${match.type}/${match.id}`} state={titleState(match, 'w185')} className="ks-row-btn" onClick={onTitlePage && openTitle}>
              <Icon name={match.type === 'tv' ? 'tv' : 'film'} />
              {match.type === 'tv' ? t('downloads.seriesPage') : t('downloads.moviePage')}
            </Link>
          </li>
        )}
        <li>
          <button type="button" className={cx('ks-row-btn', match === null && 'is-highlight')} disabled={deleting} onClick={onChangeTitle}>
            <Icon name="search" />
            {changeTitle}
          </button>
        </li>
        <li>
          <button type="button" className="ks-row-btn" disabled={offline || deleting || managing} onClick={onMove}>
            <Icon name="folder" />
            {t('torrent.move')}
          </button>
        </li>
        {offersNames && (
          <li>
            <button
              type="button"
              className="ks-row-btn"
              disabled={offline || deleting || noMetadata}
              aria-describedby={namesHint ? `${hintId}-names` : undefined}
              onClick={onMediaNames}
            >
              <Icon name="server" />
              <RowText id={`${hintId}-names`} hint={namesHint}>
                {t('names.title')}
              </RowText>
            </button>
          </li>
        )}
        <li className="ks-divider actions-divider" aria-hidden="true" />
        <li>
          <button type="button" className="ks-row-btn is-danger" disabled={offline || deleting} onClick={onDelete}>
            <Icon name="trash" />
            {t('torrent.delete')}
          </button>
        </li>
      </ul>
    </Sheet>
  )
}

/** A sheet row's label, with a dimmed hint under it (the button's description) when there is one. */
function RowText({ id, hint, children }: { id: string; hint?: string; children: string }) {
  if (!hint) return children
  return (
    <span className="ks-row-text">
      <span>{children}</span>
      <span id={id} className="ks-row-hint" aria-hidden="true">
        {hint}
      </span>
    </span>
  )
}
