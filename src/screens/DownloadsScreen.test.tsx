import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router'
import * as matchesApi from '../api/matches'
import * as api from '../api/qbittorrent'
import type { MainData, Torrent } from '../api/qbittorrent'
import * as tmdb from '../api/tmdb'
import * as proxySignIn from '../pwa/proxySignIn'
import { TAB_RETURN, forgetTabPlaces, saveTabPlace } from '../lib/tabPlaces'
import { takeTelemetry, telemetryEpoch } from '../api/settings/telemetryState'
import { getSettings, resetSettings, updateSettings } from '../settings/settings'
import { namesTheFailedLink } from '../test/failedLinks'
import { mainData, searchPage, title, torrent as fixtureTorrent } from '../test/fixtures'
import { stubDesktop } from '../lib/stubDesktop'
import { held } from '../test/held'
import { controlledByServiceWorker, findToastOnPage, qbittorrentDown, renderWithRouter, saying } from '../test/render'
import { resetServerMatches } from '../torrents/serverMatches'
import { clearTitleMatchCache } from '../torrents/useTitleMatches'
import * as usage from '../telemetry/usage'
import { DownloadsScreen } from './DownloadsScreen'

/** Hides the page, which stops the poll until the test ends. */
function stopPolling() {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  onTestFinished(() => hidden.mockRestore())
}

vi.mock('../telemetry/usage', async (importOriginal) => ({ ...(await importOriginal<typeof usage>()), captureUsage: vi.fn() }))

vi.mock('../pwa/proxySignIn', async (importOriginal) => ({
  ...(await importOriginal<typeof proxySignIn>()),
  loadPastTheShell: vi.fn(),
}))
vi.mock('../api/qbittorrent', async (importOriginal) => {
  const actual = await importOriginal<typeof api>()
  return {
    ...actual,
    getMainData: vi.fn(),
    stopTorrents: vi.fn(),
    startTorrents: vi.fn(),
    deleteTorrents: vi.fn(),
    recheckTorrents: vi.fn(),
    reannounceTorrents: vi.fn(),
    setSpeedLimits: vi.fn(),
    getSaveLocations: vi.fn(),
    setTorrentLocation: vi.fn(),
    toggleSpeedLimitsMode: vi.fn(),
    getTorrentFiles: vi.fn(),
    getTorrents: vi.fn(),
    toggleFirstLastPiecePrio: vi.fn(),
    exportTorrent: vi.fn(),
    renameFiles: vi.fn(),
  }
})

vi.mock('../api/tmdb', async (importOriginal) => {
  const actual = await importOriginal<typeof tmdb>()
  return { ...actual, searchTitles: vi.fn() }
})

vi.mock('../api/matches', async (importOriginal) => ({
  ...(await importOriginal<typeof matchesApi>()),
  getMatches: vi.fn(),
  saveMatches: vi.fn(),
}))

const getMainData = vi.mocked(api.getMainData)
const searchTitles = vi.mocked(tmdb.searchTitles)

/** A torrent as this screen's rows expect it: 1 GB and added at the epoch, the rest from the shared fixture. */
const torrent = (hash: string, fields: Partial<Torrent>) => fixtureTorrent(hash, { size: 1_000_000_000, added_on: 0, ...fields })

const SNAPSHOT: MainData = mainData(
  [
    torrent('dune', {
      name: 'Dune.Part.Two.2024.2160p.WEB-DL',
      progress: 0.42,
      dlspeed: 4_300_000,
      eta: 720,
      priority: 1,
      size: 21_400_000_000,
    }),
    torrent('andor', { name: 'Andor.S02.1080p', state: 'uploading', progress: 1, upspeed: 120_000 }),
    torrent('alien', { name: 'Alien.Romulus.2024.1080p', state: 'stoppedDL', progress: 0.1 }),
  ],
  { free_space_on_disk: 1_210_000_000_000 },
)

const DUNE_TITLE = title('movie', 693134, 'Dune: Part Two', 2024, { posterPath: null, rating: 8 })
const ANDOR_TITLE = title('tv', 83867, 'Andor', 2022, { posterPath: null, rating: 8 })

function renderScreen(state?: unknown, onSelectingChange?: (selecting: boolean) => void) {
  return renderWithRouter(<DownloadsScreen onSessionLost={vi.fn()} onSelectingChange={onSelectingChange} />, [{ pathname: '/', state }])
}

beforeEach(() => {
  vi.resetAllMocks()
  clearTitleMatchCache()
  resetServerMatches()
  vi.mocked(matchesApi.getMatches).mockResolvedValue({})
  vi.mocked(matchesApi.saveMatches).mockImplementation(async (changes) => changes as matchesApi.Matches)
  resetSettings()
  getMainData.mockResolvedValue(SNAPSHOT)
  searchTitles.mockResolvedValue(searchPage([]))
})

describe('DownloadsScreen', () => {
  it('switches qBittorrent’s alternative speed limits from the header, and says when that fails', async () => {
    vi.mocked(api.toggleSpeedLimitsMode).mockRejectedValue(new TypeError('Failed to fetch'))
    renderScreen()
    const button = await screen.findByRole('button', { name: 'Alternative speed limits' })
    expect(button).toHaveAttribute('aria-pressed', 'false')

    await userEvent.click(button)
    expect(api.toggleSpeedLimitsMode).toHaveBeenCalled()
    expect(await screen.findByRole('status', { name: saying('Couldn’t switch the speed limits. Try again.') })).toBeInTheDocument()
  })

  it('shows the poll’s ring in the title row', async () => {
    renderScreen()
    expect(await screen.findByRole('img', { name: /^Updated at / })).toBeInTheDocument()
  })

  it('has no speed limits switch until qBittorrent says which limits apply', async () => {
    const { use_alt_speed_limits: _, ...serverState } = SNAPSHOT.server_state!
    getMainData.mockResolvedValue({ ...SNAPSHOT, server_state: serverState })
    renderScreen()
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Alternative speed limits' })).not.toBeInTheDocument()
  })

  it('shows a loading state, then the torrents in queue order', async () => {
    getMainData.mockReturnValueOnce(new Promise(() => {}))
    const { unmount } = renderScreen()
    expect(screen.getByRole('status', { name: saying('Loading downloads') })).toBeInTheDocument()
    unmount()

    renderScreen()
    const items = await screen.findAllByRole('listitem')
    expect(items.map((item) => within(item).getByRole('heading').textContent)).toEqual([
      'Dune.Part.Two.2024.2160p.WEB-DL',
      'Andor.S02.1080p',
      'Alien.Romulus.2024.1080p',
    ])
  })

  it('comes back through the Downloads tab to where the tab was left, once the list is in', async () => {
    // Nothing kept for the entry itself, which every test's router calls "default".
    sessionStorage.clear()
    forgetTabPlaces()
    saveTabPlace('/', { search: '', y: 900 })
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    onTestFinished(() => scrollTo.mockRestore())
    let answer = () => {}
    getMainData.mockReturnValueOnce(new Promise((resolve) => (answer = () => resolve(SNAPSHOT))))
    renderScreen(TAB_RETURN)
    expect(screen.getByRole('status', { name: saying('Loading downloads') })).toBeInTheDocument()
    expect(scrollTo).not.toHaveBeenCalled()

    answer()
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)
    expect(scrollTo).toHaveBeenCalledWith(0, 900)
  })

  it('shows the TMDB title and poster once matched, with the release name below', async () => {
    searchTitles.mockImplementation(async (query) =>
      searchPage(
        query === 'Dune Part Two'
          ? [{ type: 'movie', id: 693134, title: 'Dune: Part Two', originalTitle: 'Dune: Part Two', year: 2024, overview: '', posterPath: '/dune.jpg', backdropPath: null, rating: 8 }]
          : [],
      ),
    )
    const { container } = renderScreen()
    expect(await screen.findByText('Dune: Part Two')).toBeInTheDocument()
    const [dune] = screen.getAllByRole('listitem')
    expect(within(dune).getByRole('heading')).toHaveTextContent('Dune: Part Two2024')
    expect(within(dune).getByText('Dune.Part.Two.2024.2160p.WEB-DL')).toBeInTheDocument()
    expect(container.querySelector('img')).toHaveAttribute('src', '/tmdb-img/w185/dune.jpg')
    expect(within(dune).getByRole('progressbar', { name: 'Dune: Part Two: progress' })).toBeInTheDocument()
  })

  it('switches to a poster grid and remembers it', async () => {
    searchTitles.mockImplementation(async (query) =>
      searchPage(
        query === 'Dune Part Two'
          ? [{ type: 'movie', id: 693134, title: 'Dune: Part Two', originalTitle: 'Dune: Part Two', year: 2024, overview: '', posterPath: '/dune.jpg', backdropPath: null, rating: 8 }]
          : [],
      ),
    )
    const { container, unmount } = renderScreen()
    await screen.findByText('Dune: Part Two')
    const view = within(screen.getByRole('radiogroup', { name: 'View' }))
    expect(view.getByRole('radio', { name: 'List', checked: true })).toBeInTheDocument()

    await userEvent.click(view.getByRole('radio', { name: 'Grid' }))
    expect(view.getByRole('radio', { name: 'Grid', checked: true })).toBeInTheDocument()
    expect(getSettings().downloadsView).toBe('grid')
    const [dune, andor] = screen.getAllByRole('listitem')
    expect(within(dune).getByRole('heading')).toHaveTextContent('Dune: Part Two')
    expect(within(dune).getByText('42% · ↓ 4.3 MB/s')).toBeInTheDocument()
    expect(within(dune).getByText('Downloading')).toBeInTheDocument()
    expect(within(dune).getByRole('progressbar', { name: 'Dune: Part Two: progress' })).toHaveAttribute('aria-valuenow', '42')
    expect(within(dune).getByLabelText('Queue position 1')).toBeInTheDocument()
    expect(within(dune).getByRole('link')).toHaveAttribute('href', '/torrent/dune')
    expect(container.querySelector('img')).toHaveAttribute('src', '/tmdb-img/w342/dune.jpg')
    expect(within(andor).getByText('100% · ↑ 120 KB/s')).toBeInTheDocument()
    unmount()

    renderScreen()
    expect(await screen.findByRole('radio', { name: 'Grid', checked: true })).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Alien.Romulus.2024.1080p' }))
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Resume' })).toBeInTheDocument()
  })

  it('shows the release name in the grid until a title is matched', async () => {
    updateSettings({ downloadsView: 'grid' })
    renderScreen()
    const cards = await screen.findAllByRole('listitem')
    expect(within(cards[2]).getByRole('heading', { name: 'Alien.Romulus.2024.1080p' })).toBeInTheDocument()
    // The button on a card is desktop's, shown on hover.
    expect(within(cards[2]).queryByRole('button', { name: /Resume/ })).not.toBeInTheDocument()
  })

  it('shows placeholder cards while loading in the grid', () => {
    updateSettings({ downloadsView: 'grid' })
    getMainData.mockReturnValue(new Promise(() => {}))
    renderScreen()
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Loading downloads')
    // Placeholders are hidden from assistive tech; the live region names the state instead.
    expect(status.querySelectorAll('[aria-hidden="true"]')).toHaveLength(4)
  })

  it('shows transfer totals and free space', async () => {
    renderScreen()
    expect(await screen.findByText('1.21 TB free')).toBeInTheDocument()
    expect(screen.getByText('Download speed').parentElement).toHaveTextContent('4.3 MB/s')
    expect(screen.getByText('Upload speed').parentElement).toHaveTextContent('120 KB/s')
  })

  it('shows no free space when qBittorrent reports 0, which means it can’t tell', async () => {
    getMainData.mockResolvedValue({ ...SNAPSHOT, server_state: { ...SNAPSHOT.server_state, free_space_on_disk: 0 } })
    renderScreen()
    expect(await screen.findByText('Download speed')).toBeInTheDocument()
    expect(screen.getByText('Download speed').parentElement).toHaveTextContent('4.3 MB/s')
    expect(screen.queryByText(/free$/)).not.toBeInTheDocument()
  })

  it('filters by status with counts', async () => {
    renderScreen()
    await screen.findAllByRole('listitem')
    const filters = within(screen.getByRole('group', { name: 'Filter by status' }))
    expect(filters.getByRole('button', { name: 'All 3', pressed: true })).toBeInTheDocument()

    await userEvent.click(filters.getByRole('button', { name: 'Seeding 1' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'Andor.S02.1080p' })).toBeInTheDocument()

    await userEvent.click(filters.getByRole('button', { name: 'Error 0' }))
    expect(screen.getByRole('heading', { name: 'Nothing matches' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })

  it('sorts the list, hides queue positions outside the queue order and remembers the sort', async () => {
    const headings = () => screen.getAllByRole('listitem').map((item) => within(item).getByRole('heading').textContent)
    const { unmount } = renderScreen()
    await screen.findAllByRole('listitem')
    // On a phone the sort opens as a sheet, a dialog, which is modal, so the button has no expanded state.
    expect(screen.getByRole('button', { name: 'Sort: Priority' })).toHaveAttribute('aria-haspopup', 'dialog')
    expect(screen.getByRole('button', { name: 'Sort: Priority' })).not.toHaveAttribute('aria-expanded')
    await userEvent.click(screen.getByRole('button', { name: 'Sort: Priority' }))
    const sheet = within(screen.getByRole('dialog', { name: 'Sort & filter' }))
    expect(sheet.getByRole('radio', { name: 'Priority', checked: true })).toBeInTheDocument()
    expect(sheet.getByRole('radio', { name: 'Priority' })).toHaveAccessibleDescription('Queue order')
    // The hint is Priority's alone: shown once, and describing no other option.
    expect(sheet.getAllByText('Queue order')).toHaveLength(1)
    expect(sheet.getByRole('radio', { name: 'Name' })).not.toHaveAccessibleDescription()
    const sorts = within(sheet.getByRole('group', { name: 'Sort' })).getAllByRole('radio')
    expect(sorts.map((radio) => radio.getAttribute('value'))).toEqual([
      'priority',
      'added',
      'name',
      'progress',
      'status',
      'size',
      'speed',
      'eta',
    ])

    await userEvent.click(sheet.getByRole('radio', { name: 'Name' }))
    expect(sheet.getByRole('radio', { name: 'Name', checked: true })).toBeInTheDocument()
    expect(headings()).toEqual(['Alien.Romulus.2024.1080p', 'Andor.S02.1080p', 'Dune.Part.Two.2024.2160p.WEB-DL'])
    expect(screen.queryByLabelText(/Queue position/)).not.toBeInTheDocument()
    expect(getSettings().downloadsSort).toBe('name')

    await userEvent.click(sheet.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    unmount()

    renderScreen()
    await screen.findAllByRole('listitem')
    expect(screen.getByRole('button', { name: 'Sort: Name' })).toHaveTextContent('Name')
    expect(headings()[0]).toBe('Alien.Romulus.2024.1080p')
  })

  it('filters by type, counting within it, and resets it with the other filters', async () => {
    searchTitles.mockImplementation(async (query) => searchPage(query === 'Dune Part Two' ? [DUNE_TITLE] : []))
    renderScreen()
    await screen.findByText('Dune: Part Two')
    expect(screen.getByRole('button', { name: 'Sort: Priority' })).toHaveProperty('textContent', 'Priority')
    await userEvent.click(screen.getByRole('button', { name: 'Sort: Priority' }))
    const sheet = within(screen.getByRole('dialog', { name: 'Sort & filter' }))
    const types = within(sheet.getByRole('radiogroup', { name: 'Type' }))
    expect(types.getByRole('radio', { name: 'All', checked: true })).toBeInTheDocument()

    // Season markers make Andor a series; Alien has no title and no markers, so it shows only under All.
    await userEvent.click(types.getByRole('radio', { name: 'Series' }))
    expect(screen.getAllByRole('listitem').map((item) => within(item).getByRole('heading').textContent)).toEqual([
      'Andor.S02.1080p',
    ])
    await userEvent.click(types.getByRole('radio', { name: 'Movies' }))
    expect(screen.getAllByRole('listitem').map((item) => within(item).getByRole('heading').textContent)).toEqual([
      'Dune: Part Two2024',
    ])
    await userEvent.click(sheet.getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('button', { name: 'Sort: Priority, Movies' })).toHaveProperty('textContent', 'Priority Movies')

    const filters = within(screen.getByRole('group', { name: 'Filter by status' }))
    expect(filters.getByRole('button', { name: 'All 1', pressed: true })).toBeInTheDocument()
    await userEvent.click(filters.getByRole('button', { name: 'Seeding 0' }))
    await userEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByRole('button', { name: 'Sort: Priority' })).toHaveTextContent(/^Priority$/)
  })

  it('shows the list in the remembered direction, reverses it from the direction button, and takes a pick in the sheet in its usual direction', async () => {
    updateSettings({ downloadsSort: 'name', downloadsSortDescending: true })
    renderScreen()
    await screen.findAllByRole('listitem')
    const titles = () => screen.getAllByRole('listitem').map((item) => within(item).getByRole('heading').textContent)
    const A_TO_Z = ['Alien.Romulus.2024.1080p', 'Andor.S02.1080p', 'Dune.Part.Two.2024.2160p.WEB-DL']
    expect(titles()).toEqual([...A_TO_Z].reverse())

    await userEvent.click(screen.getByRole('button', { name: 'Descending' }))
    expect(titles()).toEqual(A_TO_Z)
    expect(getSettings()).toMatchObject({ downloadsSort: 'name', downloadsSortDescending: false })

    // The sheet has no direction: a pick there is the sort's usual one, not the one the list was in.
    await userEvent.click(screen.getByRole('button', { name: 'Sort: Name' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Sort & filter' })).getByRole('radio', { name: 'Size' }))
    expect(getSettings()).toMatchObject({ downloadsSort: 'size', downloadsSortDescending: true })
  })

  it('sorts by the TMDB title once matched', async () => {
    updateSettings({ downloadsSort: 'name' })
    searchTitles.mockImplementation(async (query) => searchPage(query === 'Andor' ? [{ ...ANDOR_TITLE, title: 'Zorro' }] : []))
    renderScreen()
    await screen.findByText('Zorro')
    expect(screen.getAllByRole('listitem').map((item) => within(item).getByRole('heading').textContent)).toEqual([
      'Alien.Romulus.2024.1080p',
      'Dune.Part.Two.2024.2160p.WEB-DL',
      'Zorro2022',
    ])
  })

  it('filters by name', async () => {
    renderScreen()
    await screen.findAllByRole('listitem')
    await userEvent.click(screen.getByRole('button', { name: 'Filter by name', pressed: false }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter by name' }), 'alien')
    expect(screen.getAllByRole('listitem')).toHaveLength(1)

    await userEvent.click(screen.getByRole('button', { name: 'Filter by name', pressed: true }))
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })

  it('links each row to the torrent page', async () => {
    renderScreen()
    expect(await screen.findByRole('link', { name: /Andor\.S02\.1080p/ })).toHaveAttribute('href', '/torrent/andor')
  })

  it('pauses a torrent from the row menu', async () => {
    vi.mocked(api.stopTorrents).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    const sheet = screen.getByRole('dialog', { name: 'Andor.S02.1080p' })
    expect(within(sheet).getByRole('link', { name: 'Open details' })).toHaveAttribute('href', '/torrent/andor')
    // No title yet, so no title page to open.
    expect(within(sheet).queryByRole('link', { name: /page$/ })).not.toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Pause' }))
    expect(api.stopTorrents).toHaveBeenCalledWith(['andor'])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('deletes a torrent from the row menu after confirmation', async () => {
    vi.mocked(api.deleteTorrents).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Delete torrent?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    expect(api.deleteTorrents).toHaveBeenCalledWith(['andor'], false)
    expect(await findToastOnPage('Torrent deleted')).toBeInTheDocument()
  })

  it('comes back to the row menu from a sheet it opened that was cancelled (#759)', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    const menu = screen.getByRole('dialog', { name: 'Andor.S02.1080p' })
    await userEvent.click(within(menu).getByRole('button', { name: 'Speed limits' }))
    // `is-behind` steps the menu back in Sheet.css; no role or attribute shows that.
    expect(menu).toHaveClass('is-behind')
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Speed limits' })).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Speed limits' })).not.toBeInTheDocument())
    expect(menu).not.toHaveClass('is-behind')
    expect(menu).toBeInTheDocument()
  })

  it('keeps the row menu behind a delete’s confirmation, comes back to it on Cancel and closes it with the delete (#759)', async () => {
    vi.mocked(api.deleteTorrents).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    const menu = screen.getByRole('dialog', { name: 'Andor.S02.1080p' })
    await userEvent.click(within(menu).getByRole('button', { name: 'Delete' }))
    // `is-behind` steps the menu back in Sheet.css; no role or attribute shows that.
    expect(menu).toHaveClass('is-behind')
    await userEvent.click(within(screen.getByRole('alertdialog', { name: 'Delete torrent?' })).getByRole('button', { name: 'Cancel' }))
    expect(menu).not.toHaveClass('is-behind')

    await userEvent.click(within(menu).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(screen.getByRole('alertdialog', { name: 'Delete torrent?' })).getByRole('button', { name: 'Delete' }))
    expect(await findToastOnPage('Torrent deleted')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('moves a torrent’s files from the row menu and says where', async () => {
    vi.mocked(api.getSaveLocations).mockResolvedValue({ defaultPath: '/downloads', categories: [], categoryPaths: false, subcategories: false, relocateOnCategoryChange: true, downloadPath: false })
    vi.mocked(api.setTorrentLocation).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    // A hidden page doesn't poll, so only the screen's own refresh can bring qBittorrent's next answer.
    stopPolling()
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move files…' }))
    const sheet = screen.getByRole('dialog', { name: 'Move files' })
    const field = within(sheet).getByRole('textbox', { name: 'Folder' })
    await userEvent.clear(field)
    await userEvent.type(field, '/media/tv')
    // The list asks qBittorrent again right after the move, so the row shows the move without a poll.
    getMainData.mockResolvedValue({
      ...SNAPSHOT,
      torrents: { ...SNAPSHOT.torrents, andor: { ...SNAPSHOT.torrents!.andor, state: 'moving' } },
    })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Move' }))
    expect(api.setTorrentLocation).toHaveBeenCalledWith(['andor'], '/media/tv')
    expect(await findToastOnPage('Moving files to /media/tv')).toBeInTheDocument()
    const andor = screen.getByRole('link', { name: /Andor\.S02\.1080p/ }).closest('li')!
    expect(await within(andor).findByText('Checking', { exact: true })).toBeInTheDocument()
  })

  it('reannounces a torrent from the row menu, and rechecks it after confirmation', async () => {
    vi.mocked(api.getTorrentFiles).mockResolvedValue([{ index: 0, name: 'Andor.S02.1080p.mkv', size: 1e9, progress: 1, priority: 1 }])
    vi.mocked(api.getTorrents).mockResolvedValue([SNAPSHOT.torrents!.andor as Torrent])
    vi.mocked(api.recheckTorrents).mockResolvedValue()
    vi.mocked(api.reannounceTorrents).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reannounce' }))
    expect(api.reannounceTorrents).toHaveBeenCalledWith(['andor'])
    expect(await findToastOnPage('Announced to the trackers')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Force recheck' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Recheck the files?' })
    expect(confirm).toHaveTextContent('Andor.S02.1080p')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Force recheck' }))
    expect(api.recheckTorrents).toHaveBeenCalledWith(['andor'])
    expect(await findToastOnPage('Checking the files')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('drops a recheck confirmation whose torrent went away, so it doesn’t open again when the torrent is back', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Force recheck' }))
    expect(screen.getByRole('alertdialog', { name: 'Recheck the files?' })).toBeInTheDocument()

    const { andor, ...others } = SNAPSHOT.torrents!
    getMainData.mockResolvedValue({ ...SNAPSHOT, torrents: others })
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'More actions: Andor.S02.1080p' })).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    getMainData.mockResolvedValue({ ...SNAPSHOT, torrents: { ...others, andor } })
    window.dispatchEvent(new Event('online'))
    expect(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' })).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('drops a recheck confirmation when another torrent with the same hash replaces its torrent between two polls', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Force recheck' }))
    expect(screen.getByRole('alertdialog', { name: 'Recheck the files?' })).toBeInTheDocument()

    const { andor, ...others } = SNAPSHOT.torrents!
    getMainData.mockResolvedValue({ ...SNAPSHOT, torrents: { ...others, andor: { ...andor, added_on: andor.added_on! + 60 } } })
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('deletes only the selected torrents still there when another with the same hash replaced one of them', async () => {
    vi.mocked(api.deleteTorrents).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Alien.Romulus.2024.1080p' }))
    await userEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('alertdialog', { name: 'Delete torrents?' })).toBeInTheDocument()

    const { andor, ...others } = SNAPSHOT.torrents!
    getMainData.mockResolvedValue({ ...SNAPSHOT, torrents: { ...others, andor: { ...andor, added_on: andor.added_on! + 60 } } })
    window.dispatchEvent(new Event('online'))
    const confirm = await screen.findByRole('alertdialog', { name: 'Delete torrent?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    // Not the torrent that replaced Andor's.
    expect(api.deleteTorrents).toHaveBeenCalledWith(['alien'], false)
  })

  it('drops a delete confirmation whose torrent went away, so it doesn’t open again when the torrent is back', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('alertdialog', { name: 'Delete torrent?' })).toBeInTheDocument()

    const { andor, ...others } = SNAPSHOT.torrents!
    getMainData.mockResolvedValue({ ...SNAPSHOT, torrents: others })
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'More actions: Andor.S02.1080p' })).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    getMainData.mockResolvedValue({ ...SNAPSHOT, torrents: { ...others, andor } })
    window.dispatchEvent(new Event('online'))
    expect(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' })).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  // The torrent each overlay is for: Andor's unless it says.
  it.each<[string, () => Promise<void>, () => HTMLElement | null, string?]>([
    [
      'the row menu',
      async () => userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' })),
      () => screen.queryByRole('dialog', { name: 'Andor.S02.1080p' }),
    ],
    [
      'the delete confirmation',
      async () => {
        await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
        await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
      },
      () => screen.queryByRole('alertdialog', { name: 'Delete torrent?' }),
    ],
    [
      'the selection’s delete confirmation',
      async () => {
        await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
        await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
        await userEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'Delete' }))
      },
      () => screen.queryByRole('alertdialog', { name: 'Delete torrent?' }),
    ],
    [
      'the title sheet',
      async () => {
        await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
        await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Match title' }))
      },
      () => screen.queryByRole('dialog', { name: 'Title match' }),
    ],
    [
      'the naming sheet',
      async () => {
        searchTitles.mockImplementation(async (query) => searchPage(query === 'Dune Part Two' ? [DUNE_TITLE] : []))
        vi.mocked(api.getTorrentFiles).mockReturnValue(new Promise(() => {}))
        vi.mocked(api.exportTorrent).mockReturnValue(new Promise(() => {}))
        await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
        await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Name for a media server' }))
      },
      () => screen.queryByRole('dialog', { name: 'Name for a media server' }),
      'dune',
    ],
  ])('closes %s when another torrent with the same hash replaces its torrent between two polls', async (_overlay, open, overlay, hash = 'andor') => {
    renderScreen()
    await open()
    expect(overlay()).toBeInTheDocument()

    const torrents = SNAPSHOT.torrents!
    getMainData.mockResolvedValue({ ...SNAPSHOT, torrents: { ...torrents, [hash]: { ...torrents[hash], added_on: torrents[hash].added_on! + 60 } } })
    window.dispatchEvent(new Event('online'))
    // Confirming a delete then would delete the torrent that replaced it.
    await waitFor(() => expect(overlay()).not.toBeInTheDocument())
  })

  it('keeps the speed limits open when a pause sent before them comes back', async () => {
    let paused = () => {}
    vi.mocked(api.stopTorrents).mockReturnValue(new Promise((resolve) => (paused = () => resolve())))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    const actions = screen.getByRole('dialog', { name: 'Andor.S02.1080p' })
    await userEvent.click(within(actions).getByRole('button', { name: 'Pause' }))
    await userEvent.click(within(actions).getByRole('button', { name: 'Speed limits' }))
    expect(screen.getByRole('dialog', { name: 'Speed limits' })).toBeInTheDocument()
    // The pause closes the menu it was sent from, which is gone already; the sheet opened since stays.
    await act(async () => paused())
    expect(api.stopTorrents).toHaveBeenCalledWith(['andor'])
    expect(screen.getByRole('dialog', { name: 'Speed limits' })).toBeInTheDocument()
  })

  it('sets a torrent’s speed limits from the row menu, and asks qBittorrent again right away', async () => {
    vi.mocked(api.setSpeedLimits).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    // A hidden page doesn't poll, so only the screen's own refresh can bring qBittorrent's next answer.
    stopPolling()
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Speed limits' }))
    const sheet = screen.getByRole('dialog', { name: 'Speed limits' })
    expect(within(sheet).getByText('Andor.S02.1080p')).toBeInTheDocument()
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Download limit, MB/s' }), '2')
    getMainData.mockResolvedValue({
      ...SNAPSHOT,
      torrents: { ...SNAPSHOT.torrents, andor: { ...SNAPSHOT.torrents!.andor, dl_limit: 2_000_000 } },
    })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    // What the sheet sends is its own tests' business; here, that it's for this torrent.
    expect(vi.mocked(api.setSpeedLimits).mock.calls[0][0]).toEqual(['andor'])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Opened again, the sheet starts from the limit qBittorrent now reports.
    await userEvent.click(screen.getByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Speed limits' }))
    expect(await screen.findByRole('textbox', { name: 'Download limit, MB/s' })).toHaveValue('2')
  })

  it('offers to fix a guessed title in the row menu without asking whether it’s right', async () => {
    searchTitles.mockImplementation(async (query) => searchPage(query === 'Dune Part Two' ? [DUNE_TITLE] : []))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    const sheet = screen.getByRole('dialog', { name: 'Dune: Part Two' })
    expect(within(sheet).getByRole('link', { name: 'Movie page' })).toHaveAttribute('href', '/title/movie/693134')
    expect(within(sheet).queryByText(/Is it right/)).not.toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Fix match' }))
    expect(screen.getByRole('dialog', { name: 'Title match' })).toBeInTheDocument()
  })

  it('names a movie’s files for a media server from the row menu, by the title the row shows', async () => {
    searchTitles.mockImplementation(async (query) => searchPage(query === 'Dune Part Two' ? [DUNE_TITLE] : []))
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

  it('reads the files of another season in the show’s folder before naming a series’ episodes from the row menu', async () => {
    searchTitles.mockImplementation(async (query) => searchPage(query.startsWith('Andor') ? [ANDOR_TITLE] : []))
    const show = 'Andor (2022)'
    getMainData.mockResolvedValue(
      mainData([
        torrent('andor', { name: 'Andor.S02.1080p', save_path: '/tv', content_path: '/tv/Andor.S02.1080p' }),
        torrent('andor1', { name: 'Andor.S01.1080p', tags: 'tmdb:tv:83867', save_path: '/tv', content_path: `/tv/${show}` }),
      ]),
    )
    vi.mocked(api.getTorrentFiles).mockImplementation(async (hash) => [
      { index: 0, name: hash === 'andor' ? 'Andor.S02.1080p/Andor.S02E01.mkv' : `${show}/Season 02/${show} S02E01.mkv`, size: 1, progress: 1, priority: 1 },
    ])
    vi.mocked(api.exportTorrent).mockRejectedValue(new Error('no metadata'))
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Andor' })).getByRole('button', { name: 'Name for a media server' }))
    const sheet = screen.getByRole('dialog', { name: 'Name for a media server' })
    expect(
      await within(sheet).findByRole('status', {
        name: saying(`Another torrent, “Andor.S01.1080p”, is in the folder “${show}”, and its files may be where naming would put this one’s.`),
      }),
    ).toBeInTheDocument()
    expect(api.getTorrentFiles).toHaveBeenCalledWith('andor1', expect.anything())
  })

  it('picks a title from the row menu, Match title in the accent, for a torrent with none', async () => {
    renderScreen()
    // Every torrent's lookup has answered (TMDB found nothing) before the menu opens.
    await waitFor(() => expect(searchTitles).toHaveBeenCalledTimes(3))
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    searchTitles.mockResolvedValue(searchPage([ANDOR_TITLE]))
    const pick = within(screen.getByRole('dialog')).getByRole('button', { name: 'Match title' })
    // `is-highlight` is what puts the row in the accent; no role or attribute says it.
    expect(pick).toHaveClass('is-highlight')
    await userEvent.click(pick)
    const sheet = screen.getByRole('dialog', { name: 'Title match' })
    await userEvent.click(await within(sheet).findByRole('button', { name: /^Andor/ }))
    expect(await findToastOnPage('Match saved')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Andor' }))
    expect(within(screen.getByRole('dialog', { name: 'Andor' })).getByRole('link', { name: 'Series page' })).toHaveAttribute(
      'href',
      '/title/tv/83867',
    )
  })

  it('says an added release once: the entry’s state goes, so Back or a reload doesn’t say it again', async () => {
    const State = () => <output aria-label="Location state">{JSON.stringify(useLocation().state)}</output>
    renderWithRouter(
      <>
        <DownloadsScreen onSessionLost={vi.fn()} />
        <State />
      </>,
      [{ pathname: '/', state: { added: 'Dune: Part Two' } }],
    )
    expect(screen.getByRole('status', { name: saying('“Dune: Part Two” added to downloads') })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('status', { name: 'Location state' })).toHaveTextContent('null'))
  })

  it('confirms a release added from the releases screen', async () => {
    renderScreen({ added: 'Dune: Part Two' })
    expect(screen.getByRole('status', { name: saying('“Dune: Part Two” added to downloads') })).toBeInTheDocument()
  })

  it('shows the empty state without torrents', async () => {
    getMainData.mockResolvedValue({ rid: 1, full_update: true })
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'No downloads yet' })).toBeInTheDocument()
  })

  it('says when qBittorrent can’t be reached at all, and when it answers again', async () => {
    // Under a service worker, as over HTTPS, so only the cause keeps Open again away.
    controlledByServiceWorker()
    getMainData.mockRejectedValueOnce(qbittorrentDown())
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'qBittorrent isn’t answering' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open again' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)
    expect(screen.queryByRole('heading', { name: 'qBittorrent isn’t answering' })).not.toBeInTheDocument()
    expect(screen.getByRole('status', { name: saying('Reconnected to qBittorrent') })).toBeInTheDocument()
  })

  it('says when Kinopeer itself can’t be reached and opens the page again past the shell, before any answer and after one', async () => {
    controlledByServiceWorker()
    const loadPastTheShell = vi.mocked(proxySignIn.loadPastTheShell)
    getMainData.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'Kinopeer isn’t answering' })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Retrying automatically. If you’re sure the server running Kinopeer is on and reachable on your network, your browser may need to confirm its certificate again: open Kinopeer again.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Open again' }))
    expect(loadPastTheShell).toHaveBeenCalledOnce()

    // The poll retries by itself, here at once as the device comes back online.
    window.dispatchEvent(new Event('online'))
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)
    getMainData.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    window.dispatchEvent(new Event('online'))
    const banner = await screen.findByRole('status', { name: saying('Kinopeer isn’t answering') })
    // The banner says when to use it, with the same words as everywhere.
    expect(banner).toHaveTextContent('If you’re sure the server running Kinopeer is on and reachable on your network')
    await userEvent.click(within(banner).getByRole('button', { name: 'Open again' }))
    expect(loadPastTheShell).toHaveBeenCalledTimes(2)
  })

  it('keeps the last state with its age when qBittorrent stops answering', async () => {
    // Under a service worker, as over HTTPS, so only the cause keeps Open again away.
    controlledByServiceWorker()
    renderScreen()
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)

    getMainData.mockRejectedValueOnce(qbittorrentDown())
    window.dispatchEvent(new Event('online'))
    const banner = await screen.findByRole('status', { name: saying('qBittorrent isn’t answering') })
    expect(screen.getByRole('status', { name: saying('Updated just now · actions paused') })).toBeInTheDocument()
    // qBittorrent's own outage: Retry polls, nothing loads the page past the shell or says to.
    expect(within(banner).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(within(banner).queryByRole('button', { name: 'Open again' })).not.toBeInTheDocument()
    expect(banner).not.toHaveTextContent('open Kinopeer again')
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })
})

describe('DownloadsScreen’s swiped row', () => {
  // jsdom has no element.scrollTo, which sends a row back.
  beforeEach(() => {
    Element.prototype.scrollTo = vi.fn() as Element['scrollTo']
  })
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'scrollTo')
  })

  /** The browser scrolled the row's card aside. */
  function swipe(name: RegExp) {
    // The scroller has no role: what's in it is its card alone to a screen reader.
    const row = screen.getByRole('link', { name }).closest('.dl-swipe')!
    row.scrollLeft = 168
    fireEvent.scroll(row)
  }
  const shortcuts = () => screen.queryAllByRole('listitem').flatMap((row) => within(row).queryAllByRole('button', { name: /^(Pause|Resume|Delete)$/, hidden: true })).map((button) => button.textContent)

  it('has Pause, or Resume for a stopped torrent, and Delete under it, which a screen reader and Tab leave out', async () => {
    renderScreen()
    await screen.findAllByRole('listitem')
    expect(shortcuts()).toEqual([])
    swipe(/Andor/)
    expect(shortcuts()).toEqual(['Pause', 'Delete'])
    swipe(/Alien/)
    expect(shortcuts()).toEqual(['Pause', 'Delete', 'Resume', 'Delete'])
    expect(screen.queryByRole('button', { name: /^(Pause|Resume|Delete)$/ })).not.toBeInTheDocument()
    for (const button of screen.getAllByRole('button', { name: /^(Pause|Resume|Delete)$/, hidden: true })) expect(button).toHaveAttribute('tabindex', '-1')
  })

  it('pauses its torrent, busy until that settles', async () => {
    const stopped = held<void>()
    vi.mocked(api.stopTorrents).mockReturnValue(stopped.promise)
    renderScreen()
    await screen.findAllByRole('listitem')
    swipe(/Andor/)
    await userEvent.click(screen.getByRole('button', { name: 'Pause', hidden: true }))
    expect(api.stopTorrents).toHaveBeenCalledWith(['andor'])
    expect(screen.getByRole('button', { name: 'Pause', hidden: true })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete', hidden: true })).toBeEnabled()
    await act(async () => stopped.resolve())
  })

  it('deletes its torrent after the confirmation', async () => {
    vi.mocked(api.deleteTorrents).mockResolvedValue()
    renderScreen()
    await screen.findAllByRole('listitem')
    swipe(/Andor/)
    await userEvent.click(screen.getByRole('button', { name: 'Delete', hidden: true }))
    expect(api.deleteTorrents).not.toHaveBeenCalled()
    await userEvent.click(within(screen.getByRole('alertdialog', { name: 'Delete torrent?' })).getByRole('button', { name: 'Delete' }))
    expect(api.deleteTorrents).toHaveBeenCalledWith(['andor'], false)
  })

  it('has its shortcuts disabled while qBittorrent doesn’t answer', async () => {
    renderScreen()
    await screen.findAllByRole('listitem')
    swipe(/Andor/)
    expect(screen.getByRole('button', { name: 'Delete', hidden: true })).toBeEnabled()
    getMainData.mockRejectedValueOnce(qbittorrentDown())
    window.dispatchEvent(new Event('online'))
    await screen.findByRole('status', { name: saying('qBittorrent isn’t answering') })
    expect(screen.getByRole('button', { name: 'Pause', hidden: true })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete', hidden: true })).toBeDisabled()
  })

  /** What takes the phone's rows away and brings new ones, each at its place. */
  const AWAY: { name: string; leave: () => unknown; comeBack: () => unknown }[] = [
    {
      name: 'selecting',
      leave: () => userEvent.click(screen.getByRole('button', { name: 'Select' })),
      comeBack: () => userEvent.click(screen.getByRole('button', { name: 'Cancel' })),
    },
    {
      name: 'the poster grid',
      leave: () => userEvent.click(screen.getByRole('radio', { name: 'Grid' })),
      comeBack: () => userEvent.click(screen.getByRole('radio', { name: 'List' })),
    },
    {
      name: 'a filter',
      leave: () => userEvent.click(screen.getByRole('button', { name: 'Error 0' })),
      comeBack: () => userEvent.click(screen.getByRole('button', { name: /^All/ })),
    },
    { name: 'the desktop layout', leave: () => act(() => setDesktop(true)), comeBack: () => act(() => setDesktop(false)) },
  ]
  let setDesktop: (desktop: boolean) => void

  it.each(AWAY)('has none in $name, nor after it', async ({ leave, comeBack }) => {
    setDesktop = stubDesktop(false)
    updateSettings({ downloadsDesktopView: 'list' })
    renderScreen()
    await screen.findAllByRole('listitem')
    swipe(/Andor/)
    await leave()
    expect(document.querySelector('.dl-swipe')).not.toBeInTheDocument()
    await comeBack()
    expect(document.querySelector('.dl-swipe')).toBeInTheDocument()
    expect(shortcuts()).toEqual([])
  })

  it.each(AWAY)('has the browser skip a row out of view once it has laid it out, anew after $name', async ({ leave, comeBack }) => {
    const laidOut = new Map<Element, () => void>()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        element?: Element
        callback: () => void
        constructor(callback: () => void) {
          this.callback = callback
        }
        observe(element: Element) {
          this.element = element
          laidOut.set(element, this.callback)
        }
        disconnect() {
          laidOut.delete(this.element!)
        }
      },
    )
    // The next frame comes when the test says, so the row is surely gone before it.
    const frames = new Map<number, () => void>()
    let id = 0
    vi.stubGlobal('requestAnimationFrame', (frame: () => void) => {
      frames.set(++id, frame)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (canceled: number) => frames.delete(canceled))
    const nextFrame = () => {
      const due = [...frames.values()]
      frames.clear()
      act(() => due.forEach((frame) => frame()))
    }
    setDesktop = stubDesktop(false)
    renderScreen()
    await screen.findAllByRole('listitem')
    const rows = () => screen.getAllByRole('listitem')
    const measured = () => rows().map((row) => row.hasAttribute('data-measured'))
    const watched = () => [...laidOut.keys()].filter((element) => element.matches('.dl-item'))
    const measuresTheFirst = () => {
      expect(measured()).toEqual([false, false, false])
      const [first] = rows()
      act(() => laidOut.get(first)!())
      expect(watched()).not.toContain(first)
      // Not while the browser goes through the sizes that changed: it takes that for a loop.
      expect(measured()).toEqual([false, false, false])
      nextFrame()
      expect(measured()).toEqual([true, false, false])
    }
    measuresTheFirst()
    // One taken away before its mark comes gets none.
    act(() => laidOut.get(rows()[1])!())
    await leave()
    expect([...laidOut.keys()].filter((element) => element.matches('li'))).toEqual([])
    await comeBack()
    nextFrame()
    measuresTheFirst()
  })
})

describe('DownloadsScreen selection', () => {
  const bulkBar = () => screen.getByRole('toolbar')

  it('selects downloads by tapping their rows and pauses them together', async () => {
    vi.mocked(api.stopTorrents).mockResolvedValue()
    const onSelectingChange = vi.fn()
    renderScreen(undefined, onSelectingChange)
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    expect(onSelectingChange).toHaveBeenLastCalledWith(true)
    expect(screen.getByRole('heading', { name: '0 selected' })).toBeInTheDocument()
    // Rows toggle instead of opening the torrent, and have no menu.
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^More actions/ })).not.toBeInTheDocument()
    expect(within(bulkBar()).getByRole('button', { name: 'Pause' })).toBeDisabled()

    await userEvent.click(screen.getByRole('checkbox', { name: 'Dune.Part.Two.2024.2160p.WEB-DL' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    expect(screen.getByRole('heading', { name: '2 selected' })).toBeInTheDocument()
    expect(screen.getByRole('toolbar', { name: '2 selected' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Dune.Part.Two.2024.2160p.WEB-DL', checked: true }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Alien.Romulus.2024.1080p' }))

    await userEvent.click(within(bulkBar()).getByRole('button', { name: 'Pause' }))
    expect(api.stopTorrents).toHaveBeenCalledWith(['andor', 'alien'])
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    expect(onSelectingChange).toHaveBeenLastCalledWith(false)
  })

  // #324: on a phone the totals stayed in the header above the pinned bar, so the selection's row
  // moved under them; the totals now give way to it, as they do on desktop.
  it('hides the totals while selecting and brings them back on Cancel', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    expect(screen.getByRole('heading', { name: '0 selected' })).toBeInTheDocument()
    expect(screen.queryByText('Download speed')).not.toBeInTheDocument()
    expect(screen.queryByText('1.21 TB free')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Download speed').parentElement).toHaveTextContent('4.3 MB/s')
  })

  it('tells about telemetry on a phone, and not while selecting, offline too', async () => {
    takeTelemetry({ errors: { on: true, source: null }, usage: { on: true, source: null }, installId: null, noticed: true, dismissed: false }, telemetryEpoch())
    renderScreen()
    expect(await screen.findByRole('button', { name: 'Got it' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    expect(screen.queryByRole('button', { name: 'Got it' })).not.toBeInTheDocument()
    // Nor with the offline banner, which stays while selecting.
    getMainData.mockRejectedValueOnce(qbittorrentDown())
    window.dispatchEvent(new Event('online'))
    expect(await screen.findByRole('status', { name: saying('qBittorrent isn’t answering') })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Got it' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Got it' })).toBeInTheDocument()
  })

  it('still shows the offline banner while selecting', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    getMainData.mockRejectedValueOnce(qbittorrentDown())
    window.dispatchEvent(new Event('online'))
    expect(await screen.findByRole('status', { name: saying('qBittorrent isn’t answering') })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '0 selected' })).toBeInTheDocument()
  })

  it('resumes the selected downloads', async () => {
    vi.mocked(api.startTorrents).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Alien.Romulus.2024.1080p' }))
    await userEvent.click(within(bulkBar()).getByRole('button', { name: 'Resume' }))
    expect(api.startTorrents).toHaveBeenCalledWith(['alien'])
  })

  it('keeps the selection and says so when qBittorrent doesn’t answer', async () => {
    vi.mocked(api.stopTorrents).mockRejectedValue(qbittorrentDown())
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    await userEvent.click(within(bulkBar()).getByRole('button', { name: 'Pause' }))
    expect(await screen.findByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Andor.S02.1080p', checked: true })).toBeInTheDocument()

    // Tried again: the failure goes at once, not after its time.
    vi.mocked(api.stopTorrents).mockReturnValue(new Promise(() => {}))
    await userEvent.click(within(bulkBar()).getByRole('button', { name: 'Pause' }))
    expect(screen.queryByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).not.toBeInTheDocument()
  })

  it('selects all the downloads on screen, and only those', async () => {
    vi.mocked(api.stopTorrents).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByRole('heading', { name: '3 selected' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Deselect all' }))
    expect(screen.getByRole('heading', { name: '0 selected' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Select all' }))
    // A filter leaves the hidden torrents out of the actions.
    await userEvent.click(within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', { name: 'Seeding 1' }))
    expect(screen.getByRole('heading', { name: '1 selected' })).toBeInTheDocument()
    await userEvent.click(within(bulkBar()).getByRole('button', { name: 'Pause' }))
    expect(api.stopTorrents).toHaveBeenCalledWith(['andor'])
  })

  it('deletes the selected downloads after confirmation', async () => {
    vi.mocked(api.deleteTorrents).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Dune.Part.Two.2024.2160p.WEB-DL' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Alien.Romulus.2024.1080p' }))
    await userEvent.click(within(bulkBar()).getByRole('button', { name: 'Delete' }))

    const confirm = screen.getByRole('alertdialog', { name: 'Delete torrents?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    expect(api.deleteTorrents).toHaveBeenCalledWith(['dune', 'alien'], false)
    expect(await findToastOnPage('2 torrents deleted')).toBeInTheDocument()
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  })

  it('selects cards in the poster grid', async () => {
    vi.mocked(api.stopTorrents).mockResolvedValue()
    updateSettings({ downloadsView: 'grid' })
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^More actions/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    await userEvent.click(within(bulkBar()).getByRole('button', { name: 'Pause' }))
    expect(api.stopTorrents).toHaveBeenCalledWith(['andor'])
  })

  it('leaves selection on Cancel', async () => {
    const onSelectingChange = vi.fn()
    renderScreen(undefined, onSelectingChange)
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(onSelectingChange).toHaveBeenLastCalledWith(false)

    // A new selection starts empty.
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    expect(screen.getByRole('heading', { name: '0 selected' })).toBeInTheDocument()
  })

  it('can’t select while qBittorrent is unreachable', async () => {
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    getMainData.mockRejectedValueOnce(qbittorrentDown())
    window.dispatchEvent(new Event('online'))
    expect(await screen.findByRole('status', { name: saying('qBittorrent isn’t answering') })).toBeInTheDocument()
    for (const name of ['Pause', 'Resume', 'Delete']) {
      expect(within(bulkBar()).getByRole('button', { name })).toBeDisabled()
    }
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Select' })).toBeDisabled()
  })
})

namesTheFailedLink('Downloads, when the poll fails before its first answer', {
  service: 'qbittorrent',
  show: async (error) => {
    getMainData.mockRejectedValue(error)
    renderScreen()
    await screen.findByRole('heading', { level: 2 })
    return screen.getByRole('main')
  },
  says: { kinopeer: 'Kinopeer isn’t answering', service: 'qBittorrent isn’t answering' },
})

namesTheFailedLink('Downloads’ offline banner, when the poll stops answering', {
  service: 'qbittorrent',
  show: async (error) => {
    renderScreen()
    await screen.findAllByRole('listitem')
    getMainData.mockRejectedValue(error)
    window.dispatchEvent(new Event('online'))
    return screen.findByRole('status', { name: saying(/actions paused/) })
  },
  says: { kinopeer: 'Kinopeer isn’t answering', service: 'qBittorrent isn’t answering' },
})

describe('DownloadsScreen left for a torrent', () => {
  /** The browser's own buttons. */
  function History() {
    const navigate = useNavigate()
    return (
      <>
        <button onClick={() => void navigate(-1)}>Back</button>
        <button onClick={() => void navigate(1)}>Forward</button>
      </>
    )
  }

  /** Downloads as a phone has it, which another screen takes the place of, opened from `entries`' last. */
  async function renderPhone(entries = ['/']) {
    renderWithRouter(
      <>
        <Routes>
          <Route index element={<DownloadsScreen onSessionLost={vi.fn()} />} />
          <Route
            path="torrent/:hash"
            element={
              <Link to="/" state={TAB_RETURN}>
                Downloads tab
              </Link>
            }
          />
        </Routes>
        <History />
      </>,
      entries,
    )
    await screen.findAllByRole('listitem')
  }

  const status = (name: RegExp) => within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', { name })
  const names = () => screen.getAllByRole('listitem').map((item) => within(item).getByRole('heading').textContent)
  const openTorrent = () => userEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('link'))

  it('brings back the status on Back, over the list it left, and counts no pick', async () => {
    await renderPhone()
    await userEvent.click(status(/^Seeding/))
    await openTorrent()
    vi.mocked(usage.captureUsage).mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))

    await screen.findAllByRole('listitem')
    expect(names()).toEqual(['Andor.S02.1080p'])
    expect(status(/^Seeding/)).toHaveAttribute('aria-pressed', 'true')
    expect(usage.captureUsage).not.toHaveBeenCalled()
  })

  it('starts with the whole list on Back when the filter was cleared', async () => {
    await renderPhone()
    await userEvent.click(status(/^Seeding/))
    await userEvent.click(status(/^All/))
    await openTorrent()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)
  })

  /** Lays out what jsdom doesn't: chips side by side, 100px wide with a count and 60px before the first
   * poll answers, in a row 390px wide that starts 10px in. */
  function layOutStatuses() {
    const width = (element: Element | null) => (/\d/.test(element?.textContent ?? '') ? 100 : 60)
    const isRow = (element: Element) => element.getAttribute('role') === 'group'
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return isRow(this) ? 10 : 10 + width(this) * [...(this.parentElement?.children ?? [])].indexOf(this)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return width(this)
    })
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(390)
  }
  const statuses = () => screen.getByRole('group', { name: 'Filter by status' })

  it('scrolls the row of statuses to the one that came back, once their counts are in', async () => {
    layOutStatuses()
    await renderPhone()
    await userEvent.click(status(/^Seeding/))
    await openTorrent()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findAllByRole('listitem')
    // The third chip, its middle in the row's.
    expect(statuses().scrollLeft).toBe(200 + 50 - 195)
    // Once: it stays where a finger takes it, the start too, whatever is picked then.
    statuses().scrollLeft = 0
    await userEvent.click(status(/^Error/))
    expect(statuses().scrollLeft).toBe(0)
  })

  it('leaves the row of statuses where a finger took it before their counts came', async () => {
    layOutStatuses()
    await renderPhone()
    await userEvent.click(status(/^Seeding/))
    await openTorrent()
    let answer = () => {}
    getMainData.mockReturnValueOnce(new Promise((resolve) => (answer = () => resolve(SNAPSHOT))))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    statuses().scrollLeft = 120
    answer()
    await screen.findAllByRole('listitem')
    expect(statuses().scrollLeft).toBe(120)
  })

  it('brings back the type and the name on Back, with the name’s field open', async () => {
    await renderPhone()
    await userEvent.click(screen.getByRole('button', { name: 'Sort: Priority' }))
    const sheet = within(screen.getByRole('dialog', { name: 'Sort & filter' }))
    await userEvent.click(within(sheet.getByRole('radiogroup', { name: 'Type' })).getByRole('radio', { name: 'Series' }))
    await userEvent.click(sheet.getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', { name: 'Filter by name' }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter by name' }), 'r')
    // The letter is in every name, so the type alone narrows the list.
    expect(names()).toEqual(['Andor.S02.1080p'])
    await openTorrent()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))

    await screen.findAllByRole('listitem')
    expect(names()).toEqual(['Andor.S02.1080p'])
    const field = screen.getByRole('searchbox', { name: 'Filter by name' })
    expect(field).toHaveValue('r')
    // Nobody opened it now, so it doesn't bring up the keyboard over the list.
    expect(field).not.toHaveFocus()
    // Cleared by hand, it stays for the next name.
    await userEvent.clear(field)
    expect(field).toBeInTheDocument()
  })

  it('closes a name’s field that came back, and its filter with it', async () => {
    await renderPhone()
    const search = () => screen.getByRole('button', { name: 'Filter by name' })
    await userEvent.click(search())
    const field = screen.getByRole('searchbox', { name: 'Filter by name' })
    expect(field).toHaveFocus()
    await userEvent.type(field, 'andor')
    await openTorrent()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findAllByRole('listitem')).toHaveLength(1)
    await userEvent.click(search())
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })

  it('starts with no filter from the tab, and Back still brings each visit’s own', async () => {
    await renderPhone()
    await userEvent.click(status(/^Seeding/))
    await openTorrent()
    await userEvent.click(screen.getByRole('link', { name: 'Downloads tab' }))
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)
    expect(status(/^All/)).toHaveAttribute('aria-pressed', 'true')

    await openTorrent()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)

    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findAllByRole('listitem')
    expect(names()).toEqual(['Andor.S02.1080p'])
  })

  it('brings back the filter on Forward, without the selection', async () => {
    await renderPhone(['/torrent/dune', '/'])
    await userEvent.click(status(/^Seeding/))
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Forward' }))

    await screen.findAllByRole('listitem')
    expect(names()).toEqual(['Andor.S02.1080p'])
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })
})

describe('DownloadsScreen in usage statistics', () => {
  const captured = (event: string) => vi.mocked(usage.captureUsage).mock.calls.filter(([name]) => name === event).map(([, properties]) => properties)

  it('counts each sort picked or reversed, and each status and type picked, not one picked again', async () => {
    renderScreen()
    await screen.findAllByRole('listitem')
    await userEvent.click(screen.getByRole('button', { name: 'Sort: Priority' }))
    const sheet = within(screen.getByRole('dialog', { name: 'Sort & filter' }))
    await userEvent.click(sheet.getByRole('radio', { name: 'Name' }))
    await userEvent.click(within(sheet.getByRole('radiogroup', { name: 'Type' })).getByRole('radio', { name: 'Series' }))
    await userEvent.click(sheet.getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', { name: 'Ascending' }))
    const filters = within(screen.getByRole('group', { name: 'Filter by status' }))
    await userEvent.click(filters.getByRole('button', { name: /^Seeding/ }))
    await userEvent.click(filters.getByRole('button', { name: /^Seeding/ }))

    expect(captured('downloads_sorted')).toStrictEqual([
      { sort: 'name', descending: false },
      { sort: 'name', descending: true },
    ])
    expect(captured('downloads_filtered')).toStrictEqual([{ type: 'tv' }, { status: 'seeding' }])
  })

  it('counts Reset filters as the status and the type it puts back, each one changed', async () => {
    renderScreen()
    await screen.findAllByRole('listitem')
    await userEvent.click(within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', { name: 'Error 0' }))
    await userEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
    expect(captured('downloads_filtered')).toStrictEqual([{ status: 'error' }, { status: 'all' }])
  })

  it("counts each action pressed for a selection, with how many are selected as a range, never which", async () => {
    vi.mocked(api.stopTorrents).mockResolvedValue()
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Alien.Romulus.2024.1080p' }))
    await userEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'Pause' }))
    // A pause ends the selection.
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    await userEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'Delete' }))
    expect(captured('selection_action')).toStrictEqual([
      { action: 'pause', selected: '2-5' },
      { action: 'delete', selected: '1' },
    ])
  })
})
