import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as matchesApi from '../api/matches'
import * as api from '../api/qbittorrent'
import type { MainData, Torrent } from '../api/qbittorrent'
import { takeTelemetry, telemetryEpoch } from '../api/settings/telemetryState'
import * as tmdb from '../api/tmdb'
import { stubDesktop } from '../lib/stubDesktop'
import { getSettings, resetSettings, updateSettings } from '../settings/settings'
import { mainData, searchPage, torrent as fixtureTorrent } from '../test/fixtures'
import { PassedState, passedState, qbittorrentDown, renderWithRouter, saying } from '../test/render'
import { POLL_INTERVAL_MS } from '../torrents/pollIntervals'
import { resetServerMatches } from '../torrents/serverMatches'
import { type TitleMatch } from '../torrents/titleLookup'
import { clearTitleMatchCache } from '../torrents/useTitleMatches'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import * as usage from '../telemetry/usage'
import { DownloadsScreen } from './DownloadsScreen'

vi.mock('../api/qbittorrent', async (importOriginal) => {
  const actual = await importOriginal<typeof api>()
  return { ...actual, getMainData: vi.fn(), stopTorrents: vi.fn(), startTorrents: vi.fn(), deleteTorrents: vi.fn() }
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

vi.mock('../telemetry/usage', async (importOriginal) => ({ ...(await importOriginal<typeof usage>()), captureUsage: vi.fn() }))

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
  stubDesktop()
})

/** The desktop list's body rows (the first row is the column headers). */
async function tableRows() {
  const table = await screen.findByRole('table', { name: 'Downloads' })
  const [, body] = within(table).getAllByRole('rowgroup')
  return within(body).getAllByRole('row')
}

describe('DownloadsScreen on desktop', () => {
  // The table's posters are smaller than the grid's, and the title's page starts from the one shown (#900).
  it.each([
    { view: 'grid', poster: 'w342' },
    { view: 'list', poster: 'w92' },
  ] as const)('hands the title’s page the poster of the $view it was opened from', async ({ view, poster }) => {
    updateSettings({ downloadsDesktopView: view })
    const dune: TitleMatch = { type: 'movie', id: 693134, title: 'Dune: Part Two', year: 2024, posterPath: '/dune.jpg' }
    searchTitles.mockImplementation(async (query) => searchPage(query === 'Dune Part Two' ? [dune as tmdb.Title] : []))
    renderWithRouter(
      <>
        <DownloadsScreen onSessionLost={vi.fn()} />
        <PassedState />
      </>,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Movie page' }))
    expect(passedState()).toMatchObject({ start: { title: 'Dune: Part Two' }, startPoster: poster })
  })

  it('shows a poster grid by default, and a table when the list is picked, remembered apart from the phone', async () => {
    renderScreen()
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'List' }))
    expect(getSettings()).toMatchObject({ downloadsDesktopView: 'list', downloadsView: 'list' })
    const headers = within(screen.getByRole('table', { name: 'Downloads' })).getAllByRole('columnheader')
    expect(headers.map((header) => header.textContent)).toEqual([
      '# Priority',
      'Poster',
      'Name',
      'Progress',
      'Status',
      'Speed',
      'ETA',
      'Size',
      'Actions',
    ])
  })

  it('tells about telemetry on desktop, and not while selecting, offline too', async () => {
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

  it('leaves the speed limits switch and the poll’s ring to the sidebar', async () => {
    renderScreen()
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Alternative speed limits' })).not.toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /^Updated at / })).not.toBeInTheDocument()
  })

  it('shows each download as a row in queue order, linking to its details', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    renderScreen()
    const rows = await tableRows()
    expect(rows.map((row) => within(row).getByRole('link').textContent)).toEqual([
      'Dune.Part.Two.2024.2160p.WEB-DL',
      'Andor.S02.1080p',
      'Alien.Romulus.2024.1080p',
    ])
    expect(within(rows[0]).getByRole('link')).toHaveAttribute('href', '/torrent/dune')
  })

  it('keeps the "#" column for the queue order reversed with nothing queued, so a click turns it back', async () => {
    updateSettings({ downloadsDesktopView: 'list', downloadsSort: 'priority', downloadsSortDescending: true })
    getMainData.mockResolvedValue({
      ...SNAPSHOT,
      torrents: { andor: SNAPSHOT.torrents!.andor, alien: SNAPSHOT.torrents!.alien },
    })
    renderScreen()
    const [row] = await tableRows()
    expect(screen.getByRole('columnheader', { name: '# Priority' })).toHaveAttribute('aria-sort', 'descending')
    expect(within(row).getAllByRole('cell')).toHaveLength(9)
    await userEvent.click(screen.getByRole('button', { name: '# Priority' }))
    expect(getSettings()).toMatchObject({ downloadsSort: 'priority', downloadsSortDescending: false })
    expect(screen.queryByRole('columnheader', { name: '# Priority' })).not.toBeInTheDocument()
  })

  it('drops the "#" column when no torrent shown has a queue position', async () => {
    updateSettings({ downloadsDesktopView: 'list', downloadsSort: 'name' })
    const { unmount } = renderScreen()
    let [row] = await tableRows()
    let headers = within(screen.getByRole('table', { name: 'Downloads' })).getAllByRole('columnheader')
    expect(headers.map((header) => header.textContent)).not.toContain('# Priority')
    expect(within(row).getAllByRole('cell')).toHaveLength(headers.length)
    unmount()

    // The queue order, but nothing is queued: qBittorrent reports 0 or -1 outside the queue.
    updateSettings({ downloadsSort: 'priority' })
    getMainData.mockResolvedValue({
      ...SNAPSHOT,
      torrents: { andor: { ...SNAPSHOT.torrents!.andor, priority: 0 }, alien: SNAPSHOT.torrents!.alien },
    })
    renderScreen()
    ;[row] = await tableRows()
    headers = within(screen.getByRole('table', { name: 'Downloads' })).getAllByRole('columnheader')
    expect(headers[0]).toHaveTextContent('Poster')
    expect(within(row).getAllByRole('cell')).toHaveLength(headers.length)

    // Selecting brings the column back for the checkboxes.
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    ;[row] = await tableRows()
    headers = within(screen.getByRole('table', { name: 'Downloads' })).getAllByRole('columnheader')
    expect(headers[0]).toHaveTextContent('Select')
    expect(within(within(row).getAllByRole('cell')[0]).getByRole('checkbox')).toBeInTheDocument()
  })

  it('pauses and resumes from a row', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    vi.mocked(api.stopTorrents).mockResolvedValue()
    vi.mocked(api.startTorrents).mockRejectedValue(new Error('500'))
    renderScreen()
    await tableRows()
    await userEvent.click(screen.getByRole('button', { name: 'Pause: Dune.Part.Two.2024.2160p.WEB-DL' }))
    expect(api.stopTorrents).toHaveBeenCalledWith(['dune'])

    await userEvent.click(screen.getByRole('button', { name: 'Resume: Alien.Romulus.2024.1080p' }))
    expect(api.startTorrents).toHaveBeenCalledWith(['alien'])
    expect(await screen.findByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()

    // Tried again: the failure goes at once, not after its time.
    vi.mocked(api.startTorrents).mockReturnValue(new Promise(() => {}))
    await userEvent.click(screen.getByRole('button', { name: 'Resume: Alien.Romulus.2024.1080p' }))
    expect(screen.queryByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).not.toBeInTheDocument()
  })

  it('pauses from the poster grid too', async () => {
    vi.mocked(api.stopTorrents).mockResolvedValue()
    renderScreen()
    await screen.findAllByRole('listitem')
    await userEvent.click(screen.getByRole('button', { name: 'Pause: Andor.S02.1080p' }))
    expect(api.stopTorrents).toHaveBeenCalledWith(['andor'])
  })

  it('opens a row’s actions as a menu next to its More button, not as a sheet', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    renderScreen()
    await tableRows()
    const more = screen.getByRole('button', { name: 'More actions: Alien.Romulus.2024.1080p' })
    expect(more).toHaveAttribute('aria-haspopup', 'menu')
    await userEvent.click(more)
    expect(screen.getByRole('menu', { name: 'More actions: Alien.Romulus.2024.1080p' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes the menu as an item opens a sheet, and the sheet’s cancel closes only the sheet (#759)', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    renderScreen()
    await tableRows()
    await userEvent.click(screen.getByRole('button', { name: 'More actions: Alien.Romulus.2024.1080p' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Speed limits' }))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    const sheet = screen.getByRole('dialog', { name: 'Speed limits' })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('highlights Match title in a row’s menu for a torrent with none', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    renderScreen()
    await tableRows()
    // Every torrent's lookup has answered (TMDB found nothing) before the menu opens.
    await waitFor(() => expect(searchTitles).toHaveBeenCalledTimes(3))
    await userEvent.click(screen.getByRole('button', { name: 'More actions: Alien.Romulus.2024.1080p' }))
    // `is-highlight` is what puts the item in the accent; no role or attribute says it.
    expect(screen.getByRole('menuitem', { name: 'Match title' })).toHaveClass('is-highlight')
  })

  it('closes the menu from its own More button', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    renderScreen()
    await tableRows()
    const more = screen.getByRole('button', { name: 'More actions: Alien.Romulus.2024.1080p' })
    await userEvent.click(more)
    expect(screen.getByRole('menu', { name: 'More actions: Alien.Romulus.2024.1080p' })).toBeInTheDocument()
    await userEvent.click(more)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('moves the menu to another row’s More button', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    renderScreen()
    await tableRows()
    await userEvent.click(screen.getByRole('button', { name: 'More actions: Alien.Romulus.2024.1080p' }))
    await userEvent.click(screen.getByRole('button', { name: 'More actions: Andor.S02.1080p' }))
    expect(screen.getByRole('menu', { name: 'More actions: Andor.S02.1080p' })).toBeInTheDocument()
    expect(screen.getAllByRole('menu')).toHaveLength(1)
  })

  describe('a right click on a download (#908)', () => {
    const menuOf = (name: string) => screen.getByRole('menu', { name: `More actions: ${name}` })
    /** The popover the menu is in, which takes the place. */
    const popoverOf = (name: string) => menuOf(name).parentElement
    const rightClick = (element: Element, at: { clientX: number; clientY: number }) => {
      fireEvent.pointerDown(element, { button: 2 })
      fireEvent.contextMenu(element, { button: 2, ...at })
    }

    it.each(['list', 'grid'] as const)('opens its More menu at the pointer in the %s, again at the next one, and on another download', async (view) => {
      updateSettings({ downloadsDesktopView: view })
      renderScreen()
      const alien = await screen.findByRole('link', { name: /Alien/ })
      rightClick(alien, { clientX: 300, clientY: 200 })
      expect(popoverOf('Alien.Romulus.2024.1080p')).toHaveStyle({ left: '300px', top: '200px' })
      rightClick(alien, { clientX: 320, clientY: 210 })
      expect(popoverOf('Alien.Romulus.2024.1080p')).toHaveStyle({ left: '320px', top: '210px' })
      rightClick(screen.getByRole('link', { name: /Andor/ }), { clientX: 330, clientY: 260 })
      expect(popoverOf('Andor.S02.1080p')).toHaveStyle({ left: '330px', top: '260px' })
      expect(screen.getAllByRole('menu')).toHaveLength(1)
    })

    it.each(['list', 'grid'] as const)('keeps the menu and the torrent as they are on the click Safari ends a Mac’s Ctrl+click with, in the %s', async (view) => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15')
      updateSettings({ downloadsDesktopView: view })
      renderScreen()
      const more = await screen.findByRole('button', { name: 'More actions: Alien.Romulus.2024.1080p' })
      fireEvent.contextMenu(more, { button: 0, ctrlKey: true, clientX: 300, clientY: 200 })
      fireEvent.click(more, { ctrlKey: true })
      expect(popoverOf('Alien.Romulus.2024.1080p')).toHaveStyle({ left: '300px', top: '200px' })
    })

    it('opens the menu under More again once it was at the pointer', async () => {
      updateSettings({ downloadsDesktopView: 'list' })
      renderScreen()
      rightClick(await screen.findByRole('link', { name: /Alien/ }), { clientX: 300, clientY: 200 })
      await userEvent.click(screen.getByRole('button', { name: 'More actions: Alien.Romulus.2024.1080p' }))
      expect(popoverOf('Alien.Romulus.2024.1080p')).not.toHaveStyle({ left: '300px' })
    })

    it('moves the menu open under More to a right click on More, and More opens it under itself again', async () => {
      updateSettings({ downloadsDesktopView: 'list' })
      renderScreen()
      const more = await screen.findByRole('button', { name: 'More actions: Alien.Romulus.2024.1080p' })
      await userEvent.click(more)
      rightClick(more, { clientX: 300, clientY: 200 })
      expect(popoverOf('Alien.Romulus.2024.1080p')).toHaveStyle({ left: '300px', top: '200px' })
      await userEvent.click(more)
      expect(popoverOf('Alien.Romulus.2024.1080p')).not.toHaveStyle({ left: '300px' })
    })

    it('keeps the menu in its place, for its torrent, as the list changes, until the torrent goes', async () => {
      updateSettings({ downloadsDesktopView: 'list', downloadsSort: 'name', downloadsSortDescending: false })
      const others = [torrent('dune', { name: 'Dune.Part.Two.2024' }), torrent('andor', { name: 'Andor.S02.1080p' })]
      const alien = torrent('alien', { name: 'Alien.Romulus.2024.1080p' })
      getMainData.mockResolvedValue(mainData([...others, alien]))
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] })
      onTestFinished(() => {
        // The poll stops on a timer once its screen is gone, else it would go on into the next test.
        vi.runOnlyPendingTimers()
        vi.useRealTimers()
      })
      const nextPoll = () => act(async () => void (await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)))
      renderScreen()
      rightClick(await screen.findByRole('link', { name: /Alien/ }), { clientX: 300, clientY: 200 })

      // One that comes before it moves its row down.
      getMainData.mockResolvedValue(mainData([...others, alien, torrent('aaa', { name: 'Aaa.2024' })]))
      await nextPoll()
      expect(screen.getAllByRole('link')[0]).toHaveTextContent('Aaa.2024')
      expect(popoverOf('Alien.Romulus.2024.1080p')).toHaveStyle({ left: '300px', top: '200px' })

      getMainData.mockResolvedValue(mainData(others))
      await nextPoll()
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })
  })

  it('counts no sort in usage statistics for the order already shown, picked again from the menu (code review)', async () => {
    updateSettings({ downloadsDesktopView: 'list', downloadsSort: 'name', downloadsSortDescending: false })
    renderScreen()
    await tableRows()
    await userEvent.click(screen.getByRole('button', { name: 'Sort: Name' }))
    await userEvent.click(within(screen.getByRole('menu', { name: 'Sort' })).getByRole('menuitemradio', { name: 'Name' }))
    expect(vi.mocked(usage.captureUsage).mock.calls.filter(([event]) => event === 'downloads_sorted')).toEqual([])
  })

  it('sorts from a menu and filters by type beside it', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    renderScreen()
    await tableRows()
    const sort = screen.getByRole('button', { name: 'Sort: Priority' })
    expect(sort).toHaveAttribute('aria-haspopup', 'menu')
    expect(sort).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(sort)
    expect(sort).toHaveAttribute('aria-expanded', 'true')
    const menu = screen.getByRole('menu', { name: 'Sort' })
    expect(within(menu).getByRole('menuitemradio', { name: 'Priority' })).toHaveAttribute('aria-checked', 'true')
    expect(within(menu).getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual([
      'PriorityQueue order',
      'Date added',
      'Name',
      'Progress',
      'Status',
      'Size',
      'Speed',
      'ETA',
    ])
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'Name' }))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(getSettings().downloadsSort).toBe('name')
    expect((await tableRows()).map((row) => within(row).getByRole('link').textContent)).toEqual([
      'Alien.Romulus.2024.1080p',
      'Andor.S02.1080p',
      'Dune.Part.Two.2024.2160p.WEB-DL',
    ])

    expect(screen.getByRole('radio', { name: 'All' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'Series' }))
    expect((await tableRows()).map((row) => within(row).getByRole('link').textContent)).toEqual(['Andor.S02.1080p'])
    // The type has its own control here, so the sort button doesn't repeat it, as the phone's does.
    expect(screen.getByRole('button', { name: 'Sort: Name' })).toHaveProperty('textContent', 'Name')
  })

  it('sorts by a column’s header, reverses on the next click, and shows the direction on the direction button', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    renderScreen()
    await tableRows()
    const titles = async () => (await tableRows()).map((row) => within(row).getByRole('link').textContent)
    const header = (name: string) => screen.getByRole('columnheader', { name })

    await userEvent.click(screen.getByRole('button', { name: 'Name' }))
    expect(await titles()).toEqual(['Alien.Romulus.2024.1080p', 'Andor.S02.1080p', 'Dune.Part.Two.2024.2160p.WEB-DL'])
    expect(header('Name')).toHaveAttribute('aria-sort', 'ascending')
    expect(screen.getByRole('button', { name: 'Sort: Name' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ascending' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Name' }))
    expect(await titles()).toEqual(['Dune.Part.Two.2024.2160p.WEB-DL', 'Andor.S02.1080p', 'Alien.Romulus.2024.1080p'])
    expect(header('Name')).toHaveAttribute('aria-sort', 'descending')
    expect(getSettings()).toMatchObject({ downloadsSort: 'name', downloadsSortDescending: true })

    // The menu picks a sort in its usual direction, the one it's in included.
    expect(screen.getByRole('button', { name: 'Descending' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sort: Name' }))
    await userEvent.click(within(screen.getByRole('menu', { name: 'Sort' })).getByRole('menuitemradio', { name: 'Name' }))
    expect(header('Name')).toHaveAttribute('aria-sort', 'ascending')
    expect(getSettings()).toMatchObject({ downloadsSort: 'name', downloadsSortDescending: false })
  })

  it('reverses the order from the direction button, in the grid too, which has no column names', async () => {
    updateSettings({ downloadsDesktopView: 'grid', downloadsSort: 'name', downloadsSortDescending: false })
    renderScreen()
    const titles = async () => (await screen.findAllByRole('listitem')).map((item) => within(item).getByRole('link').textContent)
    const usual = await titles()

    await userEvent.click(screen.getByRole('button', { name: 'Ascending' }))
    expect(getSettings()).toMatchObject({ downloadsSort: 'name', downloadsSortDescending: true })
    expect(await titles()).toEqual([...usual].reverse())

    await userEvent.click(screen.getByRole('button', { name: 'Descending' }))
    expect(getSettings()).toMatchObject({ downloadsSort: 'name', downloadsSortDescending: false })
    expect(await titles()).toEqual(usual)

    // The table's headers show what the button did.
    await userEvent.click(screen.getByRole('button', { name: 'Ascending' }))
    await userEvent.click(screen.getByRole('radio', { name: 'List' }))
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'descending')
  })

  it('filters by status from a menu in place of the chips, counting within the type', async () => {
    renderScreen()
    await screen.findAllByRole('listitem')
    expect(screen.queryByRole('group', { name: 'Filter by status' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { pressed: false })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'All statuses, 3' }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Paused, 1' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Status: Paused, 1' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Series' }))
    expect(screen.getByRole('button', { name: 'Status: Paused, 0' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
    expect(screen.getByRole('button', { name: 'All statuses, 3' })).toBeInTheDocument()
  })

  it('keeps the name filter in the header, not behind a button', async () => {
    renderScreen()
    await screen.findAllByRole('listitem')
    expect(screen.queryByRole('button', { name: 'Filter by name' })).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter by name' }), 'andor')
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  it('keeps the name filter while selecting, so Select all takes only what it shows', async () => {
    renderScreen()
    await screen.findAllByRole('listitem')
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter by name' }), 'andor')
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByRole('toolbar', { name: '1 selected' })).toBeInTheDocument()
  })

  it('selects rows of the table with checkboxes', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    renderScreen()
    await tableRows()
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    expect(screen.getByRole('toolbar', { name: '1 selected' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Andor.S02.1080p' })).not.toBeInTheDocument()
  })

  it('pauses the selected torrents in one request, without one whose pause is already on its way', async () => {
    updateSettings({ downloadsDesktopView: 'list' })
    vi.mocked(api.stopTorrents).mockReturnValue(new Promise(() => {}))
    renderWithRouter(
      <TorrentRequestsProvider>
        <DownloadsScreen onSessionLost={vi.fn()} />
      </TorrentRequestsProvider>,
    )
    await tableRows()
    await userEvent.click(screen.getByRole('button', { name: 'Pause: Dune.Part.Two.2024.2160p.WEB-DL' }))
    expect(screen.getByRole('button', { name: 'Pause: Dune.Part.Two.2024.2160p.WEB-DL' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /^Dune/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Andor.S02.1080p' }))
    await userEvent.click(within(screen.getByRole('toolbar', { name: '2 selected' })).getByRole('button', { name: 'Pause' }))
    expect(api.stopTorrents).toHaveBeenLastCalledWith(['andor'])
    expect(api.stopTorrents).toHaveBeenCalledTimes(2)
  })
})
