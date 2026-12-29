import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { Torrent } from '../api/qbittorrent'
import { stubDesktop } from '../lib/stubDesktop'
import { namesTheFailedLink } from '../test/failedLinks'
import { PassedState, passedState, renderWithRouter, saying } from '../test/render'
import type { TitleMatch } from '../torrents/titleLookup'
import * as titleMatches from '../torrents/useTitleMatches'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { TorrentActionsSheet, type TorrentActionsSheetProps } from './TorrentActionsSheet'
import { usePauseResume } from './usePauseResume'
import { useReannounce } from './useReannounce'
import { useTorrentRequests } from '../torrents/useTorrentRequests'
import { SheetPresence } from '../components/Sheet'
import { ICONS } from '../components/Icon/icons'

/** The icon an item draws, by its path. */
const iconOf = (item: HTMLElement) => item.querySelector('path')?.getAttribute('d')

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  stopTorrents: vi.fn(),
  startTorrents: vi.fn(),
  reannounceTorrents: vi.fn(),
  recheckTorrents: vi.fn(),
  setForceStart: vi.fn(),
}))

vi.mock('../torrents/useTitleMatches', async (importOriginal) => ({
  ...(await importOriginal<typeof titleMatches>()),
  chooseTitle: vi.fn(),
}))

const TORRENT = { hash: 'b1', name: 'Inception.2010.1080p', state: 'stoppedDL', progress: 0.3 } as Torrent
const MATCH: TitleMatch = { type: 'movie', id: 27205, title: 'Inception', year: 2010, posterPath: null }

/**
 * Sends the torrent's requests from another place under the same requests: a resume (a row's button),
 * a reannounce (the menu on another screen), a recheck and a delete (confirmations).
 */
function Elsewhere({ torrent = TORRENT }: { torrent?: Torrent }) {
  const pauseResume = usePauseResume()
  const reannounce = useReannounce()
  const requests = useTorrentRequests()
  return (
    <>
      <button type="button" onClick={() => void requests.send(REQUEST_KINDS.delete, torrent, false, () => new Promise(() => {}))}>
        Delete elsewhere
      </button>
      <button type="button" onClick={() => void pauseResume.toggle(torrent)}>
        Resume elsewhere
      </button>
      <button type="button" onClick={() => void reannounce.reannounce(torrent)}>
        Reannounce elsewhere
      </button>
      <button
        type="button"
        onClick={() => void requests.send(REQUEST_KINDS.recheck, torrent, true, (hashes) => api.recheckTorrents(hashes))}
      >
        Recheck elsewhere
      </button>
      <button type="button" onClick={() => void requests.send(REQUEST_KINDS.autoManagement, torrent, true, () => new Promise(() => {}))}>
        Keep in the category’s folder elsewhere
      </button>
    </>
  )
}

function renderActions(props: Partial<TorrentActionsSheetProps> = {}) {
  const anchor = document.createElement('button')
  document.body.append(anchor)
  const handlers = {
    onClose: vi.fn(),
    onDelete: vi.fn(),
    onMove: vi.fn(),
    onRecheck: vi.fn(),
    onSpeedLimits: vi.fn(),
    onChangeTitle: vi.fn(),
    onMediaNames: vi.fn(),
  }
  const { unmount } = renderWithRouter(
    <TorrentRequestsProvider>
      <Elsewhere torrent={props.torrent} />
      <SheetPresence>
        <TorrentActionsSheet torrent={TORRENT} match={MATCH} offline={false} anchor={anchor} {...handlers} {...props} />
      </SheetPresence>
    </TorrentRequestsProvider>,
  )
  return { ...handlers, unmount }
}

beforeEach(() => {
  vi.resetAllMocks()
  stubDesktop()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('the link to the title’s page', () => {
  it.each([
    { layout: 'a phone', role: 'link', poster: 'w185' },
    { layout: 'desktop', role: 'menuitem', poster: 'w342' },
    { layout: 'desktop, from the table', role: 'menuitem', poster: 'w92', shown: 'w92' },
  ] as const)('hands over what the row knows of the title, with the poster shown on $layout (#900)', async ({ layout, role, poster, ...from }) => {
    stubDesktop(layout !== 'a phone')
    renderWithRouter(
      <Routes>
        <Route
          path="/"
          element={
            <TorrentRequestsProvider>
              <SheetPresence>
                <TorrentActionsSheet
                  torrent={TORRENT}
                  match={MATCH}
                  offline={false}
                  anchor={document.body}
                  poster={'shown' in from ? from.shown : undefined}
                  onClose={vi.fn()}
                  onDelete={vi.fn()}
                  onMove={vi.fn()}
                  onRecheck={vi.fn()}
                  onSpeedLimits={vi.fn()}
                  onChangeTitle={vi.fn()}
                />
              </SheetPresence>
            </TorrentRequestsProvider>
          }
        />
        <Route path="/title/:type/:id" element={<PassedState />} />
      </Routes>,
    )
    await userEvent.click(screen.getByRole(role, { name: 'Movie page' }))
    expect(passedState()).toEqual({ start: MATCH, startPoster: poster })
  })
})

describe('TorrentActionsSheet on desktop', () => {
  it('leaves the speed limits to the sheet its screen opens, even while a resume is in flight', async () => {
    vi.mocked(api.startTorrents).mockReturnValue(new Promise(() => {}))
    const handlers = renderActions()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Resume' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Speed limits' }))
    expect(handlers.onSpeedLimits).toHaveBeenCalled()
  })

  it('turns the speed limits off while qBittorrent is unreachable', () => {
    renderActions({ offline: true })
    expect(screen.getByRole('menuitem', { name: 'Speed limits' })).toBeDisabled()
  })

  it('says the torrent’s own limits under Speed limits, and nothing without them', () => {
    const { unmount } = renderActions({ torrent: { ...TORRENT, dl_limit: 5_000_000, up_limit: -1 } })
    expect(screen.getByRole('menuitem', { name: 'Speed limits' })).toHaveAccessibleDescription('Download up to 5\u00a0MB/\u2060s')
    unmount()

    renderActions({ torrent: { ...TORRENT, dl_limit: 0, up_limit: -1 } })
    expect(screen.getByRole('menuitem', { name: 'Speed limits' })).not.toHaveAccessibleDescription()
  })

  it('is a menu: resume, reannounce, recheck, speed limits, details, the title page, fix match, move, names, delete', async () => {
    vi.mocked(api.startTorrents).mockResolvedValue()
    const handlers = renderActions()
    const menu = screen.getByRole('menu', { name: 'More actions: Inception' })
    const names = [
      'Resume',
      'Reannounce',
      'Force recheck',
      'Speed limits',
      'Open details',
      'Movie page',
      'Fix match',
      'Move files…',
      'Name for a media server',
      'Delete',
    ]
    const items = within(menu).getAllByRole('menuitem')
    expect(items).toHaveLength(names.length)
    names.forEach((name, index) => expect(items[index]).toHaveAccessibleName(name))
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Resume' }))
    expect(api.startTorrents).toHaveBeenCalledWith(['b1'])
    expect(handlers.onClose).toHaveBeenCalled()
  })

  it('offers Download now for a queued download, right after Pause, which starts it past the queue and closes', async () => {
    vi.mocked(api.setForceStart).mockResolvedValue()
    const handlers = renderActions({ torrent: { ...TORRENT, state: 'queuedDL', force_start: false } })
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem')
    expect(items[0]).toHaveAccessibleName('Pause')
    expect(items[1]).toHaveAccessibleName('Download now')
    expect(iconOf(items[1])).toBe(ICONS['move-top'])
    // Why it runs past the limits is said only for a torrent already past them.
    expect(items[1]).toHaveAccessibleDescription('')
    await userEvent.click(items[1])
    expect(api.setForceStart).toHaveBeenCalledWith(['b1'], true)
    expect(handlers.onClose).toHaveBeenCalled()
  })

  it('offers Seed now for a finished torrent the queue holds back', () => {
    renderActions({ torrent: { ...TORRENT, state: 'queuedUP', progress: 1, force_start: false } })
    expect(screen.getByRole('menuitem', { name: 'Seed now' })).toBeInTheDocument()
  })

  it('offers Back to the queue for a torrent started past it, saying it runs past the seeding limits too', async () => {
    vi.mocked(api.setForceStart).mockResolvedValue()
    renderActions({ torrent: { ...TORRENT, state: 'forcedUP', progress: 1, force_start: true } })
    const item = screen.getByRole('menuitem', { name: 'Back to the queue' })
    expect(item).toHaveAccessibleDescription('Runs past the queue and the seeding limits')
    // The queue's list, not an arrow like Download now's.
    expect(iconOf(item)).toBe(ICONS.list)
    await userEvent.click(item)
    expect(api.setForceStart).toHaveBeenCalledWith(['b1'], false)
  })

  it('offers nothing for the queue to a torrent it doesn’t hold back', () => {
    renderActions({ torrent: { ...TORRENT, state: 'downloading', force_start: false } })
    expect(screen.queryByRole('menuitem', { name: /now|queue/ })).not.toBeInTheDocument()
  })

  it('turns Download now off while qBittorrent is unreachable, and the other items while it’s sent', async () => {
    let answer = () => {}
    vi.mocked(api.setForceStart).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const queued = { ...TORRENT, state: 'queuedDL', force_start: false } as Torrent
    const { unmount } = renderActions({ torrent: queued, offline: true })
    expect(screen.getByRole('menuitem', { name: 'Download now' })).toBeDisabled()
    unmount()
    renderActions({ torrent: queued })
    await userEvent.click(screen.getByRole('menuitem', { name: 'Download now' }))
    expect(screen.getByRole('menuitem', { name: 'Pause' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Download now' })).toBeDisabled()
    await act(async () => answer())
  })

  it('reannounces a running torrent right away, then closes and says so', async () => {
    vi.mocked(api.reannounceTorrents).mockResolvedValue()
    const handlers = renderActions({ torrent: { ...TORRENT, state: 'stalledDL' } })
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reannounce' }))
    expect(api.reannounceTorrents).toHaveBeenCalledWith(['b1'])
    expect(await screen.findByRole('status', { name: saying('Announced to the trackers') })).toBeInTheDocument()
    expect(handlers.onClose).toHaveBeenCalled()
  })

  it('turns the items off while a reannounce or a recheck sent from elsewhere is in flight, then says how a reannounce went', async () => {
    let refuse = () => {}
    vi.mocked(api.reannounceTorrents).mockReturnValue(new Promise((_resolve, reject) => (refuse = () => reject(new Error('500')))))
    let answer = () => {}
    vi.mocked(api.recheckTorrents).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderActions({ torrent: { ...TORRENT, state: 'stalledDL' } })
    await userEvent.click(screen.getByRole('button', { name: 'Recheck elsewhere' }))
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).toBeDisabled()
    await act(async () => answer())
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: 'Reannounce elsewhere' }))
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Pause' })).toBeDisabled()
    await act(async () => refuse())
    expect(await screen.findByRole('alert', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).not.toBeInTheDocument()
    expect(api.reannounceTorrents).toHaveBeenCalledOnce()
  })

  it('leaves the recheck to the confirmation its screen opens', async () => {
    const handlers = renderActions({ torrent: { ...TORRENT, state: 'stalledDL' } })
    await userEvent.click(screen.getByRole('menuitem', { name: 'Force recheck' }))
    expect(handlers.onRecheck).toHaveBeenCalled()
    expect(api.recheckTorrents).not.toHaveBeenCalled()
  })

  it('reannounces only a running torrent and rechecks only one with data that isn’t being checked, saying why not', () => {
    const { unmount } = renderActions()
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).toHaveAccessibleDescription('Only while downloading or seeding')
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toBeEnabled()
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).not.toHaveAccessibleDescription()
    unmount()

    const checking = renderActions({ torrent: { ...TORRENT, state: 'checkingDL' } })
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toHaveAccessibleDescription('Already being checked')
    checking.unmount()

    // qBittorrent stops a torrent in error, so it isn't announcing; its data can be checked.
    const errored = renderActions({ torrent: { ...TORRENT, state: 'missingFiles' } })
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toBeEnabled()
    errored.unmount()

    // A magnet link added paused or queued has no metadata either, though its state doesn't say so.
    const stoppedMagnet = renderActions({ torrent: { ...TORRENT, state: 'stoppedDL', total_size: -1 } })
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toHaveAccessibleDescription('Once the magnet link has its metadata')
    stoppedMagnet.unmount()

    // A magnet still fetching its metadata has peers to find but no data to check.
    renderActions({ torrent: { ...TORRENT, state: 'metaDL', total_size: -1 } })
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).toBeEnabled()
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).not.toHaveAccessibleDescription()
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toHaveAccessibleDescription('Once the magnet link has its metadata')
  })

  it('turns reannounce and recheck off while qBittorrent is unreachable', () => {
    renderActions({ torrent: { ...TORRENT, state: 'stalledDL' }, offline: true })
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toBeDisabled()
  })

  it('turns the other items off while a reannounce is pending', async () => {
    vi.mocked(api.reannounceTorrents).mockReturnValue(new Promise(() => {}))
    renderActions({ torrent: { ...TORRENT, state: 'stalledDL' } })
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reannounce' }))
    expect(screen.getByRole('menuitem', { name: 'Pause' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Reannounce' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toBeDisabled()
  })

  it('has one item for the match: Fix match with a title, Match title without one, each opening the title search', async () => {
    const handlers = renderActions()
    const menu = screen.getByRole('menu', { name: 'More actions: Inception' })
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Fix match' }))
    expect(handlers.onChangeTitle).toHaveBeenCalledOnce()
    expect(within(menu).queryByRole('menuitem', { name: 'Match title' })).not.toBeInTheDocument()
    handlers.unmount()

    const none = renderActions({ match: null })
    const unmatched = screen.getByRole('menu', { name: 'More actions: Inception.2010.1080p' })
    await userEvent.click(within(unmatched).getByRole('menuitem', { name: 'Match title' }))
    expect(none.onChangeTitle).toHaveBeenCalledOnce()
    expect(within(unmatched).queryByRole('menuitem', { name: 'Fix match' })).not.toBeInTheDocument()
  })

  it('highlights Match title only when no title was found, not with a title or while it’s still unknown', () => {
    const titled = renderActions()
    // `is-highlight` is what puts the item in the accent; no role or attribute says it.
    expect(screen.getByRole('menuitem', { name: 'Fix match' })).not.toHaveClass('is-highlight')
    titled.unmount()
    const unknown = renderActions({ match: undefined })
    expect(screen.getByRole('menuitem', { name: 'Match title' })).not.toHaveClass('is-highlight')
    unknown.unmount()
    renderActions({ match: null })
    expect(screen.getByRole('menuitem', { name: 'Match title' })).toHaveClass('is-highlight')
  })

  it('turns off everything that sends something for a torrent being deleted', async () => {
    const { unmount } = renderActions({ torrent: { ...TORRENT, state: 'stalledDL' } })
    await userEvent.click(screen.getByRole('button', { name: 'Delete elsewhere' }))
    for (const name of ['Pause', 'Reannounce', 'Force recheck', 'Speed limits', 'Fix match', 'Move files…', 'Name for a media server', 'Delete']) {
      expect(screen.getByRole('menuitem', { name })).toBeDisabled()
    }
    unmount()

    // A title saved after the delete would stay for a torrent that's gone.
    renderActions({ match: null })
    await userEvent.click(screen.getByRole('button', { name: 'Delete elsewhere' }))
    expect(screen.getByRole('menuitem', { name: 'Match title' })).toBeDisabled()
  })

  it('shows a failure under the items, not in a toast as well', async () => {
    vi.mocked(api.startTorrents).mockRejectedValue(new Error('500'))
    renderActions()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Resume' }))
    expect(await screen.findByRole('alert', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).not.toBeInTheDocument()
  })

  it.each([
    { item: 'Resume', torrent: TORRENT, call: api.startTorrents },
    { item: 'Reannounce', torrent: { ...TORRENT, state: 'uploading' } as const, call: api.reannounceTorrents },
    { item: 'Download now', torrent: { ...TORRENT, state: 'queuedDL', force_start: false } as const, call: api.setForceStart },
  ])('drops the failure it shows when $item is sent again', async ({ item, torrent, call }) => {
    vi.mocked(call).mockRejectedValueOnce(new Error('500')).mockReturnValueOnce(new Promise(() => {}))
    renderActions({ torrent })
    await userEvent.click(screen.getByRole('menuitem', { name: item }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('menuitem', { name: item }))
    expect(call).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('turns Resume off while one sent from elsewhere is in flight, then says how it went', async () => {
    let refuse = () => {}
    vi.mocked(api.startTorrents).mockReturnValue(new Promise((_resolve, reject) => (refuse = () => reject(new Error('500')))))
    renderActions()
    await userEvent.click(screen.getByRole('button', { name: 'Resume elsewhere' }))
    expect(screen.getByRole('menuitem', { name: 'Resume' })).toBeDisabled()
    expect(screen.getByRole('menuitem', { name: 'Force recheck' })).toBeDisabled()

    await act(async () => refuse())
    expect(screen.getByRole('alert', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Resume' })).toBeEnabled()
    expect(api.startTorrents).toHaveBeenCalledOnce()
  })

  it('opens Move files', async () => {
    const handlers = renderActions()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Move files…' }))
    expect(handlers.onMove).toHaveBeenCalled()
  })

  it('waits with Move files while automatic management is on its way, which would undo the move', async () => {
    renderActions()
    expect(screen.getByRole('menuitem', { name: 'Move files…' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Keep in the category’s folder elsewhere' }))
    expect(screen.getByRole('menuitem', { name: 'Move files…' })).toBeDisabled()
  })

  it('needs qBittorrent to move files', () => {
    renderActions({ offline: true })
    expect(screen.getByRole('menuitem', { name: 'Move files…' })).toBeDisabled()
  })

  it('offers Name for a media server after Move files for a torrent matched to a movie, and opens it', async () => {
    const onMediaNames = vi.fn()
    renderActions({ onMediaNames })
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem')
    const names = screen.getByRole('menuitem', { name: 'Name for a media server' })
    expect(items.indexOf(names)).toBe(items.indexOf(screen.getByRole('menuitem', { name: 'Move files…' })) + 1)
    await userEvent.click(names)
    expect(onMediaNames).toHaveBeenCalled()
  })

  it('offers Name for a media server for a series too', () => {
    renderActions({ match: { ...MATCH, type: 'tv' }, onMediaNames: vi.fn() })
    expect(screen.getByRole('menuitem', { name: 'Name for a media server' })).toBeInTheDocument()
  })

  it('doesn’t offer Name for a media server for a torrent without a title', () => {
    for (const match of [null, undefined]) {
      const { unmount } = renderActions({ match, onMediaNames: vi.fn() })
      expect(screen.queryByRole('menuitem', { name: 'Name for a media server' })).not.toBeInTheDocument()
      unmount()
    }
  })

  it('needs qBittorrent and the torrent’s files to name them, saying why under the item', () => {
    const { unmount } = renderActions({ offline: true, onMediaNames: vi.fn() })
    expect(screen.getByRole('menuitem', { name: 'Name for a media server' })).toBeDisabled()
    unmount()

    renderActions({ torrent: { ...TORRENT, total_size: -1 }, onMediaNames: vi.fn() })
    const names = screen.getByRole('menuitem', { name: 'Name for a media server' })
    expect(names).toBeDisabled()
    expect(names).toHaveAccessibleDescription('Once the magnet link has its metadata')
  })
})

describe('TorrentActionsSheet on a phone', () => {
  beforeEach(() => {
    stubDesktop(false)
  })

  it('is a sheet without an anchor or on a phone', async () => {
    const handlers = renderActions()
    expect(screen.getByRole('dialog', { name: 'Inception' })).toBeInTheDocument()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Move files…' }))
    expect(handlers.onMove).toHaveBeenCalled()
  })

  it('offers Download now on a phone too, and Back to the queue with why under it', async () => {
    vi.mocked(api.setForceStart).mockResolvedValue()
    const { unmount } = renderActions({ torrent: { ...TORRENT, state: 'queuedDL', force_start: false } })
    const now = screen.getByRole('button', { name: 'Download now' })
    expect(iconOf(now)).toBe(ICONS['move-top'])
    await userEvent.click(now)
    expect(api.setForceStart).toHaveBeenCalledWith(['b1'], true)
    unmount()
    renderActions({ torrent: { ...TORRENT, state: 'forcedDL', force_start: true } })
    const back = screen.getByRole('button', { name: 'Back to the queue' })
    expect(back).toHaveAccessibleDescription('Runs past the queue and the seeding limits')
    expect(iconOf(back)).toBe(ICONS.list)
  })

  it('turns Download now off on a phone while qBittorrent is unreachable, and while it’s sent', async () => {
    vi.mocked(api.setForceStart).mockReturnValue(new Promise(() => {}))
    const queued = { ...TORRENT, state: 'queuedDL', force_start: false } as Torrent
    const { unmount } = renderActions({ torrent: queued, offline: true })
    expect(screen.getByRole('button', { name: 'Download now' })).toBeDisabled()
    unmount()
    renderActions({ torrent: queued })
    await userEvent.click(screen.getByRole('button', { name: 'Download now' }))
    expect(screen.getByRole('button', { name: 'Download now' })).toBeDisabled()
  })

  it('marks a torrent started past the queue on the status in its header, on a phone', () => {
    renderActions({ torrent: { ...TORRENT, state: 'forcedDL', force_start: true } })
    expect(screen.getByRole('img', { name: 'Past the queue' })).toBeInTheDocument()
  })

  it('turns off everything that sends something for a torrent being deleted on a phone too', async () => {
    const { unmount } = renderActions({ torrent: { ...TORRENT, state: 'stalledDL' } })
    await userEvent.click(screen.getByRole('button', { name: 'Delete elsewhere' }))
    const sheet = screen.getByRole('dialog', { name: 'Inception' })
    for (const name of ['Pause', 'Reannounce', 'Force recheck', 'Speed limits', 'Fix match', 'Move files…', 'Name for a media server', 'Delete']) {
      expect(within(sheet).getByRole('button', { name })).toBeDisabled()
    }
    unmount()

    renderActions({ match: null })
    await userEvent.click(screen.getByRole('button', { name: 'Delete elsewhere' }))
    expect(within(screen.getByRole('dialog', { name: 'Inception.2010.1080p' })).getByRole('button', { name: 'Match title' })).toBeDisabled()
  })

  it('has one row for the match on a phone too: Fix match with a title, Match title without one', async () => {
    const handlers = renderActions()
    const sheet = screen.getByRole('dialog', { name: 'Inception' })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Fix match' }))
    expect(handlers.onChangeTitle).toHaveBeenCalledOnce()
    expect(within(sheet).queryByRole('button', { name: 'Match title' })).not.toBeInTheDocument()
    handlers.unmount()

    const none = renderActions({ match: null })
    const unmatched = screen.getByRole('dialog', { name: 'Inception.2010.1080p' })
    await userEvent.click(within(unmatched).getByRole('button', { name: 'Match title' }))
    expect(none.onChangeTitle).toHaveBeenCalledOnce()
    expect(within(unmatched).queryByRole('button', { name: 'Fix match' })).not.toBeInTheDocument()
  })

  it('highlights the Match title row only when no title was found, on a phone too', () => {
    const titled = renderActions()
    // `is-highlight` is what puts the row in the accent; no role or attribute says it.
    expect(screen.getByRole('button', { name: 'Fix match' })).not.toHaveClass('is-highlight')
    titled.unmount()
    const unknown = renderActions({ match: undefined })
    expect(screen.getByRole('button', { name: 'Match title' })).not.toHaveClass('is-highlight')
    unknown.unmount()
    renderActions({ match: null })
    expect(screen.getByRole('button', { name: 'Match title' })).toHaveClass('ks-row-btn', 'is-highlight')
  })

  it('offers Name for a media server on a phone too, off without the torrent’s files', async () => {
    const onMediaNames = vi.fn()
    const { unmount } = renderActions({ onMediaNames })
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Inception' })).getByRole('button', { name: 'Name for a media server' }))
    expect(onMediaNames).toHaveBeenCalled()
    unmount()

    renderActions({ torrent: { ...TORRENT, total_size: -1 }, onMediaNames })
    const names = within(screen.getByRole('dialog', { name: 'Inception' })).getByRole('button', { name: 'Name for a media server' })
    expect(names).toBeDisabled()
    expect(names).toHaveAccessibleDescription('Once the magnet link has its metadata')
  })

  it('needs qBittorrent to name files for a media server on a phone too', () => {
    renderActions({ offline: true, onMediaNames: vi.fn() })
    expect(screen.getByRole('button', { name: 'Name for a media server' })).toBeDisabled()
  })

  it('waits with Move files while automatic management is on its way, on a phone too', async () => {
    renderActions()
    await userEvent.click(screen.getByRole('button', { name: 'Keep in the category’s folder elsewhere' }))
    expect(screen.getByRole('button', { name: 'Move files…' })).toBeDisabled()
  })

  it('needs qBittorrent to move files on a phone too', () => {
    renderActions({ offline: true })
    expect(screen.getByRole('button', { name: 'Move files…' })).toBeDisabled()
  })

  it('leaves the speed limits to the sheet its screen opens, and turns them off while qBittorrent is unreachable', async () => {
    const handlers = renderActions()
    await userEvent.click(screen.getByRole('button', { name: 'Speed limits' }))
    expect(handlers.onSpeedLimits).toHaveBeenCalled()
    handlers.unmount()

    renderActions({ offline: true })
    expect(screen.getByRole('button', { name: 'Speed limits' })).toBeDisabled()
  })

  it('says the torrent’s own limits under Speed limits on a phone too, and nothing without them', () => {
    const { unmount } = renderActions({ torrent: { ...TORRENT, dl_limit: 0, up_limit: 500_000 } })
    expect(screen.getByRole('button', { name: 'Speed limits' })).toHaveAccessibleDescription('Upload up to 500\u00a0KB/\u2060s')
    unmount()

    renderActions({ torrent: { ...TORRENT, dl_limit: -1, up_limit: 0 } })
    expect(screen.getByRole('button', { name: 'Speed limits' })).not.toHaveAccessibleDescription()
  })

  it('says under a sheet row why it’s off', () => {
    renderActions({ torrent: { ...TORRENT, state: 'queuedDL', total_size: -1 } })
    const sheet = screen.getByRole('dialog', { name: 'Inception' })
    const recheck = within(sheet).getByRole('button', { name: 'Force recheck' })
    expect(recheck).toBeDisabled()
    expect(recheck).toHaveAccessibleDescription('Once the magnet link has its metadata')
    expect(within(sheet).getByRole('button', { name: 'Reannounce' })).toHaveAccessibleDescription('Only while downloading or seeding')
  })

  it('a failed reannounce shows the error in the sheet and doesn’t report success', async () => {
    vi.mocked(api.reannounceTorrents).mockRejectedValue(new Error('500'))
    const handlers = renderActions({ torrent: { ...TORRENT, state: 'uploading' } })
    const sheet = screen.getByRole('dialog', { name: 'Inception' })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Reannounce' }))
    expect(api.reannounceTorrents).toHaveBeenCalledWith(['b1'])
    expect(await within(sheet).findByRole('alert', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    // Pinned apart from the items, which scroll under it (#869).
    expect(within(within(sheet).getByRole('alert').parentElement!).queryByRole('button')).not.toBeInTheDocument()
    expect(handlers.onClose).not.toHaveBeenCalled()
    expect(screen.queryByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).not.toBeInTheDocument()
  })
})

namesTheFailedLink('The More menu, when an action it shows fails', {
  service: 'qbittorrent',
  show: async (error) => {
    vi.mocked(api.startTorrents).mockRejectedValue(error)
    renderActions()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Resume' }))
    return screen.findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})
