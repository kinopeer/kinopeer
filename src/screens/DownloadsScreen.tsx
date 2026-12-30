import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import type { Torrent } from '../api/qbittorrent'
import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { FilterChip } from '../components/FilterChip'
import { Icon } from '../components/Icon'
import { IconButton } from '../components/IconButton'
import { Input } from '../components/Input'
import type { Point } from '../components/Popover'
import { PosterCardSkeleton } from '../components/PosterCard'
import { Segmented } from '../components/Segmented'
import { SortDirectionButton } from '../components/SortDirectionButton'
import { SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { cx } from '../lib/cx'
import { useFormatters } from '../lib/format'
import { clickedOrder, reversedOrder, usualOrder } from '../logic/sortOrder'
import { captureUsage } from '../telemetry/usage'
import { useHeightVar } from '../lib/useHeightVar'
import { useIsDesktop } from '../lib/useIsDesktop'
import { useScrollRestoration } from '../lib/useScrollRestoration'
import { useSettings } from '../settings/settings'
import { freeSpace } from '../torrents/freeSpace'
import { DOWNLOADS_USUALLY_DESCENDING, compareTorrents, type DownloadOrder, type DownloadSort } from '../torrents/sort'
import { STATUS_FILTERS, matchesFilter, type StatusFilter } from '../torrents/status'
import { useServerMatches } from '../torrents/useServerMatches'
import { TYPE_FILTERS, titleType, type TypeFilter } from '../torrents/titleLookup'
import { useTitleMatches } from '../torrents/useTitleMatches'
import { useMainData, type MainDataState } from '../torrents/useMainData'
import { BulkActionsBar } from './BulkActionsBar'
import { DownloadCard } from './DownloadCard'
import { DownloadItem } from './DownloadItem'
import { DownloadRow, DownloadRowHeader } from './DownloadRow'
import { InstallCard } from './InstallCard'
import { OfflineBanner } from './OfflineBanner'
import { TelemetryNotice } from './TelemetryNotice'
import { PollRing } from './PollRing'
import { SortMenu, SortSheet } from './SortSheet'
import { StatusMenu } from './StatusMenu'
import { TorrentActionsSheet } from './TorrentActionsSheet'
import { UnreachableState } from './UnreachableState'
import { useAltSpeedSwitch } from './useAltSpeedSwitch'
import { useDeleteTorrents } from './useDeleteTorrents'
import { useDownloadsFilters } from './useDownloadsFilters'
import { useMediaNames } from './useMediaNames'
import { useMoveTorrent } from './useMoveTorrent'
import { usePauseResume } from './usePauseResume'
import { useRecheck } from './useRecheck'
import { useRowSwipe } from './useRowSwipe'
import { useSpeedLimits } from './useSpeedLimits'
import { useChangeTitle } from './useTitleChoice'
import { useTorrentOverlay } from './useTorrentOverlay'
import './DownloadsScreen.css'

export interface DownloadsScreenProps {
  /** qBittorrent rejected the session cookie (expired or signed out elsewhere). */
  onSessionLost: () => void
  /** Selection mode puts its actions bar in place of the tab bar, so the app hides the tab bar meanwhile. */
  onSelectingChange?: (selecting: boolean) => void
}

const SKELETON_ROWS = 5
const SKELETON_CARDS = 4

/**
 * Scrolls the chips' row to the picked status, in the middle where there's room, as the chips' counts,
 * which make them wider, come on the page: a status that came back (#898) may be past the edge, and the
 * list would look incomplete with nothing to say why. A row a finger has moved by then stays. Only the row
 * moves, which `scrollIntoView` doesn't promise.
 */
function showPicked(row: HTMLElement | null) {
  const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]')
  if (row?.scrollLeft === 0 && chip) row.scrollLeft = chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2
}

export function DownloadsScreen({ onSessionLost, onSelectingChange }: DownloadsScreenProps) {
  const { t } = useTranslation()
  const format = useFormatters()
  const main = useMainData(onSessionLost)
  const { data, offline, unreachable, updatedAt, refresh } = main
  const location = useLocation()
  const navigate = useNavigate()
  // Set by the releases screen after adding a release.
  const { added } = (location.state ?? {}) as { added?: string }
  const toast = useToast()
  // Said once: the state goes, so Back or a reload doesn't say it again.
  useEffect(() => {
    if (!added) return
    toast.show(t('add.added', { title: added }))
    void navigate(location.pathname, { replace: true, state: null })
  }, [added, toast, t, navigate, location.pathname])
  const isDesktop = useIsDesktop()
  // The desktop header stays at the top while the list scrolls, and the table's column names stick
  // right under it: its height (the filters wrap, the offline banner comes and goes) is theirs in CSS.
  const headRef = useHeightVar('--downloads-head')
  const [{ downloadsView, downloadsDesktopView, downloadsSort: sort, downloadsSortDescending: descending }, updateSettings] = useSettings()
  // Each layout remembers its own view: the desktop's list is a table, and its grid is the default.
  const view = isDesktop ? downloadsDesktopView : downloadsView
  const setView = (next: 'list' | 'grid') =>
    updateSettings(isDesktop ? { downloadsDesktopView: next } : { downloadsView: next })
  const grid = view === 'grid'
  const order = useMemo<DownloadOrder>(() => ({ key: sort, descending }), [sort, descending])
  // Each pick that changes the sort, the status or the type is counted in usage statistics, never the name filter.
  const setOrder = (next: DownloadOrder) => {
    updateSettings({ downloadsSort: next.key, downloadsSortDescending: next.descending })
    if (next.key !== sort || next.descending !== descending) captureUsage('downloads_sorted', { sort: next.key, descending: next.descending })
  }
  // A pick from the menu or the sheet is that sort in its usual direction.
  const pickSort = (next: DownloadSort) => setOrder(usualOrder(next, DOWNLOADS_USUALLY_DESCENDING))
  const [sortOpen, setSortOpen] = useState(false)
  const [sortAnchor, setSortAnchor] = useState<HTMLElement | null>(null)
  const [{ status: filter, type, query }, changeFilters] = useDownloadsFilters()
  const setFilter = (next: StatusFilter) => {
    changeFilters({ status: next })
    if (next !== filter) captureUsage('downloads_filtered', { status: next })
  }
  const setType = (next: TypeFilter) => {
    changeFilters({ type: next })
    if (next !== type) captureUsage('downloads_filtered', { type: next })
  }
  const setQuery = (next: string) => changeFilters({ query: next })
  // Opened by hand on a phone. A name filter that came back shows its field too, so what narrows the list is seen.
  const [searchOpened, setSearchOpened] = useState(false)
  const searchOpen = searchOpened || query !== ''
  const actions = useTorrentOverlay(data?.torrents)
  // The More button that opened the actions: on desktop they are a menu next to it.
  const [actionsAnchor, setActionsAnchor] = useState<HTMLElement | null>(null)
  const [actionsAt, setActionsAt] = useState<Point>()
  const pauseResume = usePauseResume()
  const move = useMoveTorrent({ torrents: data?.torrents, offline, refresh })
  // The selected hashes in selection mode, null outside it.
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null)
  const selecting = selected !== null
  useEffect(() => {
    if (!selecting) return
    onSelectingChange?.(true)
    return () => onSelectingChange?.(false)
  }, [selecting, onSelectingChange])
  // Tell the user when qBittorrent answers again after an outage.
  const wasOffline = useRef(offline)
  useEffect(() => {
    if (offline === wasOffline.current) return
    wasOffline.current = offline
    if (!offline) toast.show(t('offline.reconnected'))
  }, [offline, toast, t])

  const torrents = useMemo(() => (data ? Object.values(data.torrents) : []), [data])
  const matches = useTitleMatches(torrents)
  const names = useMediaNames({ torrents: data?.torrents, offline, matchOf: (torrent) => matches[torrent.hash] })
  const retitle = useChangeTitle({ torrents: data?.torrents, matchOf: (torrent) => matches[torrent.hash] })
  const nameOf = (torrent: Torrent) => matches[torrent.hash]?.title ?? torrent.name
  const limits = useSpeedLimits({ torrents: data?.torrents, offline, refresh, titleOf: nameOf })
  const recheck = useRecheck({ torrents: data?.torrents, titleOf: nameOf })
  // A row's or the selection's; the selection ends once its torrents are deleted.
  const remove = useDeleteTorrents({
    torrents: data?.torrents,
    titleOf: nameOf,
    onDeleted: () => setSelected(null),
  })
  const serverMatches = useServerMatches()
  // The status filter counts within the picked type, so its numbers match the list.
  const typed = useMemo(
    () =>
      type === 'all'
        ? torrents
        : torrents.filter(
            (torrent) => titleType(torrent, serverMatches?.[torrent.hash], matches[torrent.hash]) === type,
          ),
    [torrents, type, serverMatches, matches],
  )
  const counts = useMemo(
    () =>
      Object.fromEntries(
        STATUS_FILTERS.map((key) => [key, typed.filter((torrent) => matchesFilter(torrent, key)).length]),
      ) as Record<StatusFilter, number>,
    [typed],
  )
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return typed
      .filter(
        (torrent) =>
          matchesFilter(torrent, filter) &&
          (!needle ||
            torrent.name.toLocaleLowerCase().includes(needle) ||
            !!matches[torrent.hash]?.title.toLocaleLowerCase().includes(needle)),
      )
      .sort(compareTorrents(order, (torrent) => matches[torrent.hash]?.title ?? torrent.name))
  }, [typed, filter, query, matches, order])
  // The table's "#" column only when the queue order puts a position on some torrent shown, or while
  // that order is reversed, so its header is there to turn it back once the queue has emptied.
  const queueColumn = sort === 'priority' && (descending || visible.some((torrent) => torrent.priority > 0))

  // Only what's on screen counts, so a filter never leaves hidden torrents selected.
  const selectedVisible = selected ? visible.filter((torrent) => selected.has(torrent.hash)) : []
  const allSelected = visible.length > 0 && selectedVisible.length === visible.length
  // The rows are memoized, so what they're handed stays the same from poll to poll (`toggleSelected`,
  // `openActions`, `toggleRunning`) and only a row whose torrent, title or flags changed renders.
  const toggleSelected = useCallback(
    (torrent: Torrent) =>
      setSelected((current) => {
        const next = new Set(current)
        if (!next.delete(torrent.hash)) next.add(torrent.hash)
        return next
      }),
    [],
  )

  const loading = data === null
  const { swiped, list } = useRowSwipe()
  const { open: openDelete } = remove
  const deleteTorrent = useCallback((torrent: Torrent) => openDelete([torrent]), [openDelete])
  // The list comes back where it was left on Back and through the Downloads tab, once it's loaded.
  useScrollRestoration(!loading, '/')
  // Looked up on every render, so the sheet follows live status changes and closes if the torrent goes away.
  const actionsTorrent = actions.torrent
  const server = data?.server
  const free = freeSpace(server?.free_space_on_disk)

  // On a phone the More menu stays under the sheet or confirmation it opens, comes back when that's
  // cancelled and closes with it once it's done (#759). On desktop it's a menu, gone as it's picked.
  const fromMenu = (open: (onDone?: () => void) => void) => {
    if (isDesktop) actions.close()
    open(isDesktop ? undefined : () => actions.close())
  }

  const toggleSearch = () => {
    setSearchOpened(!searchOpen)
    setQuery('')
  }

  // On desktop the actions are a menu: its More button toggles it, a right click always opens it. Read
  // when clicked, so the function the rows get never changes.
  const showActions = (torrent: Torrent, anchor: HTMLElement, at?: Point) => {
    if (!at && actionsTorrent?.hash === torrent.hash && actionsAnchor === anchor) {
      actions.close()
      return
    }
    actions.open(torrent.hash)
    setActionsAnchor(anchor)
    setActionsAt(at)
  }
  const showActionsRef = useRef(showActions)
  useLayoutEffect(() => {
    showActionsRef.current = showActions
  })
  const openActions = useCallback(
    (torrent: Torrent, anchor: HTMLElement, at?: Point) => showActionsRef.current(torrent, anchor, at),
    [],
  )

  const { toggle: toggleTorrent } = pauseResume
  const toggleRunning = useCallback((torrent: Torrent) => void toggleTorrent(torrent), [toggleTorrent])

  const resetFilters = () => {
    setFilter('all')
    setType('all')
    setQuery('')
  }

  // The count takes the title's place; both buttons sit together on the right, where the select
  // button was, so the pointer is already there.
  const selectionCount = (
    <h1 className="t-h3 ks-num" aria-live="polite">
      {t('downloads.selected', { count: selectedVisible.length })}
    </h1>
  )
  const selectionButtons = (
    <>
      <Button
        variant="ghost"
        size="sm"
        disabled={visible.length === 0}
        onClick={() => setSelected(new Set(allSelected ? [] : visible.map((torrent) => torrent.hash)))}
      >
        {allSelected ? t('common.selectNone') : t('common.selectAll')}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
        {t('common.cancel')}
      </Button>
    </>
  )

  const selectButton = (
    <IconButton
      icon="select"
      label={t('downloads.select')}
      iconSize={22}
      disabled={offline || torrents.length === 0}
      onClick={() => setSelected(new Set())}
    />
  )

  const totals = (
    <p className="downloads-totals t-cap ks-num c2">
      <span className="downloads-total">
        <Icon name="arrow-down" size={15} className="ca" />
        <span className="sr-only">{t('common.downloadSpeed')}</span>
        {server?.dl_info_speed === undefined ? '—' : format.speed(server.dl_info_speed)}
      </span>
      <span className="downloads-total">
        <Icon name="arrow-up" size={15} className="downloads-up" />
        <span className="sr-only">{t('common.uploadSpeed')}</span>
        {server?.up_info_speed === undefined ? '—' : format.speed(server.up_info_speed)}
      </span>
      {free !== undefined && (
        <span className="downloads-total downloads-free">
          <Icon name="disk" size={15} />
          {t('common.freeSpace', { size: format.size(free) })}
        </span>
      )}
    </p>
  )

  const offlineBanner = offline && data !== null && <OfflineBanner unreachable={unreachable} updatedAt={updatedAt} onRetry={refresh} />

  const chips = (
    <div ref={loading ? undefined : showPicked} className="downloads-chips ks-hscroll" role="group" aria-label={t('downloads.filtersLabel')}>
      {STATUS_FILTERS.map((key) => (
        <FilterChip
          key={key}
          selected={filter === key}
          count={loading ? undefined : counts[key]}
          onClick={() => setFilter(key)}
        >
          {key === 'all' ? t('common.all') : t(`status.${key}`)}
        </FilterChip>
      ))}
    </div>
  )

  const viewSwitch = (
    <Segmented
      label={t('downloads.view')}
      iconsOnly
      options={[
        { value: 'list', label: t('downloads.viewList'), icon: 'list' },
        { value: 'grid', label: t('downloads.viewGrid'), icon: 'grid' },
      ]}
      value={view}
      onChange={setView}
    />
  )

  // The sort and its direction, the same on both layouts: the sort opens as a menu on desktop and as
  // the sheet on a phone, which also has the type, so its pick shows on the button there.
  const sortControls = (
    <div className="downloads-sort">
      <Button
        variant="secondary"
        size="sm"
        icon="sort"
        aria-haspopup={isDesktop ? 'menu' : 'dialog'}
        aria-expanded={isDesktop ? sortAnchor !== null : undefined}
        aria-label={
          isDesktop || type === 'all'
            ? t('downloads.sortButton', { sort: t(`fields.${sort}`) })
            : t('downloads.sortTypeButton', { sort: t(`fields.${sort}`), type: t(`types.${type}`) })
        }
        onClick={(event) => (isDesktop ? setSortAnchor(sortAnchor ? null : event.currentTarget) : setSortOpen(true))}
      >
        {/* The name gives way on a narrow phone, where the type's badge sits beside it. */}
        <span className="ks-trunc">{t(`fields.${sort}`)}</span>
        {/* The space before the badge is one the flex layout doesn't show, which keeps the words apart in the text axe reads (#407). */}
        {!isDesktop && type !== 'all' && (
          <>
            {' '}
            <Badge className="downloads-type">{t(`types.${type}`)}</Badge>
          </>
        )}
        <Icon name="chevron-down" size={14} />
      </Button>
      {/* Beside the sort rather than in its menu or sheet, as beside the releases' sort: the grid has no column names to reverse by. */}
      <SortDirectionButton size="sm" descending={descending} onReverse={() => setOrder(reversedOrder(order))} />
    </div>
  )

  const header = isDesktop ? (
    // Desktop: the whole header stays at the top. The name filter always shows, while selecting too,
    // so Select all takes only what it shows; the status and the sort are menus, so the controls fit
    // one row.
    <header ref={headRef} className="downloads-head">
      <div className="downloads-title-row">
        {selecting ? (
          selectionCount
        ) : (
          <>
            <h1 className="t-h1">{t('nav.downloads')}</h1>
            {totals}
          </>
        )}
        <div className="downloads-head-tools">
          <div className="downloads-filter">
            <Input
              icon="search"
              type="search"
              aria-label={t('downloads.search')}
              placeholder={t('downloads.search')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {selecting ? selectionButtons : selectButton}
        </div>
      </div>
      {offlineBanner}
      <div className="downloads-toolbar">
        <StatusMenu value={filter} onChange={setFilter} counts={loading ? undefined : counts} />
        <Segmented
          label={t('common.type')}
          options={TYPE_FILTERS.map((key) => ({
            value: key,
            label: key === 'all' ? t('common.all') : t(`types.${key}`),
          }))}
          value={type}
          onChange={setType}
        />
        {sortControls}
        {viewSwitch}
      </div>
    </header>
  ) : (
    // Phone: the title and the totals scroll away, while the bar with the filters, the sort and the
    // view (and the selection's count and buttons, in place of the title) stays at the top. While
    // selecting the totals go with the title, as on desktop, so the selection's row is on top (#324).
    <>
      {(!selecting || offlineBanner) && (
        <header className="downloads-head">
          {!selecting && (
            <>
              <div className="downloads-title-row">
                <div className="downloads-title">
                  <h1 className="t-h1 ks-trunc">{t('nav.downloads')}</h1>
                  <PollRing poll={main.poll} className="downloads-poll" />
                </div>
                <AltSpeedButton main={main} />
                <IconButton
                  icon="search"
                  label={t('downloads.search')}
                  active={searchOpen}
                  iconSize={22}
                  onClick={toggleSearch}
                />
                {selectButton}
              </div>
              {totals}
            </>
          )}

          {offlineBanner}
        </header>
      )}

      <div className="downloads-bar">
        {selecting && (
          <div className="downloads-title-row">
            {selectionCount}
            {selectionButtons}
          </div>
        )}

        {searchOpen && (
          <Input
            icon="search"
            type="search"
            aria-label={t('downloads.search')}
            placeholder={t('downloads.search')}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              // Cleared, it stays for the next name.
              setSearchOpened(true)
            }}
            // One that came back takes no focus, which would bring up the keyboard over the list.
            autoFocus={searchOpened}
          />
        )}

        {chips}

        <div className="downloads-toolbar">
          {sortControls}
          {viewSwitch}
        </div>
      </div>
    </>
  )

  return (
    <main className="downloads status-strip">
      {header}
      {/* Over either layout, a native modal in the top layer, so it stays open as the window crosses the breakpoint. */}
      {!selecting && <TelemetryNotice />}

      <section className="downloads-body" aria-label={t('nav.downloads')} aria-busy={loading}>
        {!loading && <InstallCard />}
        {loading && offline ? (
          <UnreachableState unreachable={unreachable} onRetry={refresh} />
        ) : loading && grid ? (
          <div className="ks-poster-grid" role="status">
            <span className="sr-only">{t('downloads.loading')}</span>
            {Array.from({ length: SKELETON_CARDS }, (_, index) => (
              <PosterCardSkeleton key={index} />
            ))}
          </div>
        ) : loading ? (
          <div className="downloads-list" role="status">
            <span className="sr-only">{t('downloads.loading')}</span>
            {Array.from({ length: SKELETON_ROWS }, (_, index) => (
              <div key={index} className="ks-dl dl-skeleton" aria-hidden="true">
                <div className="ks-skel dl-skel-poster" />
                <div className="dl-skel-lines">
                  <div className="ks-skel" style={{ height: 14, width: '70%' }} />
                  <div className="ks-skel" style={{ height: 10, width: '92%' }} />
                  <div className="ks-skel" style={{ height: 4, marginTop: 6 }} />
                  <div className="dl-skel-chips">
                    <div className="ks-skel dl-skel-chip" style={{ width: 92 }} />
                    <div className="ks-skel dl-skel-chip" style={{ width: 64 }} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : torrents.length === 0 ? (
          <EmptyState icon="download" title={t('downloads.emptyTitle')}>
            {t('downloads.emptyBody')}
          </EmptyState>
        ) : visible.length === 0 ? (
          <EmptyState
            icon="filter"
            tone="muted"
            title={t('common.noMatchTitle')}
            actionLabel={t('common.resetFilters')}
            onAction={resetFilters}
          >
            {t('downloads.noMatchBody')}
          </EmptyState>
        ) : isDesktop && !grid ? (
          // Keyed, so it isn't the loading rows' <div> made over: kept, that element would move up by
          // the body's top padding, which the table's head takes over, and shrink to the table (#405).
          <div key="table" className={cx('dl-table', (selecting || queueColumn) && 'has-lead')} role="table" aria-label={t('nav.downloads')}>
            <div role="rowgroup" className="dl-table-head">
              <DownloadRowHeader
                selecting={selecting}
                queue={queueColumn}
                order={order}
                onSort={(next) => setOrder(clickedOrder(order, next, DOWNLOADS_USUALLY_DESCENDING))}
              />
            </div>
            <div role="rowgroup" className="dl-table-body">
              {visible.map((torrent) => (
                <DownloadRow
                  key={torrent.hash}
                  torrent={torrent}
                  match={matches[torrent.hash]}
                  showQueue={queueColumn}
                  onMore={openActions}
                  onToggleRunning={toggleRunning}
                  busy={pauseResume.busy(torrent.hash)}
                  disabled={offline}
                  selected={selected ? selected.has(torrent.hash) : undefined}
                  onToggle={toggleSelected}
                />
              ))}
            </div>
          </div>
        ) : (
          <ul ref={grid ? undefined : list} className={grid ? 'ks-poster-grid' : 'downloads-list'}>
            {visible.map((torrent) => {
              const Item = grid ? DownloadCard : DownloadItem
              return (
                <Item
                  key={torrent.hash}
                  torrent={torrent}
                  match={matches[torrent.hash]}
                  showQueue={sort === 'priority'}
                  onMore={openActions}
                  onToggleRunning={isDesktop || !grid ? toggleRunning : undefined}
                  swiped={swiped.has(torrent.hash)}
                  onDelete={deleteTorrent}
                  busy={pauseResume.busy(torrent.hash)}
                  disabled={offline}
                  selected={selected ? selected.has(torrent.hash) : undefined}
                  onToggle={toggleSelected}
                />
              )
            })}
          </ul>
        )}
      </section>
      {isDesktop && sortAnchor && (
        <SortMenu
          anchor={sortAnchor}
          value={sort}
          onChange={pickSort}
          onClose={() => setSortAnchor(null)}
        />
      )}
      <SortSheet
        open={sortOpen && !isDesktop}
        value={sort}
        onChange={pickSort}
        type={type}
        onTypeChange={setType}
        onClose={() => setSortOpen(false)}
      />
      <SheetPresence>
        {actionsTorrent && (
          <TorrentActionsSheet
            torrent={actionsTorrent}
            match={matches[actionsTorrent.hash]}
            offline={offline}
            anchor={actionsAnchor}
            at={actionsAt}
            poster={view === 'list' ? 'w92' : undefined}
            onClose={() => actions.close()}
            onDelete={() => fromMenu((done) => remove.open([actionsTorrent], done))}
            onMove={() => fromMenu((done) => move.open(actionsTorrent.hash, done))}
            onRecheck={() => fromMenu((done) => recheck.open(actionsTorrent.hash, done))}
            onSpeedLimits={() => fromMenu((done) => limits.open(actionsTorrent.hash, done))}
            onChangeTitle={() => fromMenu((done) => retitle.open(actionsTorrent.hash, done))}
            onMediaNames={() => fromMenu((done) => names.open(actionsTorrent.hash, done))}
          />
        )}
      </SheetPresence>
      {move.element}
      {names.element}
      {retitle.element}
      {selecting && (
        <BulkActionsBar
          torrents={selectedVisible}
          label={t('downloads.selected', { count: selectedVisible.length })}
          offline={offline}
          onDone={() => setSelected(null)}
          onDelete={() => remove.open(selectedVisible)}
        />
      )}
      {recheck.element}
      {limits.element}
      {remove.element}
    </main>
  )
}

/**
 * The phone's alternative speed limits switch in the title row, with a toast when a switch fails and one
 * that says the limits in force once they're on.
 * Rendered only on phones, so it owns the switch there; on desktop the sidebar's card does.
 */
function AltSpeedButton({ main }: { main: MainDataState }) {
  const { t } = useTranslation()
  const altSpeed = useAltSpeedSwitch(main)
  if (altSpeed.on === undefined) return null
  return (
    <IconButton
      icon="turtle"
      label={t('speedLimits.alt')}
      active={altSpeed.on}
      disabled={altSpeed.disabled}
      iconSize={22}
      onClick={altSpeed.toggle}
    />
  )
}
