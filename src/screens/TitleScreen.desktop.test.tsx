import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { Route, Routes, useNavigate, type InitialEntry } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as matchesApi from '../api/matches'
import * as prowlarr from '../api/prowlarr'
import * as qbt from '../api/qbittorrent'
import * as tmdb from '../api/tmdb'
import type { MovieDetails, TvDetails } from '../api/tmdb'
import { stubDesktop } from '../lib/stubDesktop'
import { restoreLayout, stubLayout } from '../lib/stubLayout'
import i18n from '../i18n'
import { resetSettings, updateSettings } from '../settings/settings'
import { counted, labelOf } from '../test/filterChips'
import { DUNE_RELEASES, release, torrent } from '../test/fixtures'
import { Opened, PassedState, Where, opened, passedState, renderWithRouter, saying, where } from '../test/render'
import { resetOneOffTorrents } from '../torrents/oneOffTorrents'
import { resetServerMatches } from '../torrents/serverMatches'
import { clearTitleMatchCache } from '../torrents/useTitleMatches'
import { TitleRoute } from './TitleScreen'
import { titleState } from './titleStart'

vi.mock('../api/tmdb', async (importOriginal) => {
  const actual = await importOriginal<typeof tmdb>()
  return { ...actual, getMovie: vi.fn(), getTv: vi.fn(), searchTitles: vi.fn(), getRecommendations: vi.fn(), getSimilar: vi.fn() }
})
vi.mock('../api/prowlarr', async (importOriginal) => {
  const actual = await importOriginal<typeof prowlarr>()
  return { ...actual, searchReleases: vi.fn(), getFailingIndexers: vi.fn(), fetchRelease: vi.fn() }
})
vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof qbt>()),
  getMainData: vi.fn(),
  getCategories: vi.fn(),
  getDefaultSavePath: vi.fn(),
  getTorrents: vi.fn(),
}))
vi.mock('../api/matches', async (importOriginal) => ({
  ...(await importOriginal<typeof matchesApi>()),
  getMatches: vi.fn(),
  saveMatches: vi.fn(),
}))

const getMovie = vi.mocked(tmdb.getMovie)
const getTv = vi.mocked(tmdb.getTv)
const searchReleases = vi.mocked(prowlarr.searchReleases)

const DUNE = {
  id: 693134,
  title: 'Dune: Part Two',
  original_title: 'Dune: Part Two',
  original_language: 'en',
  release_date: '2024-02-27',
  runtime: 166,
  overview: 'Paul Atreides unites with Chani and the Fremen.',
  poster_path: '/dune.jpg',
  vote_average: 8.153,
  vote_count: 6000,
  genres: [{ id: 878, name: 'Science Fiction' }],
} as MovieDetails

const SHOGUN = {
  id: 126308,
  name: 'Shōgun',
  original_name: 'Shōgun',
  first_air_date: '2024-02-27',
  number_of_seasons: 1,
  number_of_episodes: 10,
  overview: '',
  poster_path: null,
  vote_average: 8.6,
  vote_count: 900,
  genres: [],
} as unknown as TvDetails

function renderAt(path: InitialEntry, history: string[] = [], beside?: ReactNode) {
  return renderWithRouter(
    <>
      <Routes>
        <Route path="/title/:type/:id" element={<TitleRoute onSessionLost={vi.fn()} />} />
        <Route path="/title/:type/:id/releases" element={<TitleRoute onSessionLost={vi.fn()} />} />
        <Route path="/search" element={<h1>Search page</h1>} />
        <Route path="/torrent/:hash" element={<Opened />} />
      </Routes>
      <Where />
      {beside}
    </>,
    [...history, path],
  )
}

const table = () => screen.getByRole('table', { name: 'Releases' })
const names = () =>
  within(table())
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getByTitle(/./).textContent)

const scrollIntoView = vi.fn()

beforeEach(() => {
  // Filters and the sort are remembered in the browser between searches.
  resetSettings()
  vi.resetAllMocks()
  stubDesktop()
  Element.prototype.scrollIntoView = scrollIntoView
  clearTitleMatchCache()
  resetServerMatches()
  vi.mocked(matchesApi.getMatches).mockResolvedValue({})
  vi.mocked(qbt.getMainData).mockResolvedValue({ rid: 1, full_update: true, torrents: {}, server_state: {} })
  resetOneOffTorrents()
  vi.mocked(qbt.getTorrents).mockResolvedValue([])
  getMovie.mockResolvedValue(DUNE)
  getTv.mockResolvedValue(SHOGUN)
  searchReleases.mockResolvedValue(DUNE_RELEASES)
  vi.mocked(prowlarr.getFailingIndexers).mockResolvedValue([])
  vi.mocked(tmdb.getRecommendations).mockResolvedValue({ titles: [], page: 1, totalPages: 1 })
  vi.mocked(tmdb.getSimilar).mockResolvedValue({ titles: [], page: 1, totalPages: 1 })
})

afterEach(() => {
  restoreLayout()
})

describe('TitleScreen on desktop', () => {
  it('shows the hero with a larger poster and searches no releases until Find releases is pressed', async () => {
    const { container } = renderAt('/title/movie/693134')
    await screen.findByRole('heading', { level: 1, name: 'Dune: Part Two' })
    // The poster is decorative and the backdrop the same image: only the frame's class tells them apart.
    expect(container.querySelector('.title-dposter img')).toHaveAttribute('src', '/tmdb-img/w500/dune.jpg')
    expect(screen.queryByRole('region', { name: 'Releases' })).not.toBeInTheDocument()
    expect(searchReleases).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Find releases' }))
    expect(where()).toBe('/title/movie/693134/releases')
    expect(screen.getByRole('region', { name: 'Releases' })).toBeInTheDocument()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' })
    expect(await screen.findByText('3 of 3 releases')).toBeInTheDocument()
    expect(searchReleases).toHaveBeenCalledWith('Dune Part Two 2024', expect.anything())
    expect(names()).toEqual([DUNE_RELEASES[1].title, DUNE_RELEASES[0].title, DUNE_RELEASES[2].title])
    // The page stays: the title isn't loaded again.
    expect(getMovie).toHaveBeenCalledTimes(1)
  })

  it('starts from what the card knew, its poster under the larger one, and searches once TMDB answers (#900)', async () => {
    let answer = (_details: MovieDetails) => {}
    getMovie.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { container } = renderAt({ pathname: '/title/movie/693134', state: titleState(tmdb.toTitle(DUNE, 'movie'), 'w342') }, ['/search'])
    expect(screen.getByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(screen.getByText('2024 · Movie')).toBeInTheDocument()
    expect(container.querySelector('.title-dposter img')).toHaveAttribute('src', '/tmdb-img/w500/dune.jpg')
    expect(container.querySelector('.ks-hero-art')).toHaveAttribute('src', '/tmdb-img/w500/dune.jpg')
    expect(screen.queryByText(/Releases are searched by show name/)).not.toBeInTheDocument()
    expect(container.querySelector<HTMLElement>('.title-dposter')!.style.backgroundImage).toBe('url("/tmdb-img/w342/dune.jpg")')
    expect(container.querySelector<HTMLElement>('.ks-hero-art')!.style.backgroundImage).toBe('url("/tmdb-img/w342/dune.jpg")')

    // The releases' address replaces the page's entry, which keeps the start.
    await userEvent.click(screen.getByRole('button', { name: 'Find releases' }))
    expect(where()).toBe('/title/movie/693134/releases')
    expect(screen.getByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(searchReleases).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Find releases' })).toHaveAttribute('aria-busy', 'true')

    await act(async () => answer(DUNE))
    expect(screen.getByRole('button', { name: 'Find releases' })).not.toHaveAttribute('aria-busy')
    expect(screen.getByRole('region', { name: 'Releases' })).toBeInTheDocument()
    expect(searchReleases).toHaveBeenCalledWith('Dune Part Two 2024', expect.anything())
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(where()).toBe('/search')
  })

  // The page goes down to the releases once they're there, so nothing is shown before to be taken away.
  it('starts with the skeleton at the releases’ address, whatever its entry kept, as on a reload (#900)', () => {
    getMovie.mockReturnValue(new Promise(() => {}))
    const { container } = renderAt({ pathname: '/title/movie/693134/releases', state: titleState(tmdb.toTitle(DUNE, 'movie'), 'w342') })
    expect(screen.getByRole('status', { name: saying('Loading title') })).toBeInTheDocument()
    // Desktop's skeleton, not the phone's, which differ only in their layout.
    expect(container.querySelector('.title-dhead')).not.toBeNull()
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
  })

  it.each(['', '/releases'])('keeps the start when TMDB fails, with Try again and no Find releases, at the title’s address%s (#900)', async (path) => {
    getMovie.mockRejectedValue(new TypeError('Failed to fetch'))
    renderAt({ pathname: `/title/movie/693134${path}`, state: titleState(tmdb.toTitle(DUNE, 'movie'), 'w342') })
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Find releases' })).not.toBeInTheDocument()
  })

  // The bar's place while the search runs, so the results don't push the table down (#393): whether
  // they do is the layout shift test's, which reads the built page.
  it('keeps the filter bar, filters as skeletons and the sort working, while the search runs, and no count', async () => {
    let answer!: (releases: typeof DUNE_RELEASES) => void
    searchReleases.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { container } = renderAt('/title/movie/693134/releases')
    const section = await screen.findByRole('region', { name: 'Releases' })
    expect(within(section).getByRole('status', { name: saying('Searching releases') })).toBeInTheDocument()
    // Skeletons are decorative: only their class finds them.
    expect(container.querySelectorAll('.title-rel-bar .rel-chip-skel')).toHaveLength(4)
    // One bar: the room kept with nothing to filter is not there too.
    expect(container.querySelectorAll('.title-rel-bar')).toHaveLength(1)
    expect(within(section).queryByRole('button', { name: 'Min seeds' })).not.toBeInTheDocument()
    expect(within(section).queryByText(/ of \d+ releases?$/)).not.toBeInTheDocument()
    await userEvent.click(within(section).getByRole('radio', { name: 'Size' }))
    expect(within(section).getByRole('radio', { name: 'Size', checked: true })).toBeInTheDocument()

    await act(async () => answer(DUNE_RELEASES))
    expect(within(section).getByText('3 of 3 releases')).toBeInTheDocument()
    expect(within(section).getByRole('button', { name: 'Min seeds' })).toBeInTheDocument()
    expect(container.querySelectorAll('.rel-chip-skel')).toHaveLength(0)
    expect(container.querySelectorAll('.title-rel-bar')).toHaveLength(1)
    // Sorted by the size picked while it ran, largest first.
    expect(names()).toEqual([DUNE_RELEASES[0].title, DUNE_RELEASES[1].title, DUNE_RELEASES[2].title])
  })

  it('keeps the filter bar’s room, empty, when nothing was found', async () => {
    searchReleases.mockResolvedValue([])
    const { container } = renderAt('/title/movie/693134/releases')
    const section = await screen.findByRole('region', { name: 'Releases' })
    expect(await within(section).findByRole('heading', { name: 'No releases found' })).toBeInTheDocument()
    expect(within(section).queryByRole('radiogroup', { name: 'Sort' })).not.toBeInTheDocument()
    // Decorative: only its class finds it.
    expect(container.querySelector('.title-rel-bar')).toBeEmptyDOMElement()
  })

  it('names the indexers that didn’t answer in the releases section', async () => {
    vi.mocked(prowlarr.getFailingIndexers).mockResolvedValue(['Indexer B'])
    renderAt('/title/movie/693134/releases')
    const section = await screen.findByRole('region', { name: 'Releases' })
    // In the count's line beside the section's heading, named on a tap.
    await userEvent.click(await within(section).findByRole('button', { name: '1 indexer didn’t answer' }))
    expect(within(section).getByText('Indexer B')).toBeInTheDocument()
  })

  it('keeps the recommendations on the page with the releases searched', async () => {
    vi.mocked(tmdb.getRecommendations).mockResolvedValue({
      titles: [tmdb.toTitle({ ...DUNE, id: 438631, title: 'Dune' }, 'movie')],
      page: 1,
      totalPages: 1,
    })
    renderAt('/title/movie/693134/releases')

    expect(await screen.findByRole('region', { name: 'Releases' })).toBeInTheDocument()
    const row = await screen.findByRole('region', { name: 'Recommendations' })
    expect(within(row).getByRole('link', { name: /Dune/ })).toHaveAttribute('href', '/title/movie/438631')
  })

  it('shows the releases already searched when opened at their link, starting at them', async () => {
    renderAt('/title/movie/693134/releases')
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
    // Opened at the releases, the page jumps to them (no scroll animation) as soon as it has the title.
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' })
    expect(await screen.findByText('3 of 3 releases')).toBeInTheDocument()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(within(table()).getAllByRole('row')[1]).toHaveTextContent('9.40 GB')
    expect(within(table()).getAllByRole('row')[1]).toHaveTextContent('Dubbed')
  })

  it('has the releases’ jump after the page’s own place on a reload of their address', async () => {
    sessionStorage.setItem('kinopeer.scroll:default:/title/movie/693134', '40')
    onTestFinished(() => sessionStorage.clear())
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    renderAt('/title/movie/693134/releases')
    await screen.findByRole('heading', { level: 1, name: 'Dune: Part Two' })
    expect(scrollTo).toHaveBeenLastCalledWith(0, 40)
    expect(scrollIntoView).toHaveBeenCalledOnce()
    expect(scrollIntoView.mock.invocationCallOrder[0]).toBeGreaterThan(scrollTo.mock.invocationCallOrder.at(-1)!)
  })

  // Two entries of one mounted page, as a phone's title and releases are once it's turned to desktop's width.
  it('jumps to the releases only as it opens at them: come back to with Forward, it scrolls down to them', async () => {
    const Move = ({ by, label }: { by: number; label: string }) => {
      const navigate = useNavigate()
      return <button onClick={() => void navigate(by)}>{label}</button>
    }
    renderAt('/title/movie/693134/releases', ['/title/movie/693134'], <><Move by={-1} label="Browser back" /><Move by={1} label="Browser forward" /></>)
    await screen.findByText('3 of 3 releases')
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start', behavior: 'auto' })
    await userEvent.click(screen.getByRole('button', { name: 'Browser back' }))
    expect(where()).toBe('/title/movie/693134')
    await userEvent.click(screen.getByRole('button', { name: 'Browser forward' }))
    expect(where()).toBe('/title/movie/693134/releases')
    expect(scrollIntoView).toHaveBeenCalledTimes(2)
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'start', behavior: 'smooth' })
  })

  it('leaves the page on Back after the search, as before it', async () => {
    renderAt('/title/movie/693134', ['/search'])
    await userEvent.click(await screen.findByRole('button', { name: 'Find releases' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: 'Search page' })).toBeInTheDocument()
  })

  it('goes to search on Back when opened from a link, also after the search', async () => {
    renderAt('/title/movie/693134')
    await userEvent.click(await screen.findByRole('button', { name: 'Find releases' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: 'Search page' })).toBeInTheDocument()
  })

  it('scrolls back to the releases when pressed again', async () => {
    renderAt('/title/movie/693134/releases')
    await screen.findByText('3 of 3 releases')
    scrollIntoView.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Find releases' }))
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' })
    // Pressed again, it only scrolls: the releases already found aren't searched again.
    expect(searchReleases).toHaveBeenCalledTimes(1)
  })

  it('searches by the query edited above the filters, and Reset brings the built one back (#582)', async () => {
    renderAt('/title/movie/693134/releases')
    await screen.findByText('3 of 3 releases')
    const field = () => screen.getByRole('searchbox', { name: 'Search query' })
    expect(field()).toHaveValue('Dune Part Two 2024')

    searchReleases.mockResolvedValue([DUNE_RELEASES[0]])
    await userEvent.clear(field())
    await userEvent.type(field(), 'Dune 2{Enter}')
    expect(await screen.findByText('1 of 1 release')).toBeInTheDocument()
    expect(searchReleases).toHaveBeenLastCalledWith('Dune 2', expect.anything())
    expect(where()).toBe('/title/movie/693134/releases')

    searchReleases.mockResolvedValue(DUNE_RELEASES)
    await userEvent.click(screen.getByRole('button', { name: 'Reset query' }))
    expect(await screen.findByText('3 of 3 releases')).toBeInTheDocument()
    expect(field()).toHaveValue('Dune Part Two 2024')
  })

  it('keeps what the entry knew of the title as the query is edited, for a reload while TMDB fails (#900)', async () => {
    const state = titleState(tmdb.toTitle(DUNE, 'movie'), 'w342')
    renderAt({ pathname: '/title/movie/693134', state }, ['/search'], <PassedState />)
    await userEvent.click(await screen.findByRole('button', { name: 'Find releases' }))
    await screen.findByText('3 of 3 releases')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search query' }), ' remux{Enter}')
    await waitFor(() => expect(searchReleases).toHaveBeenLastCalledWith('Dune Part Two 2024 remux', expect.anything()))
    expect(passedState()).toEqual({ ...state, deepLink: false })
  })

  it('goes back to Search from releases opened from a link, after the query was edited (#582)', async () => {
    renderAt('/title/movie/693134/releases')
    await screen.findByText('3 of 3 releases')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search query' }), ' remux{Enter}')
    await waitFor(() => expect(searchReleases).toHaveBeenLastCalledWith('Dune Part Two 2024 remux', expect.anything()))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(where()).toBe('/search')
  })

  it('searches by the query in the address (#582)', async () => {
    renderAt('/title/movie/693134/releases?q=Dune%202')
    await screen.findByText('3 of 3 releases')
    expect(searchReleases).toHaveBeenCalledTimes(1)
    expect(searchReleases).toHaveBeenCalledWith('Dune 2', expect.anything())
    expect(screen.getByRole('searchbox', { name: 'Search query' })).toHaveValue('Dune 2')
  })

  // The counting rules are `filterReleases.test.ts`'s and the `dim` class `FilterChip.test.tsx`'s; this checks which counts and which `dim` the popovers give each group's chips.
  it('shows in the popovers how many releases each value would leave, a value that would leave none dimmed (#583)', async () => {
    renderAt('/title/movie/693134/releases')
    await screen.findByText('3 of 3 releases')
    await userEvent.click(screen.getByRole('button', { name: 'Min seeds' }))
    const seeds = screen.getByRole('group', { name: 'Min seeds' })
    expect(within(seeds).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['Any 3', '10+ 3', '50+ 2', '100+ 2'])
    await userEvent.click(within(seeds).getByRole('button', { name: counted('100+') }))

    await userEvent.click(screen.getByRole('button', { name: 'Resolution' }))
    const resolution = screen.getByRole('group', { name: 'Resolution' })
    expect(within(resolution).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['2160p 1', '1080p 1', '720p 0'])
    // is-dim is what dims the chip; no role or attribute says it.
    expect(within(resolution).getByRole('button', { name: '720p 0' })).toHaveClass('is-dim')
    expect(within(resolution).getByRole('button', { name: '2160p 1' })).not.toHaveClass('is-dim')
    await userEvent.click(within(resolution).getByRole('button', { name: '720p 0' }))

    // The 720p release has 12 seeds: 100+, still picked, and 50+ would leave none.
    await userEvent.click(screen.getByRole('button', { name: '100+ seeds', expanded: false }))
    const picked = screen.getByRole('group', { name: 'Min seeds' })
    expect(within(picked).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['Any 1', '10+ 1', '50+ 0', '100+ 0'])
    expect(within(picked).getByRole('button', { name: '100+ 0' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(picked).getByRole('button', { name: '10+ 1' })).toHaveAttribute('aria-pressed', 'false')
    // is-dim is what dims the chip; no role or attribute says it.
    expect(within(picked).getByRole('button', { name: '50+ 0' })).toHaveClass('is-dim')
    expect(within(picked).getByRole('button', { name: '10+ 1' })).not.toHaveClass('is-dim')
    await userEvent.click(within(picked).getByRole('button', { name: '10+ 1' }))

    await userEvent.click(screen.getByRole('button', { name: 'Indexer' }))
    const indexers = screen.getByRole('group', { name: 'Indexer' })
    expect(within(indexers).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['Indexer C 1', 'Indexer D 0'])
    await userEvent.click(within(indexers).getByRole('button', { name: 'Indexer C 1' }))
    expect(within(indexers).getByRole('button', { name: 'Indexer C 1' })).toHaveAttribute('aria-pressed', 'true')

    // Under 720p, 10+ seeds and Indexer C.
    await userEvent.click(screen.getByRole('button', { name: 'Audio' }))
    expect(within(screen.getByRole('group', { name: 'Audio' })).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['Dubbed 0', 'Not stated 1'])
    await userEvent.click(screen.getByRole('button', { name: 'Source' }))
    expect(within(screen.getByRole('group', { name: 'Source' })).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['REMUX 0', 'BluRay 1', 'WEB-DL 0'])
  })

  it('filters in popovers, removes filters and sorts', async () => {
    renderAt('/title/movie/693134/releases')
    await screen.findByText('3 of 3 releases')

    const chip = screen.getByRole('button', { name: 'Resolution' })
    expect(chip).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(chip)
    const popover = screen.getByRole('group', { name: 'Resolution' })
    expect(within(popover).getAllByRole('button').map(labelOf)).toEqual(['2160p', '1080p', '720p'])
    await userEvent.click(within(popover).getByRole('button', { name: counted('2160p') }))
    expect(screen.getByText('1 of 3 releases')).toBeInTheDocument()
    expect(names()).toEqual([DUNE_RELEASES[0].title])
    expect(screen.getByRole('button', { name: '2160p', expanded: true })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(screen.getByRole('button', { name: 'Remove filter 2160p' }))
    expect(screen.getByText('3 of 3 releases')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Size' }))
    expect(names()).toEqual([DUNE_RELEASES[0].title, DUNE_RELEASES[1].title, DUNE_RELEASES[2].title])
    await userEvent.click(screen.getByRole('button', { name: 'Descending' }))
    expect(names()).toEqual([DUNE_RELEASES[2].title, DUNE_RELEASES[1].title, DUNE_RELEASES[0].title])
  })

  it('sorts by the Size, Seeds and Age columns’ names, showing the same order in the sort beside the heading', async () => {
    renderAt('/title/movie/693134/releases')
    await screen.findByText('3 of 3 releases')
    const table = within(screen.getByRole('table', { name: 'Releases' }))
    const sorted = () =>
      table
        .getAllByRole('columnheader')
        .filter((header) => header.hasAttribute('aria-sort'))
        .map((header) => [header.textContent, header.getAttribute('aria-sort')])
    // Only those three sort: the releases have no other sort keys.
    expect(table.getAllByRole('columnheader').map((header) => within(header).queryByRole('button')?.textContent ?? null)).toEqual([
      null,
      null,
      'Size',
      'Seeds',
      null,
      null,
      'Age',
      null,
    ])
    expect(sorted()).toEqual([['Seeds', 'descending']])

    await userEvent.click(table.getByRole('button', { name: 'Size' }))
    expect(sorted()).toEqual([['Size', 'descending']])
    expect(names()).toEqual([DUNE_RELEASES[0].title, DUNE_RELEASES[1].title, DUNE_RELEASES[2].title])
    expect(screen.getByRole('radio', { name: 'Size' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Descending' })).toBeInTheDocument()

    await userEvent.click(table.getByRole('button', { name: 'Size' }))
    expect(sorted()).toEqual([['Size', 'ascending']])
    expect(names()).toEqual([DUNE_RELEASES[2].title, DUNE_RELEASES[1].title, DUNE_RELEASES[0].title])
    expect(screen.getByRole('button', { name: 'Ascending' })).toBeInTheDocument()

    // The bar's controls show in the headers too.
    await userEvent.click(screen.getByRole('radio', { name: 'Date' }))
    expect(sorted()).toEqual([['Age', 'descending']])
    await userEvent.click(screen.getByRole('button', { name: 'Descending' }))
    expect(sorted()).toEqual([['Age', 'ascending']])
    await userEvent.click(table.getByRole('button', { name: 'Seeds' }))
    expect(sorted()).toEqual([['Seeds', 'descending']])
  })

  it('offers Not stated in the popovers for releases whose name states no resolution, source or audio', async () => {
    const bare = release('d', 'Дюна 2 / Dune: Part Two (2024)', 3e9, 50)
    searchReleases.mockResolvedValue([...DUNE_RELEASES, bare])
    renderAt('/title/movie/693134/releases')
    await screen.findByText('4 of 4 releases')
    expect(screen.getByRole('button', { name: 'Resolution' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Source' })).toHaveAttribute('aria-pressed', 'false')

    await userEvent.click(screen.getByRole('button', { name: 'Resolution' }))
    const resolution = screen.getByRole('group', { name: 'Resolution' })
    // The option says just Not stated under the filter's name; the filter's button names the filter.
    expect(within(resolution).getAllByRole('button').map(labelOf)).toEqual(['2160p', '1080p', '720p', 'Not stated'])
    await userEvent.click(within(resolution).getByRole('button', { name: counted('Not stated') }))
    expect(screen.getByRole('button', { name: 'Resolution not stated', expanded: true })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(screen.getByRole('button', { name: 'Source' }))
    const source = screen.getByRole('group', { name: 'Source' })
    expect(within(source).getAllByRole('button').map(labelOf)).toEqual(['REMUX', 'BluRay', 'WEB-DL', 'Not stated'])
    await userEvent.click(within(source).getByRole('button', { name: counted('Not stated') }))
    expect(screen.getByRole('button', { name: 'Source not stated', expanded: true })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('1 of 4 releases')).toBeInTheDocument()
    expect(names()).toEqual([bare.title])

    await userEvent.click(screen.getByRole('button', { name: 'Audio' }))
    const audio = screen.getByRole('group', { name: 'Audio' })
    expect(within(audio).getAllByRole('button').map(labelOf)).toEqual(['Dubbed', 'Not stated'])
    await userEvent.click(within(audio).getByRole('button', { name: counted('Not stated') }))
    expect(screen.getByRole('button', { name: 'Audio not stated', expanded: true })).toHaveAttribute('aria-pressed', 'true')
    expect(names()).toEqual([bare.title])
  })

  it('opens one popover at a time', async () => {
    renderAt('/title/movie/693134/releases')
    await screen.findByText('3 of 3 releases')
    await userEvent.click(screen.getByRole('button', { name: 'Audio' }))
    expect(screen.getByRole('group', { name: 'Audio' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Min seeds' }))
    expect(screen.queryByRole('group', { name: 'Audio' })).not.toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('group', { name: 'Min seeds' })).getByRole('button', { name: counted('100+') }))
    expect(screen.getByText('2 of 3 releases')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '100+ seeds' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('says when filters hide everything', async () => {
    renderAt('/title/movie/693134/releases')
    await screen.findByText('3 of 3 releases')
    await userEvent.click(screen.getByRole('button', { name: 'Resolution' }))
    await userEvent.click(screen.getByRole('button', { name: counted('720p') }))
    await userEvent.click(screen.getByRole('button', { name: 'Audio' }))
    await userEvent.click(screen.getByRole('button', { name: counted('Dubbed') }))
    expect(screen.getByRole('heading', { name: 'Nothing matches' })).toBeInTheDocument()
  })

  it('names a remembered filter no release meets, and forgets it on Forget', async () => {
    updateSettings({ releaseFilters: { resolution: ['SD'], audio: [], source: [], minSeeds: 0 } })
    renderAt('/title/movie/693134/releases')
    expect(await screen.findByText('3 of 3 releases')).toBeInTheDocument()
    expect(screen.getByText('Remembered filters not applied: SD')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Forget' }))
    expect(screen.queryByText(/^Remembered filters not applied/)).not.toBeInTheDocument()
  })

  it('names a theater rip in the interface language, in the table, the source filter and the add sheet', async () => {
    await i18n.changeLanguage('ru')
    vi.mocked(prowlarr.fetchRelease).mockReturnValue(new Promise(() => {}))
    vi.mocked(qbt.getCategories).mockResolvedValue([])
    vi.mocked(qbt.getDefaultSavePath).mockResolvedValue('/data')
    const cam = release('d', 'Dune.Part.Two.2024.HDTS.x264-GRPA', 1.5e9, 5)
    searchReleases.mockResolvedValue([...DUNE_RELEASES, cam])
    renderAt('/title/movie/693134/releases')
    await screen.findByText('4 из 4 раздач')
    const row = within(screen.getByRole('table', { name: 'Раздачи' }))
      .getAllByRole('row')
      .find((tr) => tr.textContent?.includes(cam.title))!
    expect(within(row).getByText('Экранка')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Источник' }))
    const source = screen.getByRole('group', { name: 'Источник' })
    expect(within(source).getByRole('button', { name: counted('Экранка') })).toBeInTheDocument()

    await userEvent.click(within(row).getByRole('button', { name: 'Добавить в загрузки' }))
    expect(within(screen.getByRole('dialog', { name: 'Добавить в загрузки' })).getByText('Экранка')).toBeInTheDocument()
  })

  it('opens the add sheet for a release', async () => {
    vi.mocked(prowlarr.fetchRelease).mockReturnValue(new Promise(() => {}))
    vi.mocked(qbt.getCategories).mockResolvedValue([])
    vi.mocked(qbt.getDefaultSavePath).mockResolvedValue('/data')
    renderAt('/title/movie/693134/releases')
    await screen.findByText('3 of 3 releases')
    const [, top] = within(table()).getAllByRole('row')
    await userEvent.click(within(top).getByRole('button', { name: 'Add to downloads' }))
    expect(within(screen.getByRole('dialog', { name: 'Add to downloads' })).getByText(DUNE_RELEASES[1].title)).toBeInTheDocument()
  })

  it('opens a release qBittorrent has in place of adding it, over the title page', async () => {
    const hash = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a'
    searchReleases.mockResolvedValue([{ ...DUNE_RELEASES[1], infoHash: hash }, ...DUNE_RELEASES.filter((_, index) => index !== 1)])
    vi.mocked(qbt.getTorrents).mockResolvedValue([torrent(hash)])
    renderAt('/title/movie/693134/releases')
    await screen.findByText('3 of 3 releases')
    const [, top, ...rest] = within(table()).getAllByRole('row')
    const open = await within(top).findByRole('link', { name: 'In downloads' })
    expect(within(top).queryByRole('button', { name: 'Add to downloads' })).not.toBeInTheDocument()
    for (const row of rest) expect(within(row).getByRole('button', { name: 'Add to downloads' })).toBeInTheDocument()

    await userEvent.click(open)
    expect(opened()).toBe(`/torrent/${hash} over /title/movie/693134/releases`)
  })

  // Where the block sits (at the page's end, under the releases and the related titles) is in the
  // screenshots and the layout shift test.
  it('shows "In downloads" with the releases and the related titles, and scrolls to it from the hero’s badge', async () => {
    vi.mocked(tmdb.getRecommendations).mockResolvedValue({ titles: [tmdb.toTitle({ ...DUNE, id: 438631, title: 'Dune' }, 'movie')], page: 1, totalPages: 1 })
    vi.mocked(qbt.getMainData).mockResolvedValue({
      rid: 1,
      full_update: true,
      torrents: { dune: torrent('dune', { name: 'Dune.Part.Two.2024.2160p.WEB-DL', tags: 'tmdb:movie:693134', progress: 0.64 }) },
      server_state: {},
    })
    renderAt('/title/movie/693134/releases')
    const block = await screen.findByRole('region', { name: 'In downloads' })
    expect(screen.getByRole('region', { name: 'Releases' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Recommendations' })).toBeInTheDocument()

    scrollIntoView.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'In downloads · 64%' }))
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start', behavior: 'smooth' })
    expect(scrollIntoView.mock.contexts[0]).toBe(block)
  })

  it('shows a long overview in the hero, with Show more', async () => {
    const overview = 'Paul Atreides unites with Chani and the Fremen while seeking revenge. '.repeat(8).trim()
    getMovie.mockResolvedValue({ ...DUNE, overview })
    // A 10-line overview cut to 5: taller than it shows.
    stubLayout(130, 260)
    renderAt('/title/movie/693134')
    // How it cuts and opens is TitleOverview.test.tsx's; here, that the hero has it.
    const text = await screen.findByText(overview)
    expect(screen.getByRole('region', { name: 'Overview' })).toContainElement(text)
    expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument()
  })

  it('shows the series hint by the button and searches a series by name', async () => {
    renderAt('/title/tv/126308')
    expect(await screen.findByText(/Releases are searched by show name/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Find releases' }))
    expect(searchReleases).toHaveBeenCalledWith('Shōgun', expect.anything())
  })

  it('shows Prowlarr errors in the releases section, under the hero', async () => {
    searchReleases.mockRejectedValue(new prowlarr.ProwlarrError('down', 502, 'unreachable'))
    renderAt('/title/movie/693134/releases')
    expect(await screen.findByRole('heading', { name: 'Prowlarr isn’t answering' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
  })
})

describe('TitleRoute on a phone', () => {
  it('opens the releases screen at the releases link', async () => {
    stubDesktop(false)
    renderAt('/title/movie/693134/releases')
    expect(screen.getByRole('heading', { level: 1, name: 'Releases' })).toBeInTheDocument()
    expect(await screen.findAllByRole('article')).toHaveLength(3)
  })
})
