import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes, useLocation, useParams, type InitialEntry } from 'react-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as matchesApi from '../api/matches'
import * as qbt from '../api/qbittorrent'
import type { Torrent } from '../api/qbittorrent'
import * as tmdb from '../api/tmdb'
import type { MovieDetails, TvDetails } from '../api/tmdb'
import i18n from '../i18n'
import { stubDesktop } from '../lib/stubDesktop'
import { namesTheFailedLink } from '../test/failedLinks'
import { mainData, torrent } from '../test/fixtures'
import { renderWithRouter, saying } from '../test/render'
import { resetServerMatches } from '../torrents/serverMatches'
import { GUESS_VERSION } from '../torrents/titleLookup'
import { clearTitleMatchCache } from '../torrents/useTitleMatches'
import { TitleScreen } from './TitleScreen'
import { titleState, type TitleStart } from './titleStart'

vi.mock('../api/tmdb', async (importOriginal) => {
  const actual = await importOriginal<typeof tmdb>()
  return { ...actual, getMovie: vi.fn(), getTv: vi.fn(), searchTitles: vi.fn(), getRecommendations: vi.fn(), getSimilar: vi.fn() }
})

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof qbt>()),
  getMainData: vi.fn(),
}))

vi.mock('../api/matches', async (importOriginal) => ({
  ...(await importOriginal<typeof matchesApi>()),
  getMatches: vi.fn(),
  saveMatches: vi.fn(),
}))

const getMainData = vi.mocked(qbt.getMainData)
const getMatches = vi.mocked(matchesApi.getMatches)

const getMovie = vi.mocked(tmdb.getMovie)
const getTv = vi.mocked(tmdb.getTv)

const DUNE = {
  id: 693134,
  title: 'Dune: Part Two',
  original_title: 'Dune: Part Two',
  original_language: 'en',
  release_date: '2024-02-27',
  runtime: 166,
  overview: 'Paul Atreides unites with Chani and the Fremen.',
  poster_path: '/dune.jpg',
  backdrop_path: null,
  vote_average: 8.153,
  vote_count: 6000,
  popularity: 1,
  genres: [
    { id: 878, name: 'Science Fiction' },
    { id: 12, name: 'Adventure' },
  ],
  tagline: '',
  imdb_id: null,
  status: 'Released',
} as MovieDetails

const SHOGUN = {
  id: 126308,
  name: 'Сёгун',
  original_name: 'Shōgun',
  original_language: 'en',
  first_air_date: '2024-02-27',
  last_air_date: '2024-04-23',
  in_production: true,
  number_of_seasons: 1,
  number_of_episodes: 10,
  overview: '',
  poster_path: null,
  backdrop_path: null,
  vote_average: 8.6,
  vote_count: 900,
  popularity: 1,
  genres: [],
  episode_run_time: [],
  seasons: [],
  status: 'Returning Series',
  tagline: '',
} as TvDetails

/** A downloading torrent of the Shōgun series, as the title's "In downloads" block lists it. */
function download(hash: string, name: string, fields: Partial<Torrent> = {}): Torrent {
  return torrent(hash, { name, progress: 0.41, size: 14_800_000_000, dlspeed: 6_200_000, tags: 'tmdb:tv:126308', added_on: 1_760_000_000, ...fields })
}

function torrents(...list: Torrent[]) {
  getMainData.mockResolvedValue(mainData(list))
}

function ReleasesPage() {
  const { type, id } = useParams()
  return <h1>Releases page {`${type}/${id}`}</h1>
}

function SettingsPage() {
  return <h1>Settings page {JSON.stringify(useLocation().state)}</h1>
}

function renderAt(path: InitialEntry, history: string[] = []) {
  return renderWithRouter(
    <Routes>
      <Route path="/title/:type/:id" element={<TitleScreen onSessionLost={vi.fn()} />} />
      <Route path="/torrent/:hash" element={<h1>Torrent page</h1>} />
      <Route path="/title/:type/:id/releases" element={<ReleasesPage />} />
      <Route path="/search" element={<h1>Search page</h1>} />
      <Route path="/settings" element={<SettingsPage />} />
    </Routes>,
    [...history, path],
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  clearTitleMatchCache()
  resetServerMatches()
  getMatches.mockResolvedValue({})
  vi.mocked(matchesApi.saveMatches).mockImplementation(async (changes) => changes as matchesApi.Matches)
  torrents()
  getMovie.mockResolvedValue(DUNE)
  getTv.mockResolvedValue(SHOGUN)
  vi.mocked(tmdb.getRecommendations).mockResolvedValue({ titles: [], page: 1, totalPages: 1 })
  vi.mocked(tmdb.getSimilar).mockResolvedValue({ titles: [], page: 1, totalPages: 1 })
})

/** jsdom has no scrollIntoView: a mock of it for one test, whose calls say which element it was called on. */
function stubScrollIntoView() {
  const scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView
  onTestFinished(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })
  return scrollIntoView
}

describe('TitleScreen', () => {
  it('suggests what to watch next under the title, and opens a suggested title with its own suggestions', async () => {
    const dune = { ...DUNE, id: 438631, title: 'Dune', release_date: '2021-09-15' }
    const interstellar = { ...DUNE, id: 157336, title: 'Interstellar', release_date: '2014-11-05' }
    getMovie.mockImplementation(async (id) => (id === dune.id ? dune : DUNE))
    vi.mocked(tmdb.getRecommendations).mockImplementation(async (_type, id) => ({
      titles: [tmdb.toTitle(id === DUNE.id ? dune : interstellar, 'movie')],
      page: 1,
      totalPages: 1,
    }))
    renderAt('/title/movie/693134')

    const row = await screen.findByRole('region', { name: 'Recommendations' })
    await userEvent.click(within(row).getByRole('link', { name: /Dune/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune' })).toBeInTheDocument()
    // The row follows the title on the page, not the one it was opened from.
    const next = await screen.findByRole('region', { name: 'Recommendations' })
    expect(await within(next).findByRole('link', { name: /Interstellar/ })).toHaveAttribute('href', '/title/movie/157336')
    expect(within(next).queryByRole('link', { name: /^Dune/ })).not.toBeInTheDocument()
  })

  it('shows a movie', async () => {
    const { container } = renderAt('/title/movie/693134')
    expect(screen.getByRole('status', { name: saying('Loading title') })).toBeInTheDocument()

    expect(await screen.findByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
    expect(screen.getByText('2024 · 2h 46m')).toBeInTheDocument()
    expect(screen.getByText('Rating').parentElement).toHaveTextContent('8.2TMDB')
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Science Fiction', 'Adventure'])
    expect(screen.getByRole('region', { name: 'Overview' })).toHaveTextContent('Paul Atreides')
    // The poster is decorative, so it has no role, and the hero's backdrop is the same image: only the
    // frame's class tells the two apart.
    expect(container.querySelector('.title-poster img')).toHaveAttribute('src', '/tmdb-img/w342/dune.jpg')
  })

  it.each([
    ['a phone', () => {}],
    ['desktop', stubDesktop],
  ])('puts no picture behind the header of a title without a poster, on %s', async (_layout, setLayout) => {
    setLayout()
    const { container } = renderAt('/title/tv/126308')
    expect(await screen.findByRole('heading', { level: 1, name: 'Сёгун' })).toBeInTheDocument()
    // An image without a source still counts as the header's poster, which grays its background (base.css → .ks-hero).
    expect(container.querySelector('img')).toBeNull()
  })

  it('shows a series with its original name, years and counts', async () => {
    await i18n.changeLanguage('ru')
    renderAt('/title/tv/126308')
    expect(await screen.findByRole('heading', { level: 1, name: 'Сёгун' })).toBeInTheDocument()
    expect(getTv).toHaveBeenCalledWith(126308, expect.objectContaining({ language: 'ru-RU' }))
    expect(screen.getByText('Shōgun')).toHaveAttribute('lang', 'en')
    expect(screen.getByText('2024– · 1 сезон · 10 серий')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Описание' })).not.toBeInTheDocument()
  })

  describe('opened from a link in the app, until TMDB answers (#900)', () => {
    /** What a card in Search knows: all TMDB's lists say. */
    const DUNE_CARD = tmdb.toTitle(DUNE, 'movie')
    /** What a row in Downloads knows. */
    const SHOGUN_ROW: TitleStart = { type: 'tv', id: 126308, title: 'Сёгун', originalTitle: 'Shōgun', year: 2024, posterPath: '/shogun.jpg' }
    const from = (start: TitleStart, size: tmdb.PosterSize = 'w342') => ({ pathname: `/title/${start.type}/${start.id}`, state: titleState(start, size) })

    /** TMDB's answer for the movie, held until the test gives it. */
    function heldMovie() {
      let answer = (_details: MovieDetails) => {}
      getMovie.mockReturnValue(new Promise((resolve) => (answer = resolve)))
      return (details: MovieDetails) => act(async () => answer(details))
    }

    it('shows what the card knew, then the rest with TMDB’s answer, in the same page', async () => {
      const answer = heldMovie()
      const { container } = renderAt(from(DUNE_CARD))
      const back = screen.getByRole('button', { name: 'Back' })
      const name = screen.getByRole('heading', { level: 1, name: 'Dune: Part Two' })
      expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true')
      expect(screen.getByRole('status', { name: saying('Loading title') })).toBeInTheDocument()
      expect(screen.getByText('2024 · Movie')).toBeInTheDocument()
      expect(screen.getByText('8.2')).toBeInTheDocument()
      expect(screen.getByText('Paul Atreides unites with Chani and the Fremen.')).toBeInTheDocument()
      // The poster is decorative, so only its frame's class finds it.
      const poster = container.querySelector('.title-poster img')
      expect(poster).toHaveAttribute('src', '/tmdb-img/w342/dune.jpg')
      expect(container.querySelector('.ks-hero-art')).toHaveAttribute('src', '/tmdb-img/w342/dune.jpg')
      expect(screen.queryByText('Adventure')).not.toBeInTheDocument()
      expect(container.querySelector('.title-skel-genres')).not.toBeNull()
      // The original name is the same, so it isn't said twice.
      expect(screen.getAllByText('Dune: Part Two', { ignore: '[aria-hidden]' })).toHaveLength(1)
      expect(screen.queryByText(/Releases are searched by show name/)).not.toBeInTheDocument()
      expect(tmdb.getRecommendations).not.toHaveBeenCalled()

      await answer(DUNE)
      expect(screen.getByText('2024 · 2h 46m')).toBeInTheDocument()
      expect(screen.getByText('Adventure')).toBeInTheDocument()
      expect(screen.queryByText('2024 · Movie')).not.toBeInTheDocument()
      expect(screen.queryByRole('status', { name: saying('Loading title') })).not.toBeInTheDocument()
      expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'false')
      expect(container.querySelector('.ks-skel')).toBeNull()
      // The same elements, so nothing the person already sees is drawn anew.
      expect(screen.getByRole('heading', { level: 1 })).toBe(name)
      expect(screen.getByRole('button', { name: 'Back' })).toBe(back)
      expect(container.querySelector('.title-poster img')).toBe(poster)
    })

    it('keeps the room of what a row in Downloads doesn’t know, and its smaller poster under the page’s', async () => {
      getTv.mockReturnValue(new Promise(() => {}))
      const { container } = renderAt(from(SHOGUN_ROW, 'w185'))
      expect(screen.getByRole('heading', { level: 1, name: 'Сёгун' })).toBeInTheDocument()
      expect(screen.getByText('Shōgun')).toBeInTheDocument()
      expect(screen.getByText('2024 · Series')).toBeInTheDocument()
      expect(container.querySelector('.title-skel-rating')).not.toBeNull()
      expect(container.querySelector('.title-skel-overview')).not.toBeNull()
      // Under the overview, whose height isn't known yet, so it would be pushed.
      expect(screen.queryByText(/Releases are searched by show name/)).not.toBeInTheDocument()
      expect(container.querySelector('.title-poster img')).toHaveAttribute('src', '/tmdb-img/w342/shogun.jpg')
      expect(container.querySelector<HTMLElement>('.title-poster')!.style.backgroundImage).toBe('url("/tmdb-img/w185/shogun.jpg")')
      expect(container.querySelector<HTMLElement>('.ks-hero-art')!.style.backgroundImage).toBe('url("/tmdb-img/w185/shogun.jpg")')
    })

    it('puts no other poster under the page’s when the card showed the same size', () => {
      heldMovie()
      const { container } = renderAt(from(DUNE_CARD))
      expect(container.querySelector('.title-poster')).not.toHaveAttribute('style')
    })

    it('says only the type of a title whose year isn’t known, and no rating of one without votes', () => {
      heldMovie()
      const { container } = renderAt(from({ ...DUNE_CARD, year: undefined, rating: 0, posterPath: null }))
      expect(screen.getByText('Movie')).toBeInTheDocument()
      expect(screen.queryByText('Rating')).not.toBeInTheDocument()
      expect(container.querySelector('.title-skel-rating')).toBeNull()
      expect(container.querySelector('.title-poster img')).toBeNull()
      expect(container.querySelector('.ks-hero-art')).toBeNull()
    })

    it('keeps no room for the overview of a title TMDB’s list has none for', () => {
      heldMovie()
      const { container } = renderAt(from({ ...DUNE_CARD, overview: '' }))
      expect(screen.getByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Overview' })).not.toBeInTheDocument()
      expect(container.querySelector('.title-skel-overview')).toBeNull()
    })

    // The poll knows the mark, as the card just tapped showed it: it waits for nothing of TMDB's.
    it('marks a title in Downloads before TMDB answers, and the mark takes the page to its block’s place', async () => {
      const scrollIntoView = stubScrollIntoView()
      const answer = heldMovie()
      torrents(download('dune', 'Dune.Part.Two.2024.2160p.WEB-DL', { tags: 'tmdb:movie:693134' }))
      renderAt(from(DUNE_CARD))
      const badge = await screen.findByRole('button', { name: 'In downloads · 41%' })
      await userEvent.click(badge)
      expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start', behavior: 'smooth' })
      // Empty for now, so only its class finds it.
      expect(scrollIntoView.mock.contexts[0]).toBe(document.querySelector('.title-dls'))
      // Its cards would be pushed by the overview and the row above, so they wait for them.
      expect(screen.queryByRole('region', { name: 'In downloads' })).not.toBeInTheDocument()

      await answer(DUNE)
      expect(screen.getByRole('button', { name: 'In downloads · 41%' })).toBe(badge)
      expect(await screen.findByRole('region', { name: 'In downloads' })).toBeInTheDocument()
    })

    it('opens the releases before TMDB answers', async () => {
      heldMovie()
      renderAt(from(DUNE_CARD))
      await userEvent.click(screen.getByRole('button', { name: 'Find releases' }))
      expect(screen.getByRole('heading', { name: 'Releases page movie/693134' })).toBeInTheDocument()
    })

    it('keeps the start when TMDB fails, with why and Try again in place of the rest, and what’s in Downloads', async () => {
      getTv.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      torrents(download('s1', 'Shogun.S01.1080p.DSNP.WEB-DL'))
      const { container } = renderAt(from(SHOGUN_ROW, 'w185'))
      const back = screen.getByRole('button', { name: 'Back' })
      const retry = await screen.findByRole('button', { name: 'Try again' })
      expect(screen.getByRole('heading', { name: 'Kinopeer isn’t answering' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Back' })).toBe(back)
      const name = screen.getByRole('heading', { level: 1, name: 'Сёгун' })
      expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'false')
      expect(screen.queryByRole('status', { name: saying('Loading title') })).not.toBeInTheDocument()
      // Nothing more is on its way, so nothing keeps room for it, and the releases need the details.
      expect(container.querySelector('.ks-skel')).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Overview' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Find releases' })).not.toBeInTheDocument()
      expect(screen.queryByText(/Releases are searched by show name/)).not.toBeInTheDocument()
      expect(await screen.findByRole('region', { name: 'In downloads' })).toBeInTheDocument()

      getTv.mockResolvedValue(SHOGUN)
      await userEvent.click(retry)
      expect(await screen.findByRole('button', { name: 'Find releases' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 1 })).toBe(name)
      // It has no genres, so no empty row of them.
      expect(container.querySelector('.title-genres')).toBeNull()
    })

    it('names TMDB on the start it keeps when TMDB fails and Kinopeer answers', async () => {
      getMovie.mockRejectedValue(new tmdb.TmdbError('TMDB responded 502', 502))
      renderAt(from(DUNE_CARD))
      expect(await screen.findByRole('heading', { name: 'Couldn’t load from TMDB' })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Kinopeer isn’t answering' })).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    })

    it('says a title TMDB no longer has isn’t found, with nothing of the start', async () => {
      getMovie.mockRejectedValue(new tmdb.TmdbError('TMDB responded 404', 404))
      renderAt(from(DUNE_CARD))
      expect(await screen.findByRole('heading', { name: 'Title not found' })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { level: 1, name: 'Dune: Part Two' })).not.toBeInTheDocument()
    })
  })

  it('goes back in history when opened from the app', async () => {
    renderAt('/title/movie/693134', ['/search'])
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: 'Search page' })).toBeInTheDocument()
  })

  it('goes to search when opened directly', async () => {
    renderAt('/title/movie/693134')
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: 'Search page' })).toBeInTheDocument()
  })

  it('reports an unknown title', async () => {
    getMovie.mockRejectedValue(new tmdb.TmdbError('TMDB responded 404', 404))
    renderAt('/title/movie/1')
    expect(await screen.findByRole('heading', { name: 'Title not found' })).toBeInTheDocument()
  })

  it('rejects a malformed link without asking TMDB', () => {
    renderAt('/title/person/abc')
    expect(screen.getByRole('heading', { name: 'Title not found' })).toBeInTheDocument()
    expect(getMovie).not.toHaveBeenCalled()
  })

  it('retries after a network error', async () => {
    getMovie.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderAt('/title/movie/693134')
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune: Part Two' })).toBeInTheDocument()
  })

  it('explains a missing TMDB key and sends the user to enter it in Settings', async () => {
    getMovie.mockRejectedValue(new tmdb.TmdbKeyError(401))
    renderAt('/title/movie/693134')
    expect(await screen.findByRole('heading', { name: 'TMDB isn’t set up' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Enter key' }))
    expect(screen.getByRole('heading', { name: /^Settings page/ })).toHaveTextContent('{"editTmdbKey":true}')
  })

  it('opens the releases for the title', async () => {
    renderAt('/title/movie/693134')
    await userEvent.click(await screen.findByRole('button', { name: 'Find releases' }))
    expect(screen.getByRole('heading', { name: 'Releases page movie/693134' })).toBeInTheDocument()
  })

  it('opens the releases of a series although TMDB has its own type field', async () => {
    getTv.mockResolvedValue({ ...SHOGUN, type: 'Scripted' } as typeof SHOGUN)
    renderAt('/title/tv/126308')
    await userEvent.click(await screen.findByRole('button', { name: 'Find releases' }))
    expect(screen.getByRole('heading', { name: 'Releases page tv/126308' })).toBeInTheDocument()
  })

  it('explains how series releases work', async () => {
    renderAt('/title/tv/126308')
    expect(await screen.findByRole('status', { name: saying(/Releases are searched by show name/) })).toBeInTheDocument()
  })

  describe('In downloads', () => {
    /** A downloading torrent of Dune: Part Two, the movie these tests open, as Kinopeer tagged it. */
    const dune = (fields: Partial<Torrent> = {}) =>
      download('dune', 'Dune.Part.Two.2024.2160p.WEB-DL', { tags: 'tmdb:movie:693134', ...fields })

    it('marks a torrent started past the queue on its status, and names it so on its card, whose name is all screen readers hear', async () => {
      torrents(download('e1', 'Shogun.S01E01-E05.2160p.DSNP.WEB-DL', { state: 'forcedDL', force_start: true }))
      renderAt('/title/tv/126308')
      const block = await screen.findByRole('region', { name: /^In downloads/ })
      expect(within(block).getByRole('img', { name: 'Past the queue' })).toBeInTheDocument()
      expect(within(block).getByRole('link', { name: /, Downloading, Past the queue, / })).toBeInTheDocument()
    })

    it("lists the title's torrents, newest first, each opening its torrent screen", async () => {
      torrents(
        download('s1', 'Shogun.S01.1080p.DSNP.WEB-DL', { state: 'uploading', progress: 1, upspeed: 900_000, added_on: 1_750_000_000 }),
        download('e1', 'Shogun.S01E01-E05.2160p.DSNP.WEB-DL', { added_on: 1_760_000_000 }),
        dune(),
      )
      renderAt('/title/tv/126308')

      const block = await screen.findByRole('region', { name: 'In downloads 2' })
      const links = within(block).getAllByRole('link')
      expect(links.map((link) => link.getAttribute('href'))).toEqual(['/torrent/e1', '/torrent/s1'])
      expect(links[0]).toHaveAccessibleName(
        'S01 E01–05, 2160p, Shogun.S01E01-E05.2160p.DSNP.WEB-DL, 41%, Downloading, ↓ 6.2\u00a0MB/s, 6.07\u00a0GB / 14.8\u00a0GB',
      )
      expect(links[0]).toHaveProperty(
        'textContent',
        'S01 E01–05 2160p Shogun.S01E01-E05.2160p.DSNP.WEB-DL 41% Downloading ↓ 6.2\u00a0MB/s 6.07\u00a0GB / 14.8\u00a0GB',
      )
      expect(links[1]).toHaveAccessibleName('S01, 1080p, Shogun.S01.1080p.DSNP.WEB-DL, 100%, Seeding, ↑ 900\u00a0KB/s, 14.8\u00a0GB')
      expect(links[1]).toHaveProperty('textContent', 'S01 1080p Shogun.S01.1080p.DSNP.WEB-DL 100% Seeding ↑ 900\u00a0KB/s 14.8\u00a0GB')
      expect(within(links[1]).getByRole('progressbar', { name: 'Shogun.S01.1080p.DSNP.WEB-DL: progress' })).toHaveAttribute(
        'aria-valuenow',
        '100',
      )
      expect(screen.getByRole('button', { name: 'In downloads · 2' })).toBeInTheDocument()

      await userEvent.click(links[0])
      expect(screen.getByRole('heading', { name: 'Torrent page' })).toBeInTheDocument()
    })

    it('names a torrent by only the parts it shows', async () => {
      torrents(dune({ state: 'stoppedDL', progress: 0.5 }))
      renderAt('/title/movie/693134')
      const block = await screen.findByRole('region', { name: 'In downloads' })
      expect(within(block).getByRole('link')).toHaveAccessibleName(
        '2160p, Dune.Part.Two.2024.2160p.WEB-DL, 50%, Paused, 7.40\u00a0GB / 14.8\u00a0GB',
      )
      expect(within(block).getByRole('link')).toHaveProperty(
        'textContent',
        '2160p Dune.Part.Two.2024.2160p.WEB-DL 50% Paused 7.40\u00a0GB / 14.8\u00a0GB',
      )
    })

    it("shows a single torrent's progress in the header", async () => {
      torrents(dune({ progress: 0.64 }))
      renderAt('/title/movie/693134')
      expect(await screen.findByRole('button', { name: 'In downloads · 64%' })).toBeInTheDocument()
      expect(await screen.findByRole('region', { name: 'In downloads' })).toBeInTheDocument()
    })

    // At the page's end, under the related titles, so neither pushes the other as they come (#394):
    // where it sits is in the screenshots and the layout shift test.
    it('shows with the related titles, and the header’s badge takes the page down to it', async () => {
      const scrollIntoView = stubScrollIntoView()
      vi.mocked(tmdb.getRecommendations).mockResolvedValue({ titles: [tmdb.toTitle({ ...DUNE, id: 438631, title: 'Dune' }, 'movie')], page: 1, totalPages: 1 })
      torrents(dune({ progress: 0.64 }))
      renderAt('/title/movie/693134')
      const block = await screen.findByRole('region', { name: 'In downloads' })
      expect(screen.getByRole('region', { name: 'Recommendations' })).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'In downloads · 64%' }))
      expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start', behavior: 'smooth' })
      expect(scrollIntoView.mock.contexts[0]).toBe(block)
    })

    // The block waits for the row, but its place is there: a tap in the meantime lands where it will show.
    it('takes the page to the block’s place from the badge while the related titles still load', async () => {
      const scrollIntoView = stubScrollIntoView()
      let answer!: (titles: tmdb.TitlePage) => void
      vi.mocked(tmdb.getRecommendations).mockReturnValue(new Promise((resolve) => (answer = resolve)))
      torrents(dune({ progress: 0.64 }))
      renderAt('/title/movie/693134')
      await userEvent.click(await screen.findByRole('button', { name: 'In downloads · 64%' }))
      expect(screen.queryByRole('region', { name: 'In downloads' })).not.toBeInTheDocument()
      expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start', behavior: 'smooth' })
      const place = scrollIntoView.mock.contexts[0] as Element

      await act(async () => answer({ titles: [], page: 1, totalPages: 1 }))
      expect(await screen.findByRole('region', { name: 'In downloads' })).toBe(place)
    })

    it('includes torrents guessed or chosen for the title, not those chosen for another', async () => {
      getMatches.mockResolvedValue({
        guessed: { type: 'tv', id: 126308, source: 'guess', version: GUESS_VERSION },
        chosen: { type: 'tv', id: 126308, source: 'user' },
        moved: { type: 'tv', id: 1, source: 'user' },
      })
      vi.mocked(tmdb.getTv).mockImplementation(async (id) => ({ ...SHOGUN, id }))
      torrents(
        download('guessed', 'Shogun.S01.720p', { tags: '' }),
        download('chosen', 'Some.Release', { tags: '' }),
        download('moved', 'Shogun.S02.1080p'),
      )
      renderAt('/title/tv/126308')
      const block = await screen.findByRole('region', { name: 'In downloads 2' })
      expect(within(block).getAllByRole('link').map((link) => link.getAttribute('href')).sort()).toEqual([
        '/torrent/chosen',
        '/torrent/guessed',
      ])
    })

    it('stays hidden without torrents or when qBittorrent is unreachable', async () => {
      torrents(download('other', 'Other.Show.S01', { tags: 'tmdb:tv:1' }))
      const { unmount } = renderAt('/title/tv/126308')
      expect(await screen.findByRole('heading', { level: 1, name: 'Сёгун' })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: /In downloads/ })).not.toBeInTheDocument()
      unmount()

      getMainData.mockRejectedValue(new TypeError('Failed to fetch'))
      renderAt('/title/tv/126308')
      expect(await screen.findByRole('heading', { level: 1, name: 'Сёгун' })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: /In downloads/ })).not.toBeInTheDocument()
    })
  })
})

namesTheFailedLink('The title page, when its details fail', {
  service: 'tmdb',
  show: async (error) => {
    getMovie.mockRejectedValue(error)
    renderAt('/title/movie/693134')
    await screen.findByRole('heading', { level: 2 })
    return screen.getByRole('main')
  },
  says: { kinopeer: 'Kinopeer isn’t answering', service: 'Couldn’t load from TMDB', key: 'TMDB isn’t set up', store: 'qBittorrent isn’t answering' },
})
