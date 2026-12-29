import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as tmdb from '../api/tmdb'
import type { Title } from '../api/tmdb'
import type { DownloadsMark } from '../torrents/titleDownloads'
import { PassedState, passedState, renderWithRouter } from '../test/render'
import { RELATED_TIMEOUT_MS, TitleRelated } from './TitleRelated'

// The torrents of the titles in downloads, as useTitlesInDownloads gives them (its own test covers how).
let inDownloads = new Map<string, DownloadsMark>()
vi.mock('../torrents/useTitlesInDownloads', () => ({ useTitlesInDownloads: () => inDownloads }))

vi.mock('../api/tmdb', async (importOriginal) => {
  const actual = await importOriginal<typeof tmdb>()
  return { ...actual, getRecommendations: vi.fn(), getSimilar: vi.fn() }
})

const getRecommendations = vi.mocked(tmdb.getRecommendations)
const getSimilar = vi.mocked(tmdb.getSimilar)

function title(id: number, name: string, fields: Partial<Title> = {}): Title {
  return { type: 'movie', id, title: name, originalTitle: name, overview: '', posterPath: `/${id}.jpg`, backdropPath: null, rating: 7, ...fields }
}

function page(...titles: Title[]): tmdb.TitlePage {
  return { titles, page: 1, totalPages: 1 }
}

/** Lets the mocked answers arrive and be rendered: they're all settled promises, done within a macrotask. */
async function answered() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
}

function renderRelated(id = 693134) {
  return renderWithRouter(<TitleRelated type="movie" id={id} language="en-US" />)
}

beforeEach(() => {
  vi.resetAllMocks()
  sessionStorage.clear()
  inDownloads = new Map()
  getRecommendations.mockResolvedValue(page())
  getSimilar.mockResolvedValue(page())
})

describe('TitleRelated', () => {
  it('hands a card’s title over to the page it opens (#900)', async () => {
    const dune = title(438631, 'Dune', { year: 2021 })
    getRecommendations.mockResolvedValue(page(dune))
    renderWithRouter(
      <Routes>
        <Route path="/" element={<TitleRelated type="movie" id={693134} language="en-US" />} />
        <Route path="/title/:type/:id" element={<PassedState />} />
      </Routes>,
    )
    await userEvent.click(await screen.findByRole('link', { name: /Dune/ }))
    expect(passedState()).toEqual({ start: dune, startPoster: 'w342' })
  })

  it('shows the row it had at once when the page comes back to the title, asking TMDB nothing (#384)', async () => {
    getRecommendations.mockResolvedValue(page())
    getSimilar.mockResolvedValue(page(title(438631, 'Dune')))
    const first = renderRelated()
    expect(await screen.findByRole('region', { name: 'Similar titles' })).toBeInTheDocument()
    first.unmount()

    renderRelated()
    expect(screen.getByRole('region', { name: 'Similar titles' })).toBeInTheDocument()
    await answered()
    expect(getRecommendations).toHaveBeenCalledTimes(1)
    expect(getSimilar).toHaveBeenCalledTimes(1)
  })

  it('takes the row it had for an hour, and asks TMDB again once it’s that old (#384)', async () => {
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now)
    getRecommendations.mockResolvedValue(page(title(438631, 'Dune')))
    const first = renderRelated()
    expect(await screen.findByRole('region', { name: 'Recommendations' })).toBeInTheDocument()
    first.unmount()

    vi.spyOn(Date, 'now').mockReturnValue(now + tmdb.TITLE_FRESH_MS - 1)
    const kept = renderRelated()
    expect(screen.getByRole('region', { name: 'Recommendations' })).toBeInTheDocument()
    expect(getRecommendations).toHaveBeenCalledTimes(1)
    kept.unmount()

    vi.spyOn(Date, 'now').mockReturnValue(now + tmdb.TITLE_FRESH_MS)
    renderRelated()
    expect(screen.queryByRole('region', { name: 'Recommendations' })).not.toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Recommendations' })).toBeInTheDocument()
    expect(getRecommendations).toHaveBeenCalledTimes(2)
  })

  it('brings the row back on Back to where it was swiped to', async () => {
    getRecommendations.mockResolvedValue(page(title(438631, 'Dune')))
    const first = renderRelated()
    const list = within(await screen.findByRole('region', { name: 'Recommendations' })).getByRole('list')
    list.scrollLeft = 320
    // Each router starts at the same history entry, so the second is the page come back to.
    first.unmount()
    renderRelated()
    expect(within(screen.getByRole('region', { name: 'Recommendations' })).getByRole('list').scrollLeft).toBe(320)
  })

  it("shows TMDB's recommendations as links to their titles, without asking for similar ones", async () => {
    getRecommendations.mockResolvedValue(page(title(438631, 'Dune', { year: 2021 }), title(157336, 'Interstellar')))
    renderRelated()

    const row = await screen.findByRole('region', { name: 'Recommendations' })
    const links = within(row).getAllByRole('link')
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['DuneMovie · 2021', '/title/movie/438631'],
      ['InterstellarMovie', '/title/movie/157336'],
    ])
    expect(getRecommendations).toHaveBeenCalledWith('movie', 693134, expect.objectContaining({ language: 'en-US' }))
    // A call count is the only way to see that no second request goes out.
    expect(getSimilar).not.toHaveBeenCalled()
  })

  it('says which of them are in downloads', async () => {
    inDownloads = new Map([['movie:157336', { progress: 1 }]])
    getRecommendations.mockResolvedValue(page(title(438631, 'Dune'), title(157336, 'Interstellar')))
    renderRelated()

    const row = await screen.findByRole('region', { name: 'Recommendations' })
    expect(within(row).getByRole('link', { name: /Interstellar/ })).toHaveAccessibleName(/In downloads · 100%/)
    expect(within(row).getByRole('link', { name: /Dune/ })).not.toHaveAccessibleName(/In downloads/)
  })

  it('falls back to similar titles when nothing is recommended', async () => {
    getSimilar.mockResolvedValue(page(title(438631, 'Dune')))
    renderRelated()

    const row = await screen.findByRole('region', { name: 'Similar titles' })
    expect(within(row).getByRole('link', { name: /Dune/ })).toHaveAttribute('href', '/title/movie/438631')
    expect(getSimilar).toHaveBeenCalledWith('movie', 693134, expect.objectContaining({ language: 'en-US' }))
  })

  it('leaves the title itself out of the row', async () => {
    getRecommendations.mockResolvedValue(page(title(693134, 'Dune: Part Two'), title(438631, 'Dune')))
    renderRelated(693134)

    const row = await screen.findByRole('region', { name: 'Recommendations' })
    expect(within(row).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/title/movie/438631'])
  })

  it('falls back to similar titles when the only recommendation is the title itself', async () => {
    getRecommendations.mockResolvedValue(page(title(693134, 'Dune: Part Two')))
    getSimilar.mockResolvedValue(page(title(438631, 'Dune')))
    renderRelated(693134)

    const row = await screen.findByRole('region', { name: 'Similar titles' })
    expect(within(row).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/title/movie/438631'])
  })

  it('shows nothing when both lists are empty', async () => {
    const { container } = renderRelated()
    // Both answers are in and applied, so this checks the empty lists, not the loading state.
    await answered()
    expect(getSimilar).toHaveBeenCalled()
    expect(container).toBeEmptyDOMElement()
  })

  it('shows nothing when TMDB fails, since the page works without it', async () => {
    getRecommendations.mockRejectedValue(new TypeError('Failed to fetch'))
    const { container } = renderRelated()
    // The failure is in and applied, so this checks the error state, not the loading state.
    await answered()
    expect(container).toBeEmptyDOMElement()
    // A call count is the only way to see that no fallback request goes out after a failure.
    expect(getSimilar).not.toHaveBeenCalled()
  })

  describe('what goes under the row', () => {
    const renderWithAfter = () =>
      renderWithRouter(<TitleRelated type="movie" id={693134} language="en-US" after={(settled) => <p>{settled ? 'Under the row' : 'Waiting'}</p>} />)

    it('tells it to wait while the row loads, then that the row has settled, under it, the same element', async () => {
      let answer!: (titles: tmdb.TitlePage) => void
      getRecommendations.mockReturnValue(new Promise((resolve) => (answer = resolve)))
      renderWithAfter()
      const waiting = screen.getByText('Waiting')
      expect(screen.queryByText('Under the row')).not.toBeInTheDocument()

      await act(async () => answer(page(title(438631, 'Dune'))))
      expect(screen.getByRole('region', { name: 'Recommendations' })).toBeInTheDocument()
      expect(screen.getByText('Under the row')).toBe(waiting)
    })

    it('shows alone when both lists are empty', async () => {
      renderWithAfter()
      await answered()
      expect(screen.getByText('Under the row')).toBeInTheDocument()
      expect(screen.queryByRole('region')).not.toBeInTheDocument()
    })

    it('shows alone once TMDB hasn’t answered in RELATED_TIMEOUT_MS, the request given up', async () => {
      vi.useFakeTimers()
      onTestFinished(() => {
        vi.useRealTimers()
      })
      // A request that stalls answers nothing until it's aborted, as fetch does.
      let signal!: AbortSignal
      getRecommendations.mockImplementation(
        (_type, _id, options) =>
          new Promise((_, reject) => {
            signal = options!.signal!
            signal.addEventListener('abort', () => reject(signal.reason))
          }),
      )
      renderWithAfter()
      await act(() => vi.advanceTimersByTimeAsync(RELATED_TIMEOUT_MS - 1))
      expect(screen.getByText('Waiting')).toBeInTheDocument()
      expect(signal.aborted).toBe(false)

      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(signal.aborted).toBe(true)
      expect(screen.getByText('Under the row')).toBeInTheDocument()
      expect(screen.queryByRole('region')).not.toBeInTheDocument()
    })

    it('shows alone when TMDB fails', async () => {
      getRecommendations.mockRejectedValue(new TypeError('Failed to fetch'))
      renderWithAfter()
      await answered()
      expect(screen.getByText('Under the row')).toBeInTheDocument()
      expect(screen.queryByRole('region')).not.toBeInTheDocument()
    })
  })
})
