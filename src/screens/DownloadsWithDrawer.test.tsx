import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes, useNavigate } from 'react-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as matchesApi from '../api/matches'
import * as api from '../api/qbittorrent'
import type { Torrent } from '../api/qbittorrent'
import * as tmdb from '../api/tmdb'
import { stubDesktop } from '../lib/stubDesktop'
import { resetSettings, updateSettings } from '../settings/settings'
import { DUNE_TORRENT, duneFiles, mainData, searchPage, title } from '../test/fixtures'
import { held } from '../test/held'
import { findToastOnPage, qbittorrentDown, renderWithRouter, saying, Where, where } from '../test/render'
import { stubShowPopover } from '../test/showPopover'
import { MainDataProvider } from '../torrents/MainDataProvider'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { POLL_INTERVAL_MS } from '../torrents/pollIntervals'
import * as serverMatches from '../torrents/serverMatches'
import { clearTitleMatchCache } from '../torrents/useTitleMatches'
import { DownloadsWithDrawer } from './DownloadsWithDrawer'
import { TorrentDetails } from './TorrentDetails'

vi.mock('../api/qbittorrent', async (importOriginal) => {
  const actual = await importOriginal<typeof api>()
  return {
    ...actual,
    getMainData: vi.fn(),
    getTorrentTrackers: vi.fn(),
    getTorrentFiles: vi.fn(),
    getTorrents: vi.fn(),
    toggleFirstLastPiecePrio: vi.fn(),
    setFilePriority: vi.fn(),
    startTorrents: vi.fn(),
    stopTorrents: vi.fn(),
    deleteTorrents: vi.fn(),
    setSpeedLimits: vi.fn(),
    recheckTorrents: vi.fn(),
  }
})

vi.mock('../api/tmdb', async (importOriginal) => {
  const actual = await importOriginal<typeof tmdb>()
  return { ...actual, getMovie: vi.fn(), searchTitles: vi.fn() }
})

vi.mock('../api/matches', async (importOriginal) => ({
  ...(await importOriginal<typeof matchesApi>()),
  getMatches: vi.fn(),
  saveMatches: vi.fn(),
}))

vi.mock('../torrents/serverMatches', async (importOriginal) => ({
  ...(await importOriginal<typeof serverMatches>()),
  forgetMatches: vi.fn(),
}))

const getMainData = vi.mocked(api.getMainData)
const getTorrentTrackers = vi.mocked(api.getTorrentTrackers)
const getTorrentFiles = vi.mocked(api.getTorrentFiles)
const setFilePriority = vi.mocked(api.setFilePriority)
const startTorrents = vi.mocked(api.startTorrents)
const stopTorrents = vi.mocked(api.stopTorrents)
const deleteTorrents = vi.mocked(api.deleteTorrents)

const snapshot = (fields: Partial<Torrent> = {}) => mainData([{ ...DUNE_TORRENT, ...fields }])

function TitlePage() {
  const navigate = useNavigate()
  return <button onClick={() => void navigate(-1)}>Back from the title</button>
}

function Forward() {
  const navigate = useNavigate()
  return <button onClick={() => void navigate(1)}>Forward</button>
}

/** The desktop routes as App sets them up, under the shared poll and requests. */
function renderApp(entries: string[]) {
  return renderWithRouter(
    <MainDataProvider onUnauthorized={vi.fn()}>
      <TorrentRequestsProvider>
        <Routes>
          <Route element={<DownloadsWithDrawer onSessionLost={vi.fn()} />}>
            <Route index />
            <Route path="torrent/:hash" />
          </Route>
          <Route path="title/:type/:id" element={<TitlePage />} />
        </Routes>
        <Where />
        <Forward />
      </TorrentRequestsProvider>
    </MainDataProvider>,
    entries,
  )
}

/** Hands the poll's clock to the test, which moves it on with `nextPoll`: it's 2 s between polls. */
function holdPolls() {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    // The poll stops on a timer once its screens are gone, else it would go on into the next test.
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })
}
const nextPoll = () => act(async () => void (await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)))

/** The drawer's content alone, told to close after a delete and still here: Back closes a drawer later. */
function renderDetails() {
  const onDeleted = vi.fn()
  renderWithRouter(
    <MainDataProvider onUnauthorized={vi.fn()}>
      <TorrentRequestsProvider>
        <TorrentDetails hash="dune" onClose={vi.fn()} onDeleted={onDeleted} titleId="title" />
      </TorrentRequestsProvider>
    </MainDataProvider>,
  )
  return onDeleted
}

beforeEach(() => {
  vi.resetAllMocks()
  clearTitleMatchCache()
  serverMatches.resetServerMatches()
  resetSettings()
  updateSettings({ downloadsDesktopView: 'list' })
  vi.mocked(matchesApi.getMatches).mockResolvedValue({})
  vi.mocked(matchesApi.saveMatches).mockImplementation(async (changes) => changes as matchesApi.Matches)
  getMainData.mockResolvedValue(snapshot())
  vi.mocked(tmdb.getMovie).mockResolvedValue({
    id: 693134,
    title: 'Dune: Part Two',
    original_title: 'Dune: Part Two',
    release_date: '2024-02-27',
    poster_path: '/dune.jpg',
  } as Awaited<ReturnType<typeof tmdb.getMovie>>)
  getTorrentFiles.mockResolvedValue([])
  getTorrentTrackers.mockResolvedValue([])
  setFilePriority.mockResolvedValue()
  startTorrents.mockResolvedValue()
  stopTorrents.mockResolvedValue()
  deleteTorrents.mockResolvedValue()
  stubDesktop()
})

describe('the details drawer on desktop', () => {
  it('shows the torrent in a modal drawer over Downloads, sharing one poll', async () => {
    renderApp(['/torrent/dune'])
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    expect(drawer).toHaveAttribute('aria-modal', 'true')
    expect(within(drawer).getByRole('heading', { level: 2, name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(within(drawer).getByText('42%')).toBeInTheDocument()
    expect(within(drawer).getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    expect(within(drawer).getByRole('button', { name: 'Close' })).toHaveFocus()
    expect(screen.getByRole('table', { name: 'Downloads' })).toBeInTheDocument()
    expect(getMainData).toHaveBeenCalledTimes(1)
  })

  it('opens from a row and goes back to the list on Escape, focus back on the row', async () => {
    renderApp(['/'])
    const link = await screen.findByRole('link', { name: /^Dune: Part Two/ })
    await userEvent.click(link)
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    expect(where()).toBe('/torrent/dune')

    fireEvent(drawer, new Event('cancel', { cancelable: true }))
    expect(await screen.findByText('/')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(link).toHaveFocus()
  })

  it('keeps the list filtered under it, also on Back from the title it links to', async () => {
    renderApp(['/'])
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Filter by name' }), 'dune')
    await userEvent.click(await screen.findByRole('link', { name: /^Dune: Part Two/ }))
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    await userEvent.click(within(drawer).getByRole('button', { name: /^More actions: Dune/ }))
    await userEvent.click(within(drawer).getByRole('menuitem', { name: 'Movie page' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Back from the title' }))
    await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    expect(screen.getByRole('searchbox', { name: 'Filter by name' })).toHaveValue('dune')
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('searchbox', { name: 'Filter by name' })).toHaveValue('dune')
  })

  it('leaves the list as it’s filtered now under it on Forward, and once its torrent is deleted', async () => {
    renderApp(['/'])
    const field = await screen.findByRole('searchbox', { name: 'Filter by name' })
    await userEvent.type(field, 'dune')
    await userEvent.click(await screen.findByRole('link', { name: /^Dune: Part Two/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }))
    await userEvent.clear(field)
    await userEvent.type(field, 'part')
    await userEvent.click(screen.getByText('Forward'))
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    expect(field).toHaveValue('part')

    await userEvent.click(within(drawer).getByRole('button', { name: /^More actions: Dune/ }))
    await userEvent.click(within(drawer).getByRole('menuitem', { name: 'Delete' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Dune: Part Two' })).not.toBeInTheDocument())
    expect(field).toHaveValue('part')
  })

  it('closes with the Close button and a click on the backdrop', async () => {
    renderApp(['/', '/torrent/dune'])
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }))
    expect(where()).toBe('/')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: /^Dune: Part Two/ }))
    await userEvent.click(await screen.findByRole('dialog'))
    expect(where()).toBe('/')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  describe('sliding out as it closes', () => {
    const picture = () => document.querySelector('.ks-drawer.is-leaving')

    // jsdom has no popovers and no animations: the picture stays, its slide never ending here.
    beforeEach(() => {
      const { restore } = stubShowPopover()
      HTMLElement.prototype.getAnimations = () => [{ finished: new Promise(() => {}) } as unknown as Animation]
      return () => {
        picture()?.remove()
        restore()
        Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
      }
    })

    it('leaves its picture, focus back on the row', async () => {
      renderApp(['/'])
      const link = await screen.findByRole('link', { name: /^Dune: Part Two/ })
      await userEvent.click(link)
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Dune: Part Two' })).getByRole('button', { name: 'Close' }))
      expect(picture()).toHaveTextContent('Dune: Part Two')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(link).toHaveFocus()
    })

    it('leaves its picture when the browser closes it itself on Escape', async () => {
      renderApp(['/', '/torrent/dune'])
      const drawer = await screen.findByRole<HTMLDialogElement>('dialog', { name: 'Dune: Part Two' })
      act(() => {
        // One the page can't hold back, as the browser sends it after another Escape: it closes the dialog next.
        drawer.dispatchEvent(new Event('cancel'))
        expect(drawer.open).toBe(false)
      })
      await waitFor(() => expect(where()).toBe('/'))
      expect(picture()).toHaveTextContent('Dune: Part Two')
    })

    it('leaves the picture of the torrent it deleted, as last shown, not that it isn’t found', async () => {
      holdPolls()
      const deletion = held()
      deleteTorrents.mockReturnValue(deletion.promise)
      renderApp(['/', '/torrent/dune'])
      const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
      await userEvent.click(within(drawer).getByRole('button', { name: 'Delete' }))
      await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
      // A poll while qBittorrent deletes the files.
      getMainData.mockResolvedValue(snapshot({ progress: 0.55 }))
      await nextPoll()
      expect(drawer).toHaveTextContent('55%')
      await act(async () => deletion.resolve())
      await waitFor(() => expect(where()).toBe('/'))
      expect(picture()).toHaveTextContent('Dune: Part Two')
      expect(picture()).toHaveTextContent('55%')
      expect(picture()).not.toHaveTextContent('Torrent not found')
    })
  })

  it('stays as it was while its torrent was being deleted until it’s left: the torrent, its title, nothing on it to press', async () => {
    getMainData.mockResolvedValue(snapshot({ tags: '' }))
    getTorrentFiles.mockResolvedValue(duneFiles())
    vi.mocked(matchesApi.getMatches).mockResolvedValue({ dune: { type: 'movie', id: 693134, source: 'user' } })
    vi.mocked(tmdb.searchTitles).mockResolvedValue(searchPage([title('movie', 693134, 'Dune: Part Two', 2024)]))
    const forgotten = held<matchesApi.Matches>()
    vi.mocked(matchesApi.saveMatches).mockReturnValue(forgotten.promise)
    const actual = await vi.importActual<typeof serverMatches>('../torrents/serverMatches')
    vi.mocked(serverMatches.forgetMatches).mockImplementation(actual.forgetMatches)
    deleteTorrents.mockImplementation(async () => void getMainData.mockResolvedValue(mainData([])))
    const onDeleted = renderDetails()
    await screen.findByRole('heading', { name: 'Dune: Part Two' })
    await userEvent.click(screen.getByRole('button', { name: /^Files/ }))
    await screen.findAllByRole('combobox', { name: /Dune/ })
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await act(async () => {
        forgotten.resolve({})
        await vi.advanceTimersByTimeAsync(5 * serverMatches.SAVE_DELAY_MS)
      })
      expect(serverMatches.currentServerMatches()).toEqual({})
      expect(screen.getByRole('heading', { name: 'Dune: Part Two' })).toBeInTheDocument()
      expect(screen.getByText('42%')).toBeInTheDocument()
      const pause = screen.getByRole('button', { name: 'Pause' })
      const switches = screen.getAllByRole('switch')
      expect(switches.length).toBeGreaterThan(1)
      for (const control of [pause, screen.getByRole('button', { name: 'Delete' }), ...switches]) expect(control).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Delete' })).toHaveAttribute('aria-busy', 'true')
      for (const priority of screen.getAllByRole('combobox', { name: /Dune/ })) expect(priority).toBeDisabled()
      for (const control of [pause, ...switches]) fireEvent.click(control)
      expect(stopTorrents).not.toHaveBeenCalled()
      expect(api.toggleFirstLastPiecePrio).not.toHaveBeenCalled()
      // No title is looked up or saved for a torrent that's gone, only forgotten.
      expect(tmdb.searchTitles).not.toHaveBeenCalled()
      expect(vi.mocked(matchesApi.saveMatches).mock.calls).toEqual([[{ dune: null }]])
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a title that came while its torrent was being deleted', async () => {
    const deletion = held()
    const movie = held<Awaited<ReturnType<typeof tmdb.getMovie>>>()
    deleteTorrents.mockReturnValue(deletion.promise)
    vi.mocked(tmdb.getMovie).mockReturnValue(movie.promise)
    renderDetails()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await act(async () => movie.resolve({ id: 693134, title: 'Dune: Part Two', release_date: '2024-02-27' } as Awaited<ReturnType<typeof tmdb.getMovie>>))
    await screen.findByRole('heading', { name: 'Dune: Part Two' })
    getMainData.mockResolvedValue(mainData([]))
    await act(async () => deletion.resolve())
    expect(screen.getByRole('heading', { name: 'Dune: Part Two' })).toBeInTheDocument()
  })

  it('shows the torrent again, with its title, when its delete fails', async () => {
    holdPolls()
    deleteTorrents.mockRejectedValue(new Error('refused'))
    renderApp(['/', '/torrent/dune'])
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    await userEvent.click(within(drawer).getByRole('button', { name: 'Delete' }))
    const confirmation = screen.getByRole('alertdialog')
    await userEvent.click(within(confirmation).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(within(confirmation).getByRole('button', { name: 'Delete' })).toBeEnabled())
    getMainData.mockResolvedValue(snapshot({ progress: 0.55 }))
    await nextPoll()
    expect(drawer).toHaveTextContent('55%')
    expect(within(drawer).getByRole('heading', { name: 'Dune: Part Two' })).toBeInTheDocument()
    // Let go of: gone by another way now, it isn't shown.
    getMainData.mockResolvedValue(mainData([]))
    await nextPoll()
    expect(within(drawer).getByText('Torrent not found')).toBeInTheDocument()
  })

  it('says the torrent isn’t found when it went away while its delete failed', async () => {
    const deletion = held()
    deleteTorrents.mockReturnValue(deletion.promise)
    renderApp(['/', '/torrent/dune'])
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    await userEvent.click(within(drawer).getByRole('button', { name: 'Delete' }))
    getMainData.mockResolvedValue(mainData([]))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await act(async () => deletion.reject(new Error('refused')))
    expect(await within(drawer).findByText('Torrent not found')).toBeInTheDocument()
  })

  it('opened from elsewhere, closes to Downloads', async () => {
    renderApp(['/title/movie/693134', '/torrent/dune'])
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }))
    expect(where()).toBe('/')
    expect(screen.getByRole('table', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('goes back to Downloads with a toast after deleting', async () => {
    renderApp(['/', '/torrent/dune'])
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    await userEvent.click(within(drawer).getByRole('button', { name: 'Delete' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Delete torrent?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    expect(await findToastOnPage('Torrent deleted')).toBeInTheDocument()
    expect(where()).toBe('/')
  })

  it('shows a toast from Downloads inside the drawer, since the page behind it is inert', async () => {
    renderApp(['/', '/torrent/dune'])
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    getMainData.mockRejectedValueOnce(qbittorrentDown())
    window.dispatchEvent(new Event('online'))
    expect(await within(drawer).findByRole('status', { name: saying('qBittorrent isn’t answering') })).toBeInTheDocument()

    window.dispatchEvent(new Event('online'))
    // Downloads says it, under the drawer.
    expect(await within(drawer).findByRole('status', { name: saying('Reconnected to qBittorrent') })).toBeInTheDocument()
  })

  it('shows speed limits sent from Downloads in the drawer’s sheet for that torrent, busy, and says there how they went', async () => {
    let refuse = () => {}
    vi.mocked(api.setSpeedLimits).mockReturnValue(new Promise((_resolve, reject) => (refuse = () => reject(new Error('500')))))
    renderApp(['/'])
    await userEvent.click(await screen.findByRole('button', { name: /^More actions: Dune/ }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Speed limits' }))
    const first = screen.getByRole('dialog', { name: 'Speed limits' })
    await userEvent.type(within(first).getByRole('textbox', { name: 'Download limit, MB/s' }), '2')
    await userEvent.click(within(first).getByRole('button', { name: 'Save' }))
    // Closed while it's sent, as Escape does.
    fireEvent(first, new Event('cancel', { cancelable: true }))

    await userEvent.click(screen.getByRole('link', { name: /^Dune: Part Two/ }))
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    await userEvent.click(within(drawer).getByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(drawer).getByRole('menuitem', { name: 'Speed limits' }))
    const again = screen.getByRole('dialog', { name: 'Speed limits' })
    // Busy with what Downloads sends, so it can't go out a second time.
    expect(within(again).getByRole('textbox', { name: 'Download limit, MB/s' })).toHaveValue('2')
    expect(within(again).getByRole('button', { name: 'Save' })).toBeDisabled()

    refuse()
    expect(await within(again).findByRole('alert', { name: saying(/Couldn’t save the limits/) })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying(/Couldn’t save the speed limits of/) })).not.toBeInTheDocument()
    expect(api.setSpeedLimits).toHaveBeenCalledOnce()
  })

  it('shows a pause sent from a row busy in the drawer, then the torrent paused as soon as qBittorrent took it', async () => {
    let answer = () => {}
    stopTorrents.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderApp(['/'])
    await userEvent.click(await screen.findByRole('button', { name: 'Pause: Dune: Part Two' }))
    await userEvent.click(screen.getByRole('link', { name: /^Dune: Part Two/ }))
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    // Busy with what the row sends, so it can't go out a second time.
    expect(within(drawer).getByRole('button', { name: 'Pause' })).toBeDisabled()
    expect(stopTorrents).toHaveBeenCalledOnce()

    // The poll asked for after it hasn't answered yet: the drawer and the row show it paused already.
    getMainData.mockReturnValue(new Promise(() => {}))
    await act(async () => answer())
    expect(within(drawer).getByRole('button', { name: 'Resume' })).toBeEnabled()
    expect(within(drawer).getByText('Paused')).toBeInTheDocument()
    expect(getMainData).toHaveBeenCalledTimes(2)
  })

  it('shows a recheck sent from Downloads busy in the drawer’s menu, then the torrent checking as soon as qBittorrent took it', async () => {
    let answer = () => {}
    getTorrentFiles.mockResolvedValue([{ index: 0, name: 'Dune.Part.Two.mkv', size: 1e9, progress: 0.4, priority: 1 }])
    vi.mocked(api.getTorrents).mockResolvedValue([DUNE_TORRENT])
    vi.mocked(api.recheckTorrents).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderApp(['/'])
    await userEvent.click(await screen.findByRole('button', { name: /^More actions: Dune/ }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Force recheck' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Recheck the files?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Force recheck' }))
    // Closed while it's sent, as Escape does.
    fireEvent(confirm, new Event('cancel', { cancelable: true }))

    await userEvent.click(screen.getByRole('link', { name: /^Dune: Part Two/ }))
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    await userEvent.click(within(drawer).getByRole('button', { name: 'More actions: Dune: Part Two' }))
    // Busy with what Downloads sends, so it can't go out a second time.
    expect(within(drawer).getByRole('menuitem', { name: 'Force recheck' })).toBeDisabled()
    expect(api.recheckTorrents).toHaveBeenCalledOnce()

    // The poll asked for after it hasn't answered yet: the drawer shows the torrent checking already.
    getMainData.mockReturnValue(new Promise(() => {}))
    await act(async () => answer())
    expect(within(drawer).getByText('Checking')).toBeInTheDocument()
    expect(within(drawer).getByRole('menuitem', { name: 'Force recheck' })).toHaveAccessibleDescription('Already being checked')
    expect(screen.getByRole('status', { name: saying('Checking the files') })).toBeInTheDocument()
  })

  it.each([
    ['downloading', undefined, 'Pause'],
    ['stopped', { state: 'stoppedDL' as const }, 'Resume'],
  ])('shows a delete sent from Downloads busy in the drawer, with nothing else to send, then the torrent gone as soon as qBittorrent took it (%s)', async (_state, fields, toggle) => {
    getMainData.mockResolvedValue(snapshot(fields))
    let answer = () => {}
    deleteTorrents.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderApp(['/'])
    await userEvent.click(await screen.findByRole('button', { name: /^More actions: Dune/ }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Delete torrent?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    // Closed while it's sent, as Escape does.
    fireEvent(confirm, new Event('cancel', { cancelable: true }))

    await userEvent.click(screen.getByRole('link', { name: /^Dune: Part Two/ }))
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    // Busy with what Downloads sends, so it can't go out a second time, and nothing else is sent meanwhile.
    const remove = within(drawer).getByRole('button', { name: 'Delete' })
    expect(remove).toBeDisabled()
    expect(remove).toHaveAttribute('aria-busy', 'true')
    expect(within(drawer).getByRole('button', { name: toggle })).toBeDisabled()
    expect(within(drawer).getByRole('button', { name: toggle })).not.toHaveAttribute('aria-busy')
    await userEvent.click(within(drawer).getByRole('button', { name: 'More actions: Dune: Part Two' }))
    for (const name of [toggle, 'Speed limits', 'Move files…', 'Delete']) {
      expect(within(drawer).getByRole('menuitem', { name })).toBeDisabled()
    }
    expect(deleteTorrents).toHaveBeenCalledOnce()

    // The poll asked for after it hasn't answered yet: the torrent is gone from both already.
    getMainData.mockReturnValue(new Promise(() => {}))
    await act(async () => answer())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(within(drawer).getByRole('heading', { name: 'Torrent not found' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^Dune: Part Two/ })).not.toBeInTheDocument()
    expect(screen.getByRole('status', { name: saying('Torrent deleted') })).toBeInTheDocument()
  })

  it('turns off the files of a torrent being deleted, so nothing is kept for it once it’s gone', async () => {
    getTorrentFiles.mockResolvedValue([
      { index: 0, name: 'Dune.Part.Two/Dune.Part.Two.mkv', size: 19_900_000_000, progress: 0.4, priority: 1 },
      { index: 1, name: 'Dune.Part.Two/Extras.mkv', size: 1_500_000_000, progress: 0, priority: 0 },
    ])
    deleteTorrents.mockReturnValue(new Promise(() => {}))
    renderApp(['/', '/torrent/dune'])
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Files' }))
    expect(await within(drawer).findByRole('checkbox', { name: 'Extras.mkv' })).toBeEnabled()
    await userEvent.click(within(drawer).getByRole('button', { name: 'Delete' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Delete torrent?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    fireEvent(confirm, new Event('cancel', { cancelable: true }))

    for (const name of ['Dune.Part.Two.mkv', 'Extras.mkv']) expect(within(drawer).getByRole('checkbox', { name })).toBeDisabled()
    expect(within(drawer).getByRole('combobox', { name: 'Priority: Dune.Part.Two.mkv' })).toBeDisabled()
  })

  it('puts a dot on the drawer’s More when no title was found, highlights Match title in its menu, and drops the dot once one is chosen', async () => {
    const UNMATCHED = 'This torrent isn’t matched to a movie or series'
    getMainData.mockResolvedValue(snapshot({ tags: '', name: 'Dune.Part.Two.Fan.Edit' }))
    vi.mocked(tmdb.searchTitles).mockImplementation(async (query) => searchPage(query === 'Dune' ? [title('movie', 841, 'Dune', 1984)] : []))
    renderApp(['/', '/torrent/dune'])
    const drawer = await screen.findByRole('dialog', { name: 'Dune.Part.Two.Fan.Edit' })
    const more = () => within(drawer).getByRole('button', { name: /^More actions: / })
    await vi.waitFor(() => expect(more()).toHaveAccessibleDescription(UNMATCHED))

    await userEvent.click(more())
    const pick = within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Match title' })
    // `is-highlight` is what puts the item in the accent; no role or attribute says it.
    expect(pick).toHaveClass('is-highlight')
    await userEvent.click(pick)
    const sheet = screen.getByRole('dialog', { name: 'Title match' })
    const search = within(sheet).getByRole('searchbox', { name: 'Search TMDB' })
    await userEvent.clear(search)
    await userEvent.type(search, 'Dune')
    await userEvent.click(await within(sheet).findByRole('button', { name: /^Dune Movie · 1984$/ }))
    await vi.waitFor(() => expect(within(drawer).getByRole('button', { name: 'More actions: Dune' })).not.toHaveAccessibleDescription())
  })

  it('shows a file’s change sent before the drawer was closed busy when it opens again, then keeps it over an older poll', async () => {
    getTorrentFiles.mockResolvedValue([
      { index: 0, name: 'Dune.Part.Two/Dune.Part.Two.mkv', size: 19_900_000_000, progress: 0.4, priority: 1 },
      { index: 1, name: 'Dune.Part.Two/Extras.mkv', size: 1_500_000_000, progress: 0, priority: 0 },
    ])
    let answer = () => {}
    setFilePriority.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderApp(['/', '/torrent/dune'])
    const first = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    await userEvent.click(await within(first).findByRole('button', { name: 'Files' }))
    await userEvent.click(await within(first).findByRole('checkbox', { name: 'Extras.mkv' }))
    await userEvent.click(within(first).getByRole('button', { name: 'Close' }))

    await userEvent.click(await screen.findByRole('link', { name: /^Dune: Part Two/ }))
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    await userEvent.click(await within(drawer).findByRole('button', { name: 'Files' }))
    const extras = await within(drawer).findByRole('checkbox', { name: 'Extras.mkv' })
    expect(extras).toBeChecked()
    expect(extras).toBeDisabled()
    expect(setFilePriority).toHaveBeenCalledOnce()

    // The drawer's poll went out before qBittorrent answered, so it still has the file unticked.
    await act(async () => answer())
    expect(extras).toBeEnabled()
    expect(extras).toBeChecked()
  })

  it('stays open when Escape cancels its delete confirmation', async () => {
    renderApp(['/', '/torrent/dune'])
    const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
    await userEvent.click(within(drawer).getByRole('button', { name: 'Delete' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Delete torrent?' })

    // jsdom doesn't turn Escape into the dialog's cancel event, so it's sent the way a browser does.
    fireEvent(confirm, new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(where()).toBe('/torrent/dune')
    expect(deleteTorrents).not.toHaveBeenCalled()
  })

  describe('the More menu', () => {
    const openMenu = async (name = 'Dune: Part Two') => {
      const drawer = await screen.findByRole('dialog', { name })
      await userEvent.click(within(drawer).getByRole('button', { name: `More actions: ${name}` }))
      return within(drawer).getByRole('menu', { name: `More actions: ${name}` })
    }

    it('opens and closes from its More button, which says whether it’s open', async () => {
      renderApp(['/', '/torrent/dune'])
      await openMenu()
      const more = within(screen.getByRole('dialog', { name: 'Dune: Part Two' })).getByRole('button', { name: 'More actions: Dune: Part Two' })
      expect(more).toHaveAttribute('aria-expanded', 'true')
      await userEvent.click(more)
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      expect(more).toHaveAttribute('aria-expanded', 'false')
    })

    it('deletes after confirming', async () => {
      renderApp(['/', '/torrent/dune'])
      const menu = await openMenu()
      await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      const confirm = screen.getByRole('alertdialog', { name: 'Delete torrent?' })
      await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
      expect(await findToastOnPage('Torrent deleted')).toBeInTheDocument()
      expect(where()).toBe('/')
    })

    it('opens the title search from Fix match, which Escape closes alone', async () => {
      vi.mocked(tmdb.searchTitles).mockResolvedValue(searchPage([title('movie', 693134, 'Dune: Part Two', 2024)]))
      renderApp(['/torrent/dune'])
      const menu = await openMenu()
      await userEvent.click(within(menu).getByRole('menuitem', { name: 'Fix match' }))
      const sheet = screen.getByRole('dialog', { name: 'Title match' })
      expect(within(sheet).getByRole('searchbox', { name: 'Search TMDB' })).toHaveValue('Dune Part Two')
      expect(await within(sheet).findByRole('button', { name: /^Dune: Part Two/ })).toHaveAttribute('aria-current', 'true')

      fireEvent(sheet, new Event('cancel', { cancelable: true }))
      expect(screen.queryByRole('dialog', { name: 'Title match' })).not.toBeInTheDocument()
      expect(screen.getByRole('dialog', { name: 'Dune: Part Two' })).toBeInTheDocument()
      expect(where()).toBe('/torrent/dune')
    })
  })
})
