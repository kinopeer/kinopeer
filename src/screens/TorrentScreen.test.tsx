import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as matchesApi from '../api/matches'
import * as api from '../api/qbittorrent'
import type { Torrent } from '../api/qbittorrent'
import * as settingsApi from '../api/settings'
import type { ServerSettings } from '../api/settings'
import * as tmdb from '../api/tmdb'
import * as proxySignIn from '../pwa/proxySignIn'
import { namesTheFailedLink } from '../test/failedLinks'
import { DUNE_TORRENT, details, mainData, searchPage, torrent } from '../test/fixtures'
import { controlledByServiceWorker, findToastOnPage, qbittorrentDown, renderWithRouter, saying } from '../test/render'
import * as serverMatches from '../torrents/serverMatches'
import { clearTitleMatchCache } from '../torrents/useTitleMatches'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { TorrentScreen } from './TorrentScreen'

/** Hides the page, which stops the poll until the test ends. */
function stopPolling() {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  onTestFinished(() => hidden.mockRestore())
}

vi.mock('../pwa/proxySignIn', async (importOriginal) => ({
  ...(await importOriginal<typeof proxySignIn>()),
  loadPastTheShell: vi.fn(),
}))
vi.mock('../api/qbittorrent', async (importOriginal) => {
  const actual = await importOriginal<typeof api>()
  return {
    ...actual,
    getMainData: vi.fn(),
    getTorrentTrackers: vi.fn(),
    getTorrentFiles: vi.fn(),
    exportTorrent: vi.fn(),
    renameFiles: vi.fn(),
    setFilePriority: vi.fn(),
    startTorrents: vi.fn(),
    stopTorrents: vi.fn(),
    deleteTorrents: vi.fn(),
    getSaveLocations: vi.fn(),
    setTorrentLocation: vi.fn(),
    recheckTorrents: vi.fn(),
    setSpeedLimits: vi.fn(),
    reannounceTorrents: vi.fn(),
    getTorrents: vi.fn(),
    toggleFirstLastPiecePrio: vi.fn(),
    toggleSequentialDownload: vi.fn(),
    setCategory: vi.fn(),
    setAutoManagement: vi.fn(),
    addTags: vi.fn(),
  }
})

vi.mock('../api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof settingsApi>()),
  getServerSettings: vi.fn(),
}))

/** The server's settings, with a channel to notify through or without. */
const serverSettings = (notifications: boolean): ServerSettings => ({
  tmdb: { configured: true, source: 'env', fallback: 'env' },
  prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
  qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
  downloads: null,
  notifications,
})

vi.mock('../api/tmdb', async (importOriginal) => {
  const actual = await importOriginal<typeof tmdb>()
  return { ...actual, getMovie: vi.fn(), getTv: vi.fn(), searchTitles: vi.fn() }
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

function renderScreen(hash = 'dune', from = '/') {
  return renderWithRouter(
    <Routes>
      <Route path="/" element={<p>Downloads list</p>} />
      <Route path="/search" element={<p>Search page</p>} />
      <Route path="/torrent/:hash" element={<TorrentScreen onSessionLost={vi.fn()} />} />
    </Routes>,
    [from, `/torrent/${hash}`],
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  clearTitleMatchCache()
  serverMatches.resetServerMatches()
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
  getTorrentFiles.mockResolvedValue([
    { index: 0, name: 'Dune.Part.Two/Dune.Part.Two.mkv', size: 19_900_000_000, progress: 0.4, priority: 1 },
    { index: 1, name: 'Dune.Part.Two/Extras.mkv', size: 1_500_000_000, progress: 0, priority: 0 },
  ])
  setFilePriority.mockResolvedValue()
  vi.mocked(settingsApi.getServerSettings).mockResolvedValue(serverSettings(false))
  startTorrents.mockResolvedValue()
  stopTorrents.mockResolvedValue()
  deleteTorrents.mockResolvedValue()
})

describe('TorrentScreen', () => {
  it('shows the TMDB title, status, progress and speeds', async () => {
    renderScreen()
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(screen.getByText('Dune.Part.Two.2024.2160p.WEB-DL')).toBeInTheDocument()
    expect(screen.getByText('Downloading')).toBeInTheDocument()
    expect(screen.getByText('42%')).toBeInTheDocument()
    expect(screen.getByText('ETA 12 min')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Dune: Part Two: progress' })).toHaveAttribute('aria-valuenow', '42')
    expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled()
  })

  it('says a torrent started past the queue in words on its status, the mark beside them only drawn', async () => {
    getMainData.mockResolvedValue(snapshot({ state: 'forcedDL', force_start: true }))
    renderScreen()
    const chip = await screen.findByText('Downloading · past the queue')
    expect(chip.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.queryByRole('img', { name: 'Past the queue' })).not.toBeInTheDocument()
  })

  it('falls back to the release name before a TMDB match', async () => {
    getMainData.mockResolvedValue(snapshot({ tags: '', name: 'Some.Home.Video' }))
    vi.mocked(tmdb.searchTitles).mockResolvedValue(searchPage([]))
    renderScreen()
    expect(await screen.findByRole('heading', { level: 1, name: 'Some.Home.Video' })).toBeInTheDocument()
  })

  it('says when qBittorrent can’t be reached', async () => {
    controlledByServiceWorker()
    getMainData.mockRejectedValueOnce(qbittorrentDown())
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'qBittorrent isn’t answering' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open again' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
  })

  it('says when Kinopeer itself can’t be reached and opens the page again past the shell, before any answer and after one', async () => {
    controlledByServiceWorker()
    const loadPastTheShell = vi.mocked(proxySignIn.loadPastTheShell)
    getMainData.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'Kinopeer isn’t answering' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Open again' }))
    expect(loadPastTheShell).toHaveBeenCalledOnce()

    window.dispatchEvent(new Event('online'))
    await screen.findByRole('heading', { level: 1, name: 'Dune: Part Two' })
    getMainData.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    window.dispatchEvent(new Event('online'))
    const banner = await screen.findByRole('status', { name: saying('Kinopeer isn’t answering') })
    await userEvent.click(within(banner).getByRole('button', { name: 'Open again' }))
    expect(loadPastTheShell).toHaveBeenCalledTimes(2)
  })

  it('says when the torrent is gone', async () => {
    renderScreen('missing')
    expect(await screen.findByRole('heading', { name: 'Torrent not found' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Back to downloads' }))
    expect(screen.getByText(/Downloads list/)).toBeInTheDocument()
  })

  it('pauses a running torrent and resumes a stopped one', async () => {
    const { unmount } = renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }))
    expect(stopTorrents).toHaveBeenCalledWith(['dune'])
    unmount()

    getMainData.mockResolvedValue(snapshot({ state: 'stoppedDL' }))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Resume' }))
    expect(startTorrents).toHaveBeenCalledWith(['dune'])
  })

  it('reports a failed action, and takes the failure back once it’s tried again', async () => {
    stopTorrents.mockRejectedValue(new Error('offline'))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }))
    expect(await screen.findByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()

    stopTorrents.mockReturnValue(new Promise(() => {}))
    await userEvent.click(screen.getByRole('button', { name: 'Pause' }))
    expect(screen.queryByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).not.toBeInTheDocument()
  })

  it('explains an error state', async () => {
    getMainData.mockResolvedValue(snapshot({ state: 'missingFiles' }))
    renderScreen()
    expect(await screen.findByRole('alert', { name: saying(/The files are missing from the save path\./) })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument()
  })

  it('shows details and trackers when expanded', async () => {
    getTorrentTrackers.mockResolvedValue([
      { url: '** [DHT] **', status: 2, msg: '' },
      { url: 'http://bt.example.org:2710/announce', status: 2, msg: '' },
      { url: 'udp://tracker.example.com:6969', status: 4, msg: '' },
    ])
    renderScreen()
    const toggle = within(await screen.findByRole('region', { name: 'Details' })).getByRole('button', { name: 'Details' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    const value = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling
    expect(value('Seeds / peers')).toHaveTextContent('12 (340) · 3 (41)')
    expect(value('Folder')).toHaveTextContent('/data/movies')
    expect(value('Info hash')).toHaveTextContent('dune')
    expect(await screen.findByText('bt.example.org, tracker.example.com')).toBeInTheDocument()
    expect(getTorrentTrackers).toHaveBeenCalledWith('dune', expect.any(AbortSignal))
  })

  it.each([
    [
      'its files are in qBittorrent’s folder for incomplete downloads',
      { progress: 0.5, download_path: '/data/incomplete', content_path: '/data/incomplete/Dune (2021)' },
      '/data/incomplete',
    ],
    // A recheck drops the progress of a finished torrent, whose files stay in its save path.
    [
      'rechecked after it finished, its files in its save path',
      { progress: 0.3, state: 'checkingUP' as const, download_path: '/data/incomplete', content_path: '/data/movies/Dune (2021)' },
      undefined,
    ],
    // The folder for incomplete downloads around the save path, as qBittorrent keeps naming it once complete.
    [
      'complete in a save path inside the folder for incomplete downloads',
      { progress: 1, save_path: '/data/movies', download_path: '/data', content_path: '/data/movies/Dune (2021)' },
      undefined,
    ],
  ])('names where the files are until complete among the details when %s', async (_, fields, until) => {
    getTorrentTrackers.mockResolvedValue([])
    getMainData.mockResolvedValue(snapshot(fields))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Details' }))
    // The folder's row has rendered, so a missing row is a real one.
    expect(screen.getByText('Folder', { selector: 'dt' }).nextElementSibling).toHaveTextContent('/data/movies')
    const row = screen.queryByText('Until complete', { selector: 'dt' })
    if (until) expect(row?.nextElementSibling).toHaveTextContent(until)
    else expect(row).not.toBeInTheDocument()
  })

  it.each([0, -1])('lists only the speed limits that are set among the details (no upload limit reported as %i)', async (none) => {
    getTorrentTrackers.mockResolvedValue([])
    getMainData.mockResolvedValue(snapshot({ dl_limit: 2_500_000, up_limit: none }))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Details' }))
    // The download limit's row has rendered, so the upload limit's absence is a real one.
    expect(screen.getByText('Download limit', { selector: 'dt' }).nextElementSibling).toHaveTextContent('2.5 MB/\u2060s')
    expect(screen.queryByText('Upload limit', { selector: 'dt' })).not.toBeInTheDocument()
  })

  it('lists the speed limits among the details as the numbers typed for them', async () => {
    getTorrentTrackers.mockResolvedValue([])
    getMainData.mockResolvedValue(snapshot({ dl_limit: 2_000_000, up_limit: 1_000_000 }))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Details' }))
    expect(screen.getByText('Download limit', { selector: 'dt' }).nextElementSibling).toHaveTextContent('2 MB/\u2060s')
    expect(screen.getByText('Upload limit', { selector: 'dt' }).nextElementSibling).toHaveTextContent('1 MB/\u2060s')
  })

  it('sets the speed limits from the More menu and lists them among the details right away', async () => {
    vi.mocked(api.setSpeedLimits).mockResolvedValue()
    getTorrentTrackers.mockResolvedValue([])
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Details' }))
    await userEvent.click(screen.getByRole('button', { name: 'More actions: Dune: Part Two' }))
    // A hidden page doesn't poll, so only the screen's own refresh can bring qBittorrent's next answer.
    stopPolling()
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Speed limits' }))
    const sheet = screen.getByRole('dialog', { name: 'Speed limits' })
    expect(within(sheet).getByText('Dune: Part Two')).toBeInTheDocument()
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Upload limit, MB/s' }), '0.5')
    getMainData.mockResolvedValue(snapshot({ up_limit: 500_000 }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    // What the sheet sends is its own tests' business; here, that it's for this torrent.
    expect(vi.mocked(api.setSpeedLimits).mock.calls[0][0]).toEqual(['dune'])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect((await screen.findByText('Upload limit', { selector: 'dt' })).nextElementSibling).toHaveTextContent('500 KB/\u2060s')
  })

  it('goes back to Downloads with a toast after deleting', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete torrent?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Downloads list')).toBeInTheDocument()
    expect(await findToastOnPage('Torrent deleted')).toBeInTheDocument()
  })

  it('keeps Back the same button as the torrent comes, with its name in the bar', async () => {
    let answer!: (data: ReturnType<typeof snapshot>) => void
    getMainData.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    renderScreen()
    const back = screen.getByRole('button', { name: 'Back' })
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()

    await act(async () => answer(snapshot()))
    const name = (await screen.findByRole('heading', { level: 1 })).textContent!
    expect(screen.getByRole('button', { name: 'Back' })).toBe(back)
    // Hidden from a screen reader, which has the heading: found by that.
    expect(screen.getByText(name, { selector: '[aria-hidden]' })).toBeInTheDocument()
  })

  it('stays where the user went when a delete settles after they left the page', async () => {
    let answer = () => {}
    deleteTorrents.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderScreen('dune', '/search')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete torrent?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Search page')).toBeInTheDocument()

    await act(async () => answer())
    expect(screen.getByRole('status', { name: saying('Torrent deleted') })).toBeInTheDocument()
    expect(screen.getByText('Search page')).toBeInTheDocument()
  })

  it('shows the category and the download order in the Download section, which is always open', async () => {
    getMainData.mockResolvedValue(snapshot({ seq_dl: true }))
    renderScreen()
    const download = await screen.findByRole('region', { name: 'Download' })
    expect(within(download).getByRole('button', { name: 'Category: Movies' })).toHaveProperty('textContent', 'Category Movies')
    expect(within(download).getByRole('switch', { name: 'Sequential download' })).toBeChecked()
    expect(within(download).getByRole('switch', { name: 'First and last pieces first' })).not.toBeChecked()
  })

  it('shows automatic management under the category, for a complete torrent too', async () => {
    getMainData.mockResolvedValue(snapshot({ auto_tmm: true, progress: 1 }))
    renderScreen()
    const download = await screen.findByRole('region', { name: 'Download' })
    const toggles = within(download).getAllByRole('switch')
    expect(toggles).toHaveLength(1)
    expect(toggles[0]).toHaveAccessibleName('Keep in the category’s folder')
    expect(toggles[0]).toBeChecked()
  })

  it('turns automatic management on from its confirmation, and keeps the switch off limits while it’s sent', async () => {
    vi.mocked(api.getSaveLocations).mockResolvedValue({
      defaultPath: '/data',
      categories: [{ name: 'Movies', savePath: '/data/movies' }],
      categoryPaths: true,
      subcategories: false,
      relocateOnCategoryChange: true,
      downloadPath: false,
    })
    let answer = () => {}
    vi.mocked(api.setAutoManagement).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    getMainData.mockResolvedValue(snapshot({ auto_tmm: false, save_path: '/media' }))
    renderScreen()
    const toggle = await screen.findByRole('switch', { name: 'Keep in the category’s folder' })
    await userEvent.click(toggle)
    const dialog = screen.getByRole('alertdialog', { name: 'Move to the category’s folder?' })
    expect(await within(dialog).findByText('qBittorrent will move the files to /data/movies and from then on keep them in the category’s folder.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }))
    expect(api.setAutoManagement).toHaveBeenCalledWith(['dune'], true)
    expect(toggle).toBeChecked()
    expect(toggle).toBeDisabled()
    // The category sheet would say what a change does by automatic management as it was.
    expect(screen.getByRole('button', { name: /Category/ })).toBeDisabled()
    await act(async () => answer())
    expect(await findToastOnPage('Moving files to /data/movies')).toBeInTheDocument()
    expect(toggle).toBeEnabled()
  })

  it('keeps only the category of a complete torrent, whose download order and notification no longer matter', async () => {
    vi.mocked(settingsApi.getServerSettings).mockResolvedValue(serverSettings(true))
    getMainData.mockResolvedValue(snapshot({ progress: 1, category: '' }))
    renderScreen()
    const download = await screen.findByRole('region', { name: 'Download' })
    expect(within(download).getByRole('button', { name: 'Category: No category' })).toBeInTheDocument()
    expect(within(download).queryByRole('switch', { name: 'Sequential download' })).not.toBeInTheDocument()
    expect(within(download).queryByRole('switch', { name: 'First and last pieces first' })).not.toBeInTheDocument()
    await waitFor(() => expect(settingsApi.getServerSettings).toHaveBeenCalled())
    expect(within(download).queryByRole('switch', { name: 'Notify when finished' })).not.toBeInTheDocument()
  })

  it('offers the notification when the torrent finishes while the server has a channel for it', async () => {
    vi.mocked(settingsApi.getServerSettings).mockResolvedValue(serverSettings(true))
    let answer = () => {}
    vi.mocked(api.addTags).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    getMainData.mockResolvedValue(snapshot({ tags: '' }))
    renderScreen()
    const download = await screen.findByRole('region', { name: 'Download' })
    const toggle = await within(download).findByRole('switch', { name: 'Notify when finished' })
    expect(toggle).not.toBeChecked()
    await userEvent.click(toggle)
    expect(api.addTags).toHaveBeenCalledWith(['dune'], ['kinopeer:notify'])
    expect(toggle).toBeChecked()
    expect(toggle).toBeDisabled()
    await act(async () => answer())
    expect(toggle).toBeEnabled()
  })

  it('offers no notification while the server has no channel for it', async () => {
    renderScreen()
    const download = await screen.findByRole('region', { name: 'Download' })
    await waitFor(() => expect(settingsApi.getServerSettings).toHaveBeenCalled())
    expect(within(download).getByRole('switch', { name: 'Sequential download' })).toBeInTheDocument()
    expect(within(download).queryByRole('switch', { name: 'Notify when finished' })).not.toBeInTheDocument()
  })

  it('switches sequential download, showing the new value while it’s sent', async () => {
    vi.mocked(api.getTorrents).mockResolvedValue([DUNE_TORRENT])
    let answer = () => {}
    vi.mocked(api.toggleSequentialDownload).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderScreen()
    const toggle = await screen.findByRole('switch', { name: 'Sequential download' })
    await userEvent.click(toggle)
    expect(toggle).toBeChecked()
    // A second flip would undo the first.
    expect(toggle).toBeDisabled()
    await act(async () => answer())
    expect(api.toggleSequentialDownload).toHaveBeenCalledWith(['dune'])
    // Still off while qBittorrent may report the old value (useDownloadToggle.test.tsx owns how long).
    expect(toggle).toBeDisabled()
  })

  it('turns the download settings off while qBittorrent is unreachable', async () => {
    renderScreen()
    const download = await screen.findByRole('region', { name: 'Download' })
    getMainData.mockRejectedValue(qbittorrentDown())
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(within(download).getByRole('button', { name: 'Category: Movies' })).toBeDisabled())
    expect(within(download).getByRole('switch', { name: 'Sequential download' })).toBeDisabled()
    expect(within(download).getByRole('switch', { name: 'First and last pieces first' })).toBeDisabled()
    expect(within(download).getByRole('switch', { name: 'Keep in the category’s folder' })).toBeDisabled()
  })

  it('turns the notification switch off while qBittorrent is unreachable', async () => {
    vi.mocked(settingsApi.getServerSettings).mockResolvedValue(serverSettings(true))
    renderScreen()
    const toggle = await screen.findByRole('switch', { name: 'Notify when finished' })
    getMainData.mockRejectedValue(qbittorrentDown())
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(toggle).toBeDisabled())
  })

  it('turns the download settings off while the torrent is being deleted', async () => {
    deleteTorrents.mockReturnValue(new Promise(() => {}))
    // One store for the delete and the page that shows it busy, as in the app.
    renderWithRouter(
      <TorrentRequestsProvider>
        <Routes>
          <Route path="/torrent/:hash" element={<TorrentScreen onSessionLost={vi.fn()} />} />
        </Routes>
      </TorrentRequestsProvider>,
      ['/torrent/dune'],
    )
    const download = await screen.findByRole('region', { name: 'Download' })
    expect(within(download).getByRole('button', { name: 'Category: Movies' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete torrent?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    const hidden = { hidden: true }
    expect(within(download).getByRole('button', { name: 'Category: Movies', ...hidden })).toBeDisabled()
    expect(within(download).getByRole('switch', { name: 'Sequential download', ...hidden })).toBeDisabled()
  })

  it('changes the category from its sheet, which says where the files move', async () => {
    vi.mocked(api.getSaveLocations).mockResolvedValue({
      defaultPath: '/data',
      categories: [
        { name: 'Movies', savePath: '/data/movies' },
        { name: 'TV Shows', savePath: '/data/tv' },
      ],
      categoryPaths: true,
      subcategories: false,
      relocateOnCategoryChange: true,
      downloadPath: false,
    })
    let answer = () => {}
    vi.mocked(api.setCategory).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    getMainData.mockResolvedValue(snapshot({ auto_tmm: true }))
    renderScreen()
    const row = await screen.findByRole('button', { name: 'Category: Movies' })
    await userEvent.click(row)
    const sheet = screen.getByRole('dialog', { name: 'Category' })
    await userEvent.click(await within(sheet).findByRole('radio', { name: 'TV Shows' }))
    expect(within(sheet).getByText('qBittorrent will move the files to /data/tv.')).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(api.setCategory).toHaveBeenCalledWith(['dune'], 'TV Shows')
    // Busy on the page too while it's sent, so it can't be opened and sent again.
    expect(row).toBeDisabled()
    // A category change may turn automatic management off, so its switch waits too.
    expect(screen.getByRole('switch', { name: 'Keep in the category’s folder' })).toBeDisabled()
    await act(async () => answer())
    expect(await findToastOnPage('Moving files to /data/tv')).toBeInTheDocument()
  })

  it('names the movie’s files for a media server from the More menu', async () => {
    getTorrentTrackers.mockResolvedValue([])
    vi.mocked(api.getTorrentFiles).mockResolvedValue([{ index: 0, name: 'Dune.Part.Two.2024.mkv', size: 5e9, progress: 0, priority: 1 }])
    vi.mocked(api.exportTorrent).mockRejectedValue(new Error('no metadata'))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Dune: Part Two' })).getByRole('button', { name: 'Name for a media server' }))
    const sheet = screen.getByRole('dialog', { name: 'Name for a media server' })
    expect(await within(sheet).findByText('Dune - Part Two (2024).mkv')).toBeInTheDocument()
    // On a phone the menu stays open behind it, for a cancel to come back to (#759): `is-behind`
    // steps it back in Sheet.css, and no role or attribute shows that.
    expect(screen.getByRole('dialog', { name: 'Dune: Part Two' })).toHaveClass('is-behind')
    // The rename done, the menu goes with the sheet.
    vi.mocked(api.renameFiles).mockResolvedValue()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Rename' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Name for a media server' })).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog', { name: 'Dune: Part Two' })).not.toBeInTheDocument()
  })

  it('names nothing while another torrent qBittorrent lists is in the folder naming would use, and says which', async () => {
    getTorrentTrackers.mockResolvedValue([])
    const other = torrent('other', { name: 'Dune.Part.Two.2024.1080p', save_path: DUNE_TORRENT.save_path, content_path: `${DUNE_TORRENT.save_path}/Dune - Part Two (2024)` })
    getMainData.mockResolvedValue(mainData([DUNE_TORRENT, other]))
    vi.mocked(api.getTorrentFiles).mockResolvedValue([{ index: 0, name: 'Dune.Part.Two.2024.mkv', size: 5e9, progress: 0, priority: 1 }])
    vi.mocked(api.exportTorrent).mockRejectedValue(new Error('no metadata'))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Dune: Part Two' })).getByRole('button', { name: 'Name for a media server' }))
    const sheet = screen.getByRole('dialog', { name: 'Name for a media server' })
    expect(
      await within(sheet).findByRole('status', {
        name: saying('Another torrent, “Dune.Part.Two.2024.1080p”, is in the folder “Dune - Part Two (2024)” already. Naming this one too would mix their files.'),
      }),
    ).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument()
  })

  it('reads the files of another season in the show’s folder before naming a series’ episodes', async () => {
    getTorrentTrackers.mockResolvedValue([])
    vi.mocked(tmdb.getTv).mockResolvedValue(details('tv', 1396, 'en') as Awaited<ReturnType<typeof tmdb.getTv>>)
    const show = 'Breaking Bad (2008)'
    const season2 = torrent('bb2', { name: 'Breaking.Bad.S02.1080p-GRPA', tags: 'tmdb:tv:1396', save_path: '/data/tv', content_path: '/data/tv/Breaking.Bad.S02.1080p-GRPA' })
    const season1 = torrent('bb1', { name: show, tags: 'tmdb:tv:1396', save_path: '/data/tv', content_path: `/data/tv/${show}` })
    getMainData.mockResolvedValue(mainData([season2, season1]))
    getTorrentFiles.mockImplementation(async (hash) => [
      { index: 0, name: hash === 'bb2' ? 'Breaking.Bad.S02.1080p-GRPA/Breaking.Bad.S02E01.mkv' : `${show}/Season 02/${show} S02E01.mkv`, size: 1, progress: 1, priority: 1 },
    ])
    vi.mocked(api.exportTorrent).mockRejectedValue(new Error('no metadata'))
    renderScreen('bb2')
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Breaking Bad' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Breaking Bad' })).getByRole('button', { name: 'Name for a media server' }))
    const sheet = screen.getByRole('dialog', { name: 'Name for a media server' })
    expect(
      await within(sheet).findByRole('status', {
        name: saying(`Another torrent, “${show}”, is in the folder “${show}”, and its files may be where naming would put this one’s.`),
      }),
    ).toBeInTheDocument()
    expect(getTorrentFiles).toHaveBeenCalledWith('bb1', expect.anything())
  })

  it('moves the files from the More menu', async () => {
    vi.mocked(api.getSaveLocations).mockResolvedValue({ defaultPath: '/downloads', categories: [], categoryPaths: false, subcategories: false, relocateOnCategoryChange: true, downloadPath: false })
    vi.mocked(api.setTorrentLocation).mockResolvedValue()
    getTorrentTrackers.mockResolvedValue([])
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Details' }))
    const savePath = screen.getByText('Folder', { selector: 'dt' }).nextElementSibling
    await userEvent.click(screen.getByRole('button', { name: 'More actions: Dune: Part Two' }))
    // A hidden page doesn't poll, so only the screen's own refresh can bring qBittorrent's next answer.
    stopPolling()
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Dune: Part Two' })).getByRole('button', { name: 'Move files…' }))
    const sheet = screen.getByRole('dialog', { name: 'Move files' })
    const field = within(sheet).getByRole('textbox', { name: 'Folder' })
    await userEvent.clear(field)
    await userEvent.type(field, '/media/movies')
    // The screen asks qBittorrent again right after the move, so the new folder shows without a poll.
    getMainData.mockResolvedValue(snapshot({ save_path: '/media/movies' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Move' }))
    expect(api.setTorrentLocation).toHaveBeenCalledWith(['dune'], '/media/movies')
    expect(await findToastOnPage('Moving files to /media/movies')).toBeInTheDocument()
    await waitFor(() => expect(savePath).toHaveTextContent('/media/movies'))
  })

  it('keeps Keep in the category’s folder off limits while a move is on its way, since the move turns it off', async () => {
    vi.mocked(api.getSaveLocations).mockResolvedValue({ defaultPath: '/downloads', categories: [], categoryPaths: false, subcategories: false, relocateOnCategoryChange: true, downloadPath: false })
    let answer = () => {}
    vi.mocked(api.setTorrentLocation).mockReturnValue(new Promise<void>((resolve) => (answer = resolve)))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Dune: Part Two' })).getByRole('button', { name: 'Move files…' }))
    const sheet = screen.getByRole('dialog', { name: 'Move files' })
    const field = within(sheet).getByRole('textbox', { name: 'Folder' })
    await userEvent.clear(field)
    await userEvent.type(field, '/media/movies')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Move' }))

    const toggle = screen.getByRole('switch', { name: 'Keep in the category’s folder' })
    expect(toggle).toBeDisabled()
    await act(async () => answer())
    expect(toggle).toBeEnabled()
  })

  it('says how a move went when the torrent is gone by the time qBittorrent answers', async () => {
    vi.mocked(api.getSaveLocations).mockResolvedValue({ defaultPath: '/downloads', categories: [], categoryPaths: false, subcategories: false, relocateOnCategoryChange: true, downloadPath: false })
    let fail = (_error: unknown) => {}
    vi.mocked(api.setTorrentLocation).mockReturnValue(new Promise<void>((_resolve, reject) => (fail = reject)))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Dune: Part Two' })).getByRole('button', { name: 'Move files…' }))
    const sheet = screen.getByRole('dialog', { name: 'Move files' })
    const field = within(sheet).getByRole('textbox', { name: 'Folder' })
    await userEvent.clear(field)
    await userEvent.type(field, '/media/movies')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Move' }))

    getMainData.mockResolvedValue(mainData([]))
    window.dispatchEvent(new Event('online'))
    expect(await screen.findByText('Torrent not found')).toBeInTheDocument()
    fail(new api.QbittorrentError('conflict', 409))
    expect(await screen.findByRole('status', { name: saying('qBittorrent couldn’t create that folder.') })).toBeInTheDocument()
  })

  it('says the speed limits failed when the torrent is gone by the time qBittorrent answers', async () => {
    let refuse = () => {}
    vi.mocked(api.setSpeedLimits).mockReturnValue(new Promise<void>((_resolve, reject) => (refuse = () => reject(new Error('500')))))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Dune: Part Two' })).getByRole('button', { name: 'Speed limits' }))
    const sheet = screen.getByRole('dialog', { name: 'Speed limits' })
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Download limit, MB/s' }), '2')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    getMainData.mockResolvedValue(mainData([]))
    window.dispatchEvent(new Event('online'))
    expect(await screen.findByText('Torrent not found')).toBeInTheDocument()
    refuse()
    expect(await screen.findByRole('status')).toHaveTextContent(/^Couldn’t save the speed limits of .+, or saved only some/)
  })

  it('reannounces, and rechecks after a confirmation, from the More menu, each with a toast', async () => {
    vi.mocked(api.getTorrents).mockResolvedValue([DUNE_TORRENT])
    vi.mocked(api.recheckTorrents).mockResolvedValue()
    vi.mocked(api.reannounceTorrents).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reannounce' }))
    expect(api.reannounceTorrents).toHaveBeenCalledWith(['dune'])
    expect(await findToastOnPage('Announced to the trackers')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Force recheck' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Recheck the files?' })
    expect(dialog).toHaveTextContent('Dune: Part Two')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Force recheck' }))
    expect(api.recheckTorrents).toHaveBeenCalledWith(['dune'])
    expect(await findToastOnPage('Checking the files')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('drops a recheck confirmation whose torrent went away, so it doesn’t open again when the torrent is back', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Force recheck' }))
    expect(screen.getByRole('alertdialog', { name: 'Recheck the files?' })).toBeInTheDocument()

    getMainData.mockResolvedValue(mainData([]))
    window.dispatchEvent(new Event('online'))
    expect(await screen.findByText('Torrent not found')).toBeInTheDocument()

    getMainData.mockResolvedValue(snapshot())
    window.dispatchEvent(new Event('online'))
    expect(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' })).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('drops a recheck confirmation when another torrent with the same hash replaces its torrent between two polls', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Force recheck' }))
    expect(screen.getByRole('alertdialog', { name: 'Recheck the files?' })).toBeInTheDocument()

    getMainData.mockResolvedValue(snapshot({ added_on: DUNE_TORRENT.added_on + 60 }))
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    // The replaced torrent isn't taken for a missing one: the screen stays, not "Torrent not found".
    expect(screen.getByRole('button', { name: 'More actions: Dune: Part Two' })).toBeInTheDocument()
  })

  it.each<[string, () => Promise<void>, () => HTMLElement | null]>([
    [
      'the More menu',
      async () => userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' })),
      () => screen.queryByRole('dialog', { name: 'Dune: Part Two' }),
    ],
    [
      'the delete confirmation',
      async () => userEvent.click(await screen.findByRole('button', { name: 'Delete' })),
      () => screen.queryByRole('alertdialog', { name: 'Delete torrent?' }),
    ],
    [
      'the title sheet',
      async () => {
        vi.mocked(tmdb.searchTitles).mockResolvedValue(searchPage([]))
        await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
        await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Fix match' }))
      },
      () => screen.queryByRole('dialog', { name: 'Title match' }),
    ],
    [
      'the category sheet',
      async () => {
        vi.mocked(api.getSaveLocations).mockReturnValue(new Promise(() => {}))
        await userEvent.click(await screen.findByRole('button', { name: 'Category: Movies' }))
      },
      () => screen.queryByRole('dialog', { name: 'Category' }),
    ],
    [
      'the naming sheet',
      async () => {
        vi.mocked(api.getTorrentFiles).mockReturnValue(new Promise(() => {}))
        vi.mocked(api.exportTorrent).mockReturnValue(new Promise(() => {}))
        await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
        await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Name for a media server' }))
      },
      () => screen.queryByRole('dialog', { name: 'Name for a media server' }),
    ],
  ])('closes %s when another torrent with the same hash replaces its torrent between two polls', async (_overlay, open, overlay) => {
    renderScreen()
    await open()
    expect(overlay()).toBeInTheDocument()

    getMainData.mockResolvedValue(snapshot({ added_on: DUNE_TORRENT.added_on + 60 }))
    window.dispatchEvent(new Event('online'))
    // Confirming a delete then would delete the torrent that replaced it.
    await waitFor(() => expect(overlay()).not.toBeInTheDocument())
  })

  it('shows the torrent’s files', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Files' }))
    const files = screen.getByRole('region', { name: /Files/ })
    expect(await within(files).findByRole('checkbox', { name: 'Extras.mkv' })).not.toBeChecked()
  })

  it('says that a deletion of the torrent’s files was cut off, by its temporary torrent, and not one of another’s', async () => {
    const temporary = (of: string) => torrent(`of-${of}`, { name: api.temporaryName(of), tags: api.TEMPORARY_TAG })
    getMainData.mockResolvedValue(mainData([DUNE_TORRENT, torrent('alien'), temporary('alien')]))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Files' }))
    await screen.findByRole('checkbox', { name: 'Extras.mkv' })
    expect(screen.queryByText(/^Deleting the files hasn’t finished/)).not.toBeInTheDocument()

    getMainData.mockResolvedValue(mainData([DUNE_TORRENT, temporary('dune')]))
    window.dispatchEvent(new Event('online'))
    expect(await screen.findByText(/^Deleting the files hasn’t finished/)).toBeInTheDocument()
  })
})

describe('TorrentScreen title matching', () => {
  const GUESSED_DUNE: tmdb.Title = {
    type: 'movie',
    id: 693134,
    title: 'Dune: Part Two',
    originalTitle: 'Dune: Part Two',
    year: 2024,
    overview: '',
    posterPath: '/dune.jpg',
    backdropPath: null,
    rating: 8,
  }
  const DUNE_1984: tmdb.Title = { ...GUESSED_DUNE, id: 841, title: 'Dune', originalTitle: 'Dune', year: 1984 }

  it('shows a guessed title as it shows any other, with nothing asking whether it’s right', async () => {
    getMainData.mockResolvedValue(snapshot({ tags: '' }))
    vi.mocked(tmdb.searchTitles).mockResolvedValue(searchPage([GUESSED_DUNE]))
    renderScreen()
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(screen.getByText('Dune.Part.Two.2024.2160p.WEB-DL')).toBeInTheDocument()
    expect(screen.queryByText(/Is it right/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Yes, right' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More actions: Dune: Part Two' })).not.toHaveAccessibleDescription()
  })

  it('fixes a guessed title from the More menu through the TMDB search', async () => {
    getMainData.mockResolvedValue(snapshot({ tags: '' }))
    vi.mocked(tmdb.searchTitles).mockImplementation(async (query) => searchPage(query === 'Dune Part Two' ? [GUESSED_DUNE, DUNE_1984] : []))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Dune: Part Two' })).getByRole('button', { name: 'Fix match' }))
    const sheet = screen.getByRole('dialog', { name: 'Title match' })
    await userEvent.click(await within(sheet).findByRole('button', { name: /^Dune Movie · 1984$/ }))
    expect(await findToastOnPage('Match saved')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune' })).toBeInTheDocument()
    expect(matchesApi.saveMatches).toHaveBeenLastCalledWith({ dune: { type: 'movie', id: 841, source: 'user' } })
  })

  it('fixes a title Kinopeer tagged from the More menu too, the current one first', async () => {
    vi.mocked(tmdb.searchTitles).mockResolvedValue(searchPage([GUESSED_DUNE, DUNE_1984]))
    renderScreen()
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'More actions: Dune: Part Two' }))
    const menu = screen.getByRole('dialog', { name: 'Dune: Part Two' })
    expect(within(menu).queryByRole('link', { name: 'Open details' })).not.toBeInTheDocument()
    expect(within(menu).getByRole('link', { name: 'Movie page' })).toHaveAttribute('href', '/title/movie/693134')
    await userEvent.click(within(menu).getByRole('button', { name: 'Fix match' }))
    const sheet = screen.getByRole('dialog', { name: 'Title match' })
    expect(await within(sheet).findByRole('button', { name: /^Dune: Part Two/ })).toHaveAttribute('aria-current', 'true')
  })

  const UNMATCHED = 'This torrent isn’t matched to a movie or series'
  const more = () => screen.getByRole('button', { name: 'More actions: Some.Home.Video' })

  it('puts a dot on More when no title was found, which says why, and highlights Match title in its menu', async () => {
    getMainData.mockResolvedValue(snapshot({ tags: '', name: 'Some.Home.Video' }))
    vi.mocked(tmdb.searchTitles).mockResolvedValue(searchPage([]))
    renderScreen()
    await waitFor(() => expect(more()).toHaveAccessibleDescription(UNMATCHED))
    expect(screen.queryByText(/No title found/)).not.toBeInTheDocument()
    await userEvent.click(more())
    const pick = within(screen.getByRole('dialog', { name: 'Some.Home.Video' })).getByRole('button', { name: 'Match title' })
    // `is-highlight` is what puts the row in the accent; no role or attribute says it.
    expect(pick).toHaveClass('is-highlight')
    await userEvent.click(pick)
    expect(screen.getByRole('dialog', { name: 'Title match' })).toBeInTheDocument()
  })

  it('has no dot while the title is still being looked up', async () => {
    getMainData.mockResolvedValue(snapshot({ tags: '', name: 'Some.Home.Video' }))
    let answer = () => {}
    vi.mocked(tmdb.searchTitles).mockReturnValue(new Promise((resolve) => (answer = () => resolve(searchPage([])))))
    renderScreen()
    expect(await screen.findByRole('heading', { level: 1, name: 'Some.Home.Video' })).toBeInTheDocument()
    await waitFor(() => expect(tmdb.searchTitles).toHaveBeenCalled())
    expect(more()).not.toHaveAccessibleDescription()

    await act(async () => answer())
    await waitFor(() => expect(more()).toHaveAccessibleDescription(UNMATCHED))
  })

  it('drops the dot once a title is chosen from the menu', async () => {
    getMainData.mockResolvedValue(snapshot({ tags: '', name: 'Dune.Part.Two.Fan.Edit' }))
    vi.mocked(tmdb.searchTitles).mockImplementation(async (query) => searchPage(query === 'Dune' ? [DUNE_1984] : []))
    renderScreen()
    const dotted = () => screen.getByRole('button', { name: /^More actions: / })
    await waitFor(() => expect(dotted()).toHaveAccessibleDescription(UNMATCHED))
    const openSearch = async () => {
      await userEvent.click(dotted())
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Dune.Part.Two.Fan.Edit' })).getByRole('button', { name: 'Match title' }))
      return screen.getByRole('dialog', { name: 'Title match' })
    }
    await userEvent.click(within(await openSearch()).getByRole('button', { name: 'Close' }))
    // A cancel comes back to the menu on a phone (#759), which is closed in turn.
    const menu = await screen.findByRole('dialog', { name: 'Dune.Part.Two.Fan.Edit' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Title match' })).not.toBeInTheDocument())
    // In front again: `is-behind` steps a sheet back in Sheet.css, and no role or attribute shows that.
    expect(menu).not.toHaveClass('is-behind')
    await userEvent.click(within(menu).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(matchesApi.saveMatches).not.toHaveBeenCalled()
    expect(dotted()).toHaveAccessibleDescription(UNMATCHED)

    const sheet = await openSearch()
    const search = within(sheet).getByRole('searchbox', { name: 'Search TMDB' })
    await userEvent.clear(search)
    await userEvent.type(search, 'Dune')
    await userEvent.click(await within(sheet).findByRole('button', { name: /^Dune Movie · 1984$/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune' })).toBeInTheDocument()
    expect(screen.getByText('Dune.Part.Two.Fan.Edit')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More actions: Dune' })).not.toHaveAccessibleDescription()
    expect(matchesApi.saveMatches).toHaveBeenLastCalledWith({ dune: { type: 'movie', id: 841, source: 'user' } })
  })

  it('keeps the dot and Match title on while qBittorrent is unreachable: the choice is saved on Kinopeer’s server', async () => {
    getMainData.mockResolvedValue(snapshot({ tags: '', name: 'Some.Home.Video' }))
    vi.mocked(tmdb.searchTitles).mockResolvedValue(searchPage([]))
    renderScreen()
    await waitFor(() => expect(more()).toHaveAccessibleDescription(UNMATCHED))
    getMainData.mockRejectedValue(qbittorrentDown())
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled())
    expect(more()).toHaveAccessibleDescription(UNMATCHED)
    await userEvent.click(more())
    expect(within(screen.getByRole('dialog', { name: 'Some.Home.Video' })).getByRole('button', { name: 'Match title' })).toBeEnabled()
  })
})

namesTheFailedLink('The torrent’s page, when the poll fails before its first answer', {
  service: 'qbittorrent',
  show: async (error) => {
    getMainData.mockRejectedValue(error)
    renderScreen()
    await screen.findByRole('heading', { level: 2 })
    return screen.getByRole('main')
  },
  says: { kinopeer: 'Kinopeer isn’t answering', service: 'qBittorrent isn’t answering' },
})
