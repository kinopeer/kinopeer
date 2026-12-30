import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, Route, Routes, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi, type MockInstance } from 'vitest'
import { KinopeerUnreachableError } from '../api/qbittorrent'
import * as tmdb from '../api/tmdb'
import i18n from '../i18n'
import { stubDesktop } from '../lib/stubDesktop'
import { TAB_RETURN, forgetTabPlaces, tabPlace } from '../lib/tabPlaces'
import { forgetKeptResults } from '../search/searchResults'
import { namesTheFailedLink } from '../test/failedLinks'
import { searchPage as page, title } from '../test/fixtures'
import * as proxySignIn from '../pwa/proxySignIn'
import { PassedState, passedState, controlledByServiceWorker, renderWithRouter, saying } from '../test/render'
import { captureUsage } from '../telemetry/usage'
import type { DownloadsMark } from '../torrents/titleDownloads'
import { SEARCH_DEBOUNCE_MS, SearchScreen } from './SearchScreen'

vi.mock('../api/tmdb', async (importOriginal) => {
  const actual = await importOriginal<typeof tmdb>()
  return { ...actual, searchTitles: vi.fn(), discoverTitles: vi.fn() }
})

// The torrents of the titles in downloads, as useTitlesInDownloads gives them (its own test covers how).
let inDownloads = new Map<string, DownloadsMark>()
vi.mock('../pwa/proxySignIn', async (importOriginal) => ({
  ...(await importOriginal<typeof proxySignIn>()),
  loadPastTheShell: vi.fn(),
}))
vi.mock('../torrents/useTitlesInDownloads', () => ({ useTitlesInDownloads: () => inDownloads }))
vi.mock('../telemetry/usage', () => ({ captureUsage: vi.fn() }))

const searchTitles = vi.mocked(tmdb.searchTitles)
const discoverTitles = vi.mocked(tmdb.discoverTitles)

const DUNE = title('movie', 1, 'Dune: Part Two', 2024)
const ANDOR = title('tv', 2, 'Andor', 2022)
const ALIEN = title('movie', 3, 'Alien: Romulus', 2024)
const SHOGUN = title('tv', 4, 'Shōgun')

const IN_DOWNLOADS = new Map<string, DownloadsMark>([
  ['movie:1', { progress: 0.62 }],
  ['tv:2', { count: 2 }],
])

function renderScreen(path = '/search') {
  return renderWithRouter(<SearchScreen />, [path])
}

beforeEach(() => {
  vi.resetAllMocks()
  inDownloads = new Map()
  // Every test's router starts at the same history entry.
  forgetKeptResults()
  discoverTitles.mockImplementation(async (type, params) =>
    page(type === 'tv' ? [ANDOR, SHOGUN] : params.sort_by === 'popularity.desc' ? [DUNE] : [ALIEN]),
  )
  searchTitles.mockResolvedValue(page([DUNE, ANDOR]))
})

describe('the shortcut’s hint in the field (#909)', () => {
  const field = () => screen.getByRole('searchbox', { name: 'Search' })

  it.each([
    ['Ctrl K', 'Control+K', 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0'],
    ['⌘K', 'Meta+K', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140.0.0.0'],
  ])('says %s on desktop until there’s text, and names the keys to a screen reader', async (hint, keys, userAgent) => {
    stubDesktop()
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    renderScreen()
    expect(screen.getByText(hint)).toHaveAttribute('aria-hidden', 'true')
    expect(field()).toHaveAttribute('aria-keyshortcuts', keys)
    await userEvent.type(field(), 'd')
    expect(screen.queryByText(hint)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument()
  })

  it('isn’t on a phone, which has no such shortcut', () => {
    renderScreen()
    expect(document.querySelector('kbd')).toBeNull()
    expect(field()).not.toHaveAttribute('aria-keyshortcuts')
  })
})

function row(name: string) {
  return within(screen.getByRole('region', { name }))
}

describe('SearchScreen', () => {
  it('shows titles likely on torrents already before a search', async () => {
    renderScreen()
    expect(screen.getByRole('status', { name: saying('Loading') })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'New on digital' })).toBeInTheDocument()

    expect(screen.getByRole('heading', { name: 'New episodes' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Best of the year' })).toBeInTheDocument()
    expect(row('New on digital').getByRole('link', { name: /Dune: Part Two/ })).toHaveAttribute('href', '/title/movie/1')
    expect(row('New episodes').getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Andor',
      'Shōgun',
    ])
    expect(row('New episodes').getByText('Series')).toBeInTheDocument()
    expect(row('Best of the year').getByText('Movie · 2024')).toBeInTheDocument()
  })

  it('says which titles are in downloads in its rows: one torrent’s progress, several torrents’ count', async () => {
    inDownloads = IN_DOWNLOADS
    renderScreen()
    await screen.findByRole('heading', { name: 'New on digital' })
    expect(row('New on digital').getByRole('link', { name: /Dune: Part Two/ })).toHaveAccessibleName(/In downloads · 62%/)
    expect(row('New episodes').getByRole('link', { name: /Andor/ })).toHaveAccessibleName(/In downloads · 2/)
    expect(row('New episodes').getByRole('link', { name: /Shōgun/ })).not.toHaveAccessibleName(/In downloads/)
    expect(row('Best of the year').getByRole('link', { name: /Alien/ })).not.toHaveAccessibleName(/In downloads/)
  })

  it('says which titles are in downloads in its results', async () => {
    inDownloads = IN_DOWNLOADS
    searchTitles.mockResolvedValue(page([DUNE, ANDOR, SHOGUN]))
    renderScreen('/search?q=dune')
    await screen.findByText('About 3 results')
    expect(screen.getByRole('link', { name: /Dune: Part Two/ })).toHaveAccessibleName(/In downloads · 62%/)
    expect(screen.getByRole('link', { name: /Andor/ })).toHaveAccessibleName(/In downloads · 2/)
    expect(screen.getByRole('link', { name: /Shōgun/ })).not.toHaveAccessibleName(/In downloads/)
  })

  it('filters by type', async () => {
    renderScreen()
    await screen.findByRole('heading', { name: 'New on digital' })
    const types = within(screen.getByRole('group', { name: 'Type' }))
    expect(types.getByRole('button', { name: 'All', pressed: true })).toBeInTheDocument()

    await userEvent.click(types.getByRole('button', { name: 'Series' }))
    expect(types.getByRole('button', { name: 'Series', pressed: true })).toBeInTheDocument()
    expect(types.getByRole('button', { name: 'All', pressed: false })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'New episodes' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'New on digital' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Best of the year' })).not.toBeInTheDocument()

    await userEvent.click(types.getByRole('button', { name: 'Movies' }))
    expect(screen.getByRole('heading', { name: 'New on digital' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Best of the year' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'New episodes' })).not.toBeInTheDocument()
  })

  it('hides an empty row', async () => {
    const answer = discoverTitles.getMockImplementation()!
    discoverTitles.mockImplementation(async (type, params, options) =>
      type === 'tv' ? page([]) : answer(type, params, options),
    )
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'New on digital' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'New episodes' })).not.toBeInTheDocument()
  })

  it('says a row failed when the one before it came back empty and neither shows', async () => {
    discoverTitles.mockImplementation(async (type) => {
      if (type === 'tv') throw new tmdb.TmdbError('TMDB responded 502', 502)
      return page([])
    })
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'Couldn’t load from TMDB' })).toBeInTheDocument()
  })

  it('says so when the type picked has nothing to show, and tries again', async () => {
    const answer = discoverTitles.getMockImplementation()!
    // The movie rows fail: only the picked type's rows decide between the note and the error.
    discoverTitles.mockImplementation(async (type) => {
      if (type === 'movie') throw new TypeError('Failed to fetch')
      return page([])
    })
    renderScreen('/search?type=tv')
    expect(await screen.findByRole('heading', { name: 'Nothing to suggest right now' })).toBeInTheDocument()

    discoverTitles.mockImplementation(answer)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'New episodes' })).toBeInTheDocument()
  })

  it('shows an error when the type picked has only failed rows', async () => {
    const answer = discoverTitles.getMockImplementation()!
    discoverTitles.mockImplementation(async (type, params, options) => {
      if (type === 'tv') throw new tmdb.TmdbError('TMDB responded 502', 502)
      return answer(type, params, options)
    })
    renderScreen('/search?type=tv')
    expect(await screen.findByRole('heading', { name: 'Couldn’t load from TMDB' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Nothing to suggest right now' })).not.toBeInTheDocument()

    discoverTitles.mockImplementation(answer)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'New episodes' })).toBeInTheDocument()
  })

  it.each([
    ['came back empty', () => Promise.resolve(page([])), 'Nothing to suggest right now'],
    ['failed', () => Promise.reject(new tmdb.TmdbError('TMDB responded 502', 502)), 'Couldn’t load from TMDB'],
  ])('shows it’s loading on Try again when the type’s row %s, asking again for no row that has titles', async (_, tv, state) => {
    const answer = discoverTitles.getMockImplementation()!
    discoverTitles.mockImplementation((type, params, options) => (type === 'tv' ? tv() : answer(type, params, options)))
    renderScreen('/search?type=tv')
    await screen.findByRole('heading', { name: state })
    const asked = discoverTitles.mock.calls.length
    discoverTitles.mockImplementation(() => new Promise(() => {}))
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByRole('status', { name: saying('Loading') })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: state })).not.toBeInTheDocument()
    expect(discoverTitles.mock.calls.slice(asked).map(([type]) => type)).toEqual(['tv'])
  })

  it('asks again on Try again for the other type’s failed rows too, so they’re there once it’s picked', async () => {
    const answer = discoverTitles.getMockImplementation()!
    discoverTitles.mockRejectedValue(new tmdb.TmdbError('TMDB responded 502', 502))
    renderScreen('/search?type=tv')
    await screen.findByRole('heading', { name: 'Couldn’t load from TMDB' })
    discoverTitles.mockImplementation(answer)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('heading', { name: 'New episodes' })
    await userEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(await screen.findByRole('heading', { name: 'New on digital' })).toBeInTheDocument()
  })

  it('waits for a row that had failed once the search is cleared, so it doesn’t come in over the others', async () => {
    const answer = discoverTitles.getMockImplementation()!
    discoverTitles.mockImplementation(async (type, params, options) => {
      if (type === 'tv') throw new tmdb.TmdbError('TMDB responded 502', 502)
      return answer(type, params, options)
    })
    renderScreen()
    await screen.findByRole('heading', { name: 'New on digital' })
    const field = screen.getByRole('searchbox')
    await userEvent.type(field, 'dune')
    await screen.findByText('About 2 results')
    discoverTitles.mockImplementation(() => new Promise(() => {}))
    await userEvent.clear(field)
    expect(await screen.findByRole('status', { name: saying('Loading') })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'New on digital' })).not.toBeInTheDocument()
  })

  it('shows the key screen when a row of the other type says the key is wrong', async () => {
    const answer = discoverTitles.getMockImplementation()!
    discoverTitles.mockImplementation(async (type, params, options) => {
      if (type === 'tv') throw new tmdb.TmdbKeyError(401)
      return answer(type, params, options)
    })
    renderScreen('/search?type=movie')
    expect(await screen.findByRole('button', { name: /Enter key/ })).toBeInTheDocument()
  })

  it('asks for no rows while it searches', async () => {
    renderScreen('/search?q=dune')
    await screen.findByText('About 2 results')
    expect(discoverTitles).not.toHaveBeenCalled()
  })

  it('says nothing of a failed row while another is still loading', async () => {
    let release = () => {}
    discoverTitles.mockImplementation((type) =>
      type === 'movie' ? Promise.reject(new tmdb.TmdbError('TMDB responded 502', 502)) : new Promise((resolve) => (release = () => resolve(page([ANDOR])))),
    )
    renderScreen()
    await act(async () => {})
    expect(screen.getByRole('status', { name: saying('Loading') })).toBeInTheDocument()

    await act(async () => release())
    expect(screen.getByRole('heading', { name: 'New episodes' })).toBeInTheDocument()
  })

  it('shows the type picked without waiting for the other’s rows', async () => {
    discoverTitles.mockImplementation((type) => (type === 'movie' ? new Promise(() => {}) : Promise.resolve(page([ANDOR]))))
    renderScreen('/search?type=tv')
    expect(await screen.findByRole('heading', { name: 'New episodes' })).toBeInTheDocument()
  })

  it('cancels the rows on their way when the screen is left', () => {
    discoverTitles.mockImplementation(() => new Promise(() => {}))
    const { unmount } = renderScreen()
    const signals = discoverTitles.mock.calls.map(([, , options]) => options!.signal!)
    expect(signals.map((signal) => signal.aborted)).toEqual([false, false, false])
    unmount()
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true, true])
  })

  it('shows the search loading over the rows it had, not that nothing was found', async () => {
    searchTitles.mockImplementation(() => new Promise(() => {}))
    renderScreen()
    await screen.findByRole('heading', { name: 'New on digital' })
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search' }), 'dune')
    await vi.waitFor(() => expect(searchTitles).toHaveBeenCalled())
    expect(screen.getByRole('status', { name: saying('Loading') })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'New on digital' })).not.toBeInTheDocument()
  })

  it('hands a result’s title over to the page it opens (#900)', async () => {
    renderWithRouter(
      <Routes>
        <Route path="/search" element={<SearchScreen />} />
        <Route path="/title/:type/:id" element={<PassedState />} />
      </Routes>,
      ['/search?q=dune'],
    )
    await userEvent.click(await screen.findByRole('link', { name: /Dune: Part Two/ }))
    expect(passedState()).toEqual({ start: DUNE, startPoster: 'w342' })
  })

  it('searches after typing stops', async () => {
    const { container } = renderScreen()
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search' }), 'dune')

    expect(await screen.findByText('About 2 results')).toBeInTheDocument()
    // One search for the whole word, not one per key typed.
    expect(searchTitles).toHaveBeenCalledTimes(1)
    expect(searchTitles).toHaveBeenCalledWith('dune', expect.anything())
    expect(screen.getByRole('link', { name: /Dune: Part Two/ })).toHaveAttribute('href', '/title/movie/1')
    // Posters are decorative (alt="") and load through the same-origin image proxy.
    expect(container.querySelector('img[src="/tmdb-img/w342/1.jpg"]')).toHaveAttribute('alt', '')
  })

  it('counts the search in usage statistics once it goes, by its type and whether a year narrows it, and not the query restored with the screen', async () => {
    renderScreen('/search?q=dune&type=movie')
    expect(await screen.findByRole('heading', { name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(captureUsage).not.toHaveBeenCalled()
    // The year alone makes it a new search.
    await userEvent.type(screen.getByLabelText('Release year'), '2024')
    await vi.waitFor(() => expect(searchTitles).toHaveBeenCalledWith('dune', expect.objectContaining({ year: 2024 })))
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('search_submitted', { type: 'movie', with_year: true })
    // Another year is another search (round 1).
    await userEvent.clear(screen.getByLabelText('Release year'))
    await userEvent.type(screen.getByLabelText('Release year'), '2023')
    await vi.waitFor(() => expect(searchTitles).toHaveBeenCalledWith('dune', expect.objectContaining({ year: 2023 })))
    expect(captureUsage).toHaveBeenCalledTimes(2)
    expect(captureUsage).toHaveBeenLastCalledWith('search_submitted', { type: 'movie', with_year: true })
    // A type picked after is a search of its own.
    await userEvent.click(within(screen.getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Series' }))
    await vi.waitFor(() => expect(captureUsage).toHaveBeenLastCalledWith('search_submitted', { type: 'tv', with_year: true }))
  })

  it('counts a search with no year as such, none before the typing pauses, and none as the query is cleared (round 1)', async () => {
    renderScreen()
    const field = screen.getByRole('searchbox', { name: 'Search' })
    await userEvent.type(field, 'dune')
    await vi.waitFor(() => expect(searchTitles).toHaveBeenCalledWith('dune', expect.anything()))
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('search_submitted', { type: 'all', with_year: false })
    // The cleared query's debounce, on a clock the test moves: only the timeouts, which the debounce uses.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    fireEvent.change(field, { target: { value: '' } })
    expect(field).toHaveValue('')
    await act(() => vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS))
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  // The field's value is the address's `q`: rendered a moment after a key (in a transition), it would put the
  // older text back meanwhile, the caret jumping to the end and a key typed then lost (#386).
  it('keeps the caret where the query is edited', async () => {
    renderScreen()
    const field = screen.getByRole('searchbox', { name: 'Search' })
    await userEvent.type(field, 'dune')

    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}xy')
    expect(field).toHaveValue('duxyne')
  })

  it('restores the query from the URL', async () => {
    renderScreen('/search?q=dune&type=movie')
    expect(screen.getByRole('searchbox')).toHaveValue('dune')
    expect(await screen.findByRole('heading', { name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(searchTitles).toHaveBeenCalledWith('dune', expect.objectContaining({ type: 'movie' }))
  })

  it('shows TMDB’s count for the whole search, as an estimate', async () => {
    // TMDB's multi search also counts the people it finds, which aren't shown.
    searchTitles.mockResolvedValue(page([DUNE, ANDOR], { totalPages: 65, totalResults: 1296 }))
    renderScreen('/search?q=dune')
    expect(await screen.findByText('About 1,296 results')).toBeInTheDocument()
  })

  it('searches TMDB for the type picked, so its count and pages are of that type', async () => {
    searchTitles.mockImplementation(async (_query, options) =>
      options?.type === 'tv' ? page([ANDOR], { totalResults: 7 }) : page([DUNE, ANDOR], { totalResults: 40 }),
    )
    renderScreen('/search?q=star')
    await screen.findByText('About 40 results')

    await userEvent.click(within(screen.getByRole('group', { name: 'Type' })).getByRole('button', { name: 'Series' }))

    expect(await screen.findByText('About 7 results')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Dune: Part Two' })).not.toBeInTheDocument()
    expect(searchTitles.mock.calls.map(([, options]) => options?.type)).toEqual([undefined, 'tv'])
  })

  it('shows a tab picked again from what it loaded, without searching again', async () => {
    searchTitles.mockImplementation(async (_query, options) =>
      options?.type === 'tv' ? page([ANDOR], { totalResults: 7 }) : page([DUNE, ANDOR], { totalResults: 40 }),
    )
    renderScreen('/search?q=star')
    await screen.findByText('About 40 results')
    const types = within(screen.getByRole('group', { name: 'Type' }))
    await userEvent.click(types.getByRole('button', { name: 'Series' }))
    await screen.findByText('About 7 results')

    await userEvent.click(types.getByRole('button', { name: 'All' }))

    expect(screen.getByText('About 40 results')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(searchTitles).toHaveBeenCalledTimes(2)
  })

  it('adds the next page under the results, until the last one', async () => {
    searchTitles.mockImplementation(async (_query, options) =>
      options?.page === 2
        ? page([ALIEN], { page: 2, totalPages: 2, totalResults: 3 })
        : page([DUNE, ANDOR], { totalPages: 2, totalResults: 4 }),
    )
    renderScreen('/search?q=star&year=2024')
    await screen.findByText('About 4 results')

    await userEvent.click(screen.getByRole('button', { name: 'Show more' }))

    expect(await screen.findByRole('heading', { name: 'Alien: Romulus' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Dune: Part Two',
      'Andor',
      'Alien: Romulus',
    ])
    expect(screen.getByText('About 3 results')).toBeInTheDocument()
    expect(searchTitles).toHaveBeenLastCalledWith('star', expect.objectContaining({ page: 2, year: 2024 }))
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
  })

  it('shows the next page loading and its failure under what’s loaded, and tries again', async () => {
    let fail = (_error: unknown) => {}
    searchTitles.mockResolvedValueOnce(page([DUNE], { totalPages: 3 }))
    searchTitles.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
    searchTitles.mockResolvedValueOnce(page([ALIEN], { page: 2, totalPages: 3 }))
    renderScreen('/search?q=dune')
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))

    const more = screen.getByRole('button', { name: 'Show more' })
    expect(more).toHaveAttribute('aria-busy', 'true')
    expect(more).toBeDisabled()

    await act(async () => fail(new tmdb.TmdbError('TMDB responded 502', 502)))
    const failure = screen.getByRole('alert', { name: saying('Couldn’t load from TMDB') })
    expect(within(failure).getByText('Check the connection and try again.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Dune: Part Two' })).toBeInTheDocument()

    await userEvent.click(within(failure).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Alien: Romulus' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(searchTitles.mock.calls.map(([, options]) => options?.page)).toEqual([1, 2, 2])
    // Page 3 is still to come.
    expect(screen.getByRole('button', { name: 'Show more' })).toBeEnabled()
  })

  it('says under the results when Kinopeer’s server didn’t answer for the next page, with Open again', async () => {
    controlledByServiceWorker()
    searchTitles.mockResolvedValueOnce(page([DUNE], { totalPages: 2 }))
    searchTitles.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderScreen('/search?q=dune')
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    const failure = await screen.findByRole('alert', { name: saying('Couldn’t load more') })
    expect(within(failure).getByText(/your browser may need to confirm its certificate again/)).toBeInTheDocument()
    await userEvent.click(within(failure).getByRole('button', { name: 'Open again' }))
    expect(proxySignIn.loadPastTheShell).toHaveBeenCalledOnce()
    expect(screen.getByRole('heading', { name: 'Dune: Part Two' })).toBeInTheDocument()
  })

  it('says to check that Kinopeer is running when something answered for its server for the next page, without Open again', async () => {
    controlledByServiceWorker()
    searchTitles.mockResolvedValueOnce(page([DUNE], { totalPages: 2 }))
    searchTitles.mockRejectedValueOnce(new KinopeerUnreachableError(502))
    renderScreen('/search?q=dune')
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    const failure = await screen.findByRole('alert', { name: saying('Couldn’t load more') })
    expect(within(failure).getByText('Check that this device is online and Kinopeer is running on your server.')).toBeInTheDocument()
    expect(within(failure).queryByRole('button', { name: 'Open again' })).not.toBeInTheDocument()
    expect(within(failure).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  // In the WebUI build each TMDB call reads the key from qBittorrent, which a next page may find gone.
  it('says qBittorrent didn’t answer, not TMDB, when the next page can’t read the key in the WebUI build, and tries that page again', async () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => new Promise(() => {})))
    searchTitles.mockResolvedValueOnce(page([DUNE], { totalPages: 2 }))
    searchTitles.mockRejectedValueOnce(new tmdb.TmdbKeyReadError(new TypeError('Failed to fetch')))
    searchTitles.mockResolvedValueOnce(page([ALIEN], { page: 2, totalPages: 2 }))
    renderScreen('/search?q=dune')
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    expect(await screen.findByRole('heading', { name: 'qBittorrent isn’t answering' })).toBeInTheDocument()
    expect(screen.queryByRole('alert', { name: saying('Couldn’t load more') })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Alien: Romulus' })).toBeInTheDocument()
    expect(searchTitles).toHaveBeenLastCalledWith('dune', expect.objectContaining({ page: 2 }))
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Dune: Part Two', 'Alien: Romulus'])
  })

  it('searches again on Try again when the first page couldn’t read the key in the WebUI build', async () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => new Promise(() => {})))
    searchTitles.mockRejectedValueOnce(new tmdb.TmdbKeyReadError(new TypeError('Failed to fetch')))
    searchTitles.mockResolvedValueOnce(page([DUNE, ANDOR]))
    renderScreen('/search?q=dune')
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('About 2 results')).toBeInTheDocument()
    expect(searchTitles).toHaveBeenLastCalledWith('dune', expect.objectContaining({ page: 1 }))
  })

  // Below the page loaded, not in its place: the failed-link check reads only what it says.
  it('keeps TMDB’s own failure of a next page under the results in the WebUI build', async () => {
    vi.stubGlobal('__WEBUI__', true)
    searchTitles.mockResolvedValueOnce(page([DUNE], { totalPages: 2 }))
    searchTitles.mockRejectedValueOnce(new tmdb.TmdbError('TMDB responded 502', 502))
    renderScreen('/search?q=dune')
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    expect(await screen.findByRole('alert', { name: saying('Couldn’t load from TMDB') })).toBeInTheDocument()
  })

  it('says when a search fails, and tries again', async () => {
    let answer = () => {}
    searchTitles.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    searchTitles.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(page([DUNE, ANDOR])))))
    renderScreen('/search?q=dune')
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(screen.getByRole('status', { name: saying('Loading') })).toBeInTheDocument()

    await act(async () => answer())
    expect(screen.getByText('About 2 results')).toBeInTheDocument()
  })

  it.each([
    ['answers', (settle: { resolve: (page: tmdb.SearchPage) => void }) => settle.resolve(page([ALIEN], { page: 2, totalPages: 2 }))],
    // As an aborted request does.
    ['fails', (settle: { reject: (error: unknown) => void }) => settle.reject(new DOMException('Aborted', 'AbortError'))],
  ] as const)('drops a next page that %s after the tab changed and changed back', async (_case, finish) => {
    const settle = { resolve: (_page: tmdb.SearchPage) => {}, reject: (_error: unknown) => {} }
    searchTitles.mockResolvedValueOnce(page([DUNE], { totalPages: 2 }))
    searchTitles.mockImplementationOnce(
      () => new Promise((resolve, reject) => Object.assign(settle, { resolve, reject })),
    )
    searchTitles.mockResolvedValueOnce(page([SHOGUN]))
    renderScreen('/search?q=dune')
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    const types = within(screen.getByRole('group', { name: 'Type' }))
    await userEvent.click(types.getByRole('button', { name: 'Series' }))
    await screen.findByRole('heading', { name: 'Shōgun' })

    await userEvent.click(types.getByRole('button', { name: 'All' }))
    await act(async () => finish(settle))

    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Dune: Part Two'])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show more' })).toBeEnabled()
  })

  it('offers to clear a search without results', async () => {
    searchTitles.mockResolvedValue(page([]))
    renderScreen('/search?q=zzzz')
    const empty = await screen.findByRole('heading', { name: 'Nothing found for “zzzz”' })

    // The empty state's own Clear, not the search field's.
    await userEvent.click(within(empty.parentElement!).getByRole('button', { name: 'Clear' }))
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(await screen.findByRole('heading', { name: 'New on digital' })).toBeInTheDocument()
  })

  it('searches once by a typed year', async () => {
    renderScreen('/search?q=star')
    await screen.findByText('About 2 results')

    // A fifth digit isn't taken.
    await userEvent.type(screen.getByRole('textbox', { name: 'Release year' }), '20x225')
    // The old results go while the year waits for the debounce.
    expect(screen.getByRole('status', { name: saying('Loading') })).toBeInTheDocument()

    expect(await screen.findByText('About 2 results')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Release year' })).toHaveValue('2022')
    // Typing the digits doesn't search for 2, 20 and 202 on the way.
    expect(searchTitles.mock.calls.map(([query, options]) => [query, options?.year])).toEqual([
      ['star', undefined],
      ['star', 2022],
    ])
  })

  it('keeps the caret where the year is edited', async () => {
    renderScreen('/search?q=star')
    const field = screen.getByRole('textbox', { name: 'Release year' })
    await userEvent.type(field, '29')

    await userEvent.keyboard('{ArrowLeft}02')
    expect(field).toHaveValue('2029')
  })

  it('marks a year out of range and searches without it', async () => {
    renderScreen('/search?q=dune&year=1850')
    await screen.findByText('About 2 results')

    expect(screen.getByRole('textbox', { name: 'Release year' })).toBeInvalid()
    expect(searchTitles).toHaveBeenCalledWith('dune', expect.objectContaining({ year: undefined }))
  })

  it('restores the year from the URL, shows it only while searching and clears it with the query', async () => {
    renderScreen('/search?q=dune&year=2024')
    expect(screen.getByRole('textbox', { name: 'Release year' })).toHaveValue('2024')
    await screen.findByText('About 2 results')
    expect(searchTitles).toHaveBeenCalledWith('dune', expect.objectContaining({ year: 2024 }))

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(await screen.findByRole('heading', { name: 'New on digital' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Release year' })).not.toBeInTheDocument()

    // Clearing the query starts over, so the next search has no year.
    await userEvent.type(screen.getByRole('searchbox'), 'alien')
    expect(screen.getByRole('textbox', { name: 'Release year' })).toHaveValue('')
  })

  it('drops the year when the query is deleted by hand', async () => {
    renderScreen('/search?q=it&year=2024')
    await screen.findByText('About 2 results')

    await userEvent.clear(screen.getByRole('searchbox'))
    await userEvent.type(screen.getByRole('searchbox'), 'alien')

    expect(screen.getByRole('textbox', { name: 'Release year' })).toHaveValue('')
  })

  it('drops the year when the query is left blank', async () => {
    renderScreen('/search?q=it&year=2024')
    await screen.findByText('About 2 results')

    // Spaces in place of the query count as no query.
    await userEvent.type(screen.getByRole('searchbox'), ' ', { initialSelectionStart: 0, initialSelectionEnd: 2 })
    await userEvent.type(screen.getByRole('searchbox'), 'alien')

    expect(screen.getByRole('textbox', { name: 'Release year' })).toHaveValue('')
  })

  it('offers to clear the year when nothing came out that year', async () => {
    searchTitles.mockImplementation(async (_query, options) => page(options?.year ? [] : [DUNE]))
    renderScreen('/search?q=dune&year=1950')
    const empty = await screen.findByRole('heading', { name: 'Nothing found for “dune”' })
    expect(within(empty.parentElement!).getByText('Nothing from 1950. Try another year or clear it.')).toBeInTheDocument()

    await userEvent.click(within(empty.parentElement!).getByRole('button', { name: 'Clear the year' }))
    expect(await screen.findByText('About 1 result')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Release year' })).toHaveValue('')
  })

  it('explains a missing TMDB key even when another row loads', async () => {
    const answer = discoverTitles.getMockImplementation()!
    discoverTitles.mockImplementation(async (type, params, options) => {
      if (type === 'tv') throw new tmdb.TmdbKeyError(401)
      return answer(type, params, options)
    })
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'TMDB isn’t set up' })).toBeInTheDocument()
  })

  it('retries after a network error', async () => {
    const answer = discoverTitles.getMockImplementation()!
    discoverTitles.mockRejectedValue(new TypeError('Failed to fetch'))
    renderScreen()
    const retry = await screen.findByRole('button', { name: 'Try again' })
    discoverTitles.mockImplementation(answer)
    await userEvent.click(retry)
    expect(await screen.findByRole('heading', { name: 'New on digital' })).toBeInTheDocument()
  })

  it('leaves out a row whose query fails and shows the others', async () => {
    const answer = discoverTitles.getMockImplementation()!
    discoverTitles.mockImplementation(async (type, params, options) => {
      if (type === 'tv') throw new tmdb.TmdbError('TMDB responded 422', 422)
      return answer(type, params, options)
    })
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'New on digital' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Best of the year' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'New episodes' })).not.toBeInTheDocument()
  })

  it('cancels a next page on its way when the screen is left', async () => {
    searchTitles.mockResolvedValueOnce(page([DUNE], { totalPages: 2 }))
    searchTitles.mockImplementationOnce(() => new Promise(() => {}))
    const { unmount } = renderScreen('/search?q=dune')
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))

    unmount()

    expect(searchTitles.mock.calls[1][1]?.signal?.aborted).toBe(true)
  })

  describe('back from a title', () => {
    const scrolledTo = (y: number) => Object.defineProperty(window, 'scrollY', { value: y, configurable: true })

    function TitlePage() {
      const navigate = useNavigate()
      return (
        <>
          <button type="button" onClick={() => void navigate(-1)}>
            Back
          </button>
          {/* As the tab bar's Search tab links to the search it was left on. */}
          <Link to="/search?q=dune" state={TAB_RETURN}>
            Search tab
          </Link>
          <Link to="/search?q=dune">Same search</Link>
          <Link to="/search" state={TAB_RETURN}>
            Search tab, no query
          </Link>
        </>
      )
    }

    function renderWithTitle(path = '/search?q=dune') {
      renderWithRouter(
        <Routes>
          <Route path="search" element={<SearchScreen />} />
          <Route path="title/:type/:id" element={<TitlePage />} />
        </Routes>,
        [path],
      )
    }

    let scrollTo: MockInstance<typeof window.scrollTo>

    beforeEach(() => {
      sessionStorage.clear()
      forgetTabPlaces()
      scrollTo = vi.spyOn(window, 'scrollTo')
    })

    afterEach(() => {
      scrolledTo(0)
      // The setup's no-op scrollTo is back for the other tests and files.
      scrollTo.mockRestore()
    })

    it('shows the pages loaded before at once, at the same scroll position', async () => {
      searchTitles.mockImplementation(async (_query, options) =>
        options?.page === 2 ? page([ALIEN], { page: 2, totalPages: 3 }) : page([DUNE, ANDOR], { totalPages: 3 }),
      )
      renderWithTitle()
      await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
      await screen.findByRole('heading', { name: 'Alien: Romulus' })
      scrolledTo(1400)
      await userEvent.click(screen.getByRole('link', { name: /Alien: Romulus/ }))
      scrolledTo(80)
      await userEvent.click(screen.getByRole('button', { name: 'Back' }))

      expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
        'Dune: Part Two',
        'Andor',
        'Alien: Romulus',
      ])
      expect(scrollTo).toHaveBeenCalledWith(0, 1400)
      // Nothing is asked again, and Show more goes on from the third page.
      expect(searchTitles).toHaveBeenCalledTimes(2)
      await userEvent.click(screen.getByRole('button', { name: 'Show more' }))
      expect(searchTitles).toHaveBeenLastCalledWith('dune', expect.objectContaining({ page: 3 }))
    })

    it('comes back through the Search tab with the pages loaded before, where the tab was left', async () => {
      searchTitles.mockImplementation(async (_query, options) =>
        options?.page === 2 ? page([ALIEN], { page: 2, totalPages: 3 }) : page([DUNE, ANDOR], { totalPages: 3 }),
      )
      renderWithTitle()
      await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
      await screen.findByRole('heading', { name: 'Alien: Romulus' })
      scrolledTo(1400)
      await userEvent.click(screen.getByRole('link', { name: /Alien: Romulus/ }))
      // Kept as the Search tab's place, which its link goes to.
      expect(tabPlace('/search')).toEqual({ search: '?q=dune', y: 1400 })
      scrolledTo(80)
      await userEvent.click(screen.getByRole('link', { name: 'Search tab' }))

      expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
        'Dune: Part Two',
        'Andor',
        'Alien: Romulus',
      ])
      expect(scrollTo).toHaveBeenCalledWith(0, 1400)
      // Nothing is asked again: a new history entry, but the search the tab was left on.
      expect(searchTitles).toHaveBeenCalledTimes(2)
    })

    it('asks again for a search opened afresh, rather than showing the pages kept for another entry', async () => {
      searchTitles.mockResolvedValue(page([DUNE, ANDOR]))
      renderWithTitle()
      await screen.findByText('About 2 results')
      await userEvent.click(screen.getByRole('link', { name: /Andor/ }))
      await userEvent.click(screen.getByRole('link', { name: 'Same search' }))
      expect(await screen.findByText('About 2 results')).toBeInTheDocument()
      expect(searchTitles).toHaveBeenCalledTimes(2)
    })

    it('searches again when the results weren’t kept, and scrolls back at once and again once they’re in', async () => {
      // The second search, on the way back, answers only when told to.
      let answer = () => {}
      searchTitles.mockImplementationOnce(async () => page([DUNE, ANDOR]))
      searchTitles.mockImplementationOnce(
        () => new Promise((resolve) => (answer = () => resolve(page([DUNE, ANDOR])))),
      )
      renderWithTitle()
      await screen.findByText('About 2 results')
      scrolledTo(720)
      await userEvent.click(screen.getByRole('link', { name: /Andor/ }))
      // As after a reload, which empties the memory the results were kept in.
      forgetKeptResults()
      // The next screen is shorter, so the window is clamped.
      scrolledTo(80)
      await userEvent.click(screen.getByRole('button', { name: 'Back' }))
      expect(screen.getByRole('status', { name: saying('Loading') })).toBeInTheDocument()
      expect(scrollTo).toHaveBeenCalledWith(0, 720)
      scrollTo.mockClear()

      await act(async () => answer())
      expect(screen.getByText('About 2 results')).toBeInTheDocument()
      expect(scrollTo).toHaveBeenCalledWith(0, 720)
    })

    describe('to the rows before a search', () => {
      /** Opens a title from the rows, and gives how many times TMDB was asked by then. */
      async function openTitle() {
        await userEvent.click(row('New on digital').getByRole('link', { name: /Dune: Part Two/ }))
        return discoverTitles.mock.calls.length
      }

      it.each(['Back', 'Search tab, no query'])('shows them at once through %s, asking TMDB nothing while they’re fresh', async (way) => {
        const now = Date.now()
        vi.spyOn(Date, 'now').mockReturnValue(now)
        renderWithTitle('/search')
        await screen.findByRole('heading', { name: 'New on digital' })
        scrolledTo(1400)
        const asked = await openTitle()
        scrolledTo(80)
        vi.spyOn(Date, 'now').mockReturnValue(now + tmdb.TITLE_FRESH_MS - 1)
        await userEvent.click(screen.getByRole(way === 'Back' ? 'button' : 'link', { name: way }))

        expect(row('New on digital').getByRole('link', { name: /Dune: Part Two/ })).toBeInTheDocument()
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
        expect(scrollTo).toHaveBeenCalledWith(0, 1400)
        expect(discoverTitles).toHaveBeenCalledTimes(asked)
      })

      it('loads them again once they’re an hour old', async () => {
        const now = Date.now()
        vi.spyOn(Date, 'now').mockReturnValue(now)
        renderWithTitle('/search')
        await screen.findByRole('heading', { name: 'New on digital' })
        await openTitle()
        vi.spyOn(Date, 'now').mockReturnValue(now + tmdb.TITLE_FRESH_MS)
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        discoverTitles.mockImplementation(async () => {
          await held
          return page([ALIEN])
        })
        await userEvent.click(screen.getByRole('button', { name: 'Back' }))
        expect(screen.getByRole('status', { name: saying('Loading') })).toBeInTheDocument()
        expect(screen.queryByRole('heading', { name: 'New on digital' })).not.toBeInTheDocument()

        await act(async () => release())
        expect(await screen.findByRole('heading', { name: 'New on digital' })).toBeInTheDocument()
        expect(row('New on digital').getByRole('link', { name: /Alien: Romulus/ })).toBeInTheDocument()
        expect(row('New on digital').queryByRole('link', { name: /Dune: Part Two/ })).not.toBeInTheDocument()
      })

      it('waits for a row that had failed, asked for again alone, so it doesn’t come in over the others', async () => {
        const answer = discoverTitles.getMockImplementation()!
        discoverTitles.mockImplementation(async (type, params, options) => {
          if (type === 'tv') throw new tmdb.TmdbError('TMDB responded 502', 502)
          return answer(type, params, options)
        })
        renderWithTitle('/search')
        await screen.findByRole('heading', { name: 'New on digital' })
        scrolledTo(1400)
        const asked = await openTitle()
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        discoverTitles.mockImplementation(async (type, params, options) => {
          await held
          return answer(type, params, options)
        })
        await userEvent.click(screen.getByRole('button', { name: 'Back' }))
        expect(screen.getByRole('status', { name: saying('Loading') })).toBeInTheDocument()
        expect(screen.queryByRole('heading', { name: 'New on digital' })).not.toBeInTheDocument()
        expect(scrollTo).toHaveBeenCalledWith(0, 1400)
        scrollTo.mockClear()

        await act(async () => release())
        expect(await screen.findByRole('heading', { name: 'New episodes' })).toBeInTheDocument()
        expect(scrollTo).toHaveBeenCalledWith(0, 1400)
        expect(screen.getByRole('heading', { name: 'New on digital' })).toBeInTheDocument()
        expect(discoverTitles.mock.calls.slice(asked).map(([type]) => type)).toEqual(['tv'])
      })

      it('asks for them in the language picked meanwhile', async () => {
        renderWithTitle('/search')
        await screen.findByRole('heading', { name: 'New on digital' })
        await openTitle()
        await act(async () => void (await i18n.changeLanguage('ru')))
        discoverTitles.mockResolvedValue(page([ALIEN]))
        await userEvent.click(screen.getByRole('button', { name: 'Back' }))
        expect(await screen.findByRole('heading', { name: 'Новинки в цифре' })).toBeInTheDocument()
        expect(screen.queryByRole('link', { name: /Dune: Part Two/ })).not.toBeInTheDocument()
      })

      it('brings each row back to where it was swiped to', async () => {
        renderWithTitle('/search')
        await screen.findByRole('heading', { name: 'New on digital' })
        row('New on digital').getByRole('list').scrollLeft = 480
        row('Best of the year').getByRole('list').scrollLeft = 160
        await openTitle()
        await userEvent.click(screen.getByRole('button', { name: 'Back' }))
        const places = ['New on digital', 'New episodes', 'Best of the year'].map((name) => row(name).getByRole('list').scrollLeft)
        expect(places).toEqual([480, 0, 160])
      })
    })
  })

  it('asks TMDB in the app language', async () => {
    await i18n.changeLanguage('ru')
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'Новинки в цифре' })).toBeInTheDocument()
    expect(discoverTitles).toHaveBeenCalledWith('movie', expect.anything(), expect.objectContaining({ language: 'ru-RU' }))
  })
})

const TMDB_FAILED_STATE = { kinopeer: 'Kinopeer isn’t answering', service: 'Couldn’t load from TMDB', key: 'TMDB isn’t set up', store: 'qBittorrent isn’t answering' }

/** Search showing what it says once `failed` has failed: the state in place of its body, or the next page's banner under the results. */
async function failedSearch(path: string, failed: () => void) {
  // The WebUI build's state for an unread key starts the poll, which this file doesn't answer.
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => new Promise(() => {})))
  failed()
  renderScreen(path)
  return screen.getByRole('main')
}

namesTheFailedLink('Search, when its rows fail', {
  service: 'tmdb',
  show: async (error) => {
    const main = await failedSearch('/search', () => discoverTitles.mockRejectedValue(error))
    await screen.findByRole('button', { name: /Try again|Enter key/ })
    return main
  },
  says: TMDB_FAILED_STATE,
})

namesTheFailedLink('Search, when the search fails', {
  service: 'tmdb',
  show: async (error) => {
    const main = await failedSearch('/search?q=dune', () => searchTitles.mockRejectedValue(error))
    await screen.findByRole('button', { name: /Try again|Enter key/ })
    return main
  },
  says: TMDB_FAILED_STATE,
})

namesTheFailedLink('Search, when the next page fails', {
  service: 'tmdb',
  show: async (error) => {
    const main = await failedSearch('/search?q=dune', () => {
      searchTitles.mockResolvedValueOnce(page([DUNE], { totalPages: 2 }))
      searchTitles.mockRejectedValueOnce(error)
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    await screen.findByRole('button', { name: /Try again|Enter key/ })
    return main
  },
  says: { ...TMDB_FAILED_STATE, kinopeer: 'Kinopeer is running on your server', service: 'Couldn’t load from TMDB' },
})
