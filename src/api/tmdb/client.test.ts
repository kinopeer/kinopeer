import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { BRIDGE_HEADER, KinopeerUnreachableError, unreachable } from '../qbittorrent/client'
import {
  TmdbError,
  TmdbKeyError,
  backdropUrl,
  browseRowKey,
  discoverTitles,
  getMovie,
  getRecommendations,
  getSimilar,
  posterUrl,
  relatedTitlesKey,
  searchTitles,
  titleDetailsKey,
  tmdbLanguage,
  toTitle,
} from './client'

let fetchMock: Mock<typeof fetch>

/** An answer of Kinopeer's TMDB bridge, which marks every one (`BRIDGE_HEADER`). */
function respond(body: unknown, status = 200, contentType = 'application/json;charset=utf-8') {
  fetchMock.mockResolvedValueOnce(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': contentType, [BRIDGE_HEADER]: '1' },
    }),
  )
}

function lastUrl() {
  return String(fetchMock.mock.calls.at(-1)![0])
}

const dune = {
  media_type: 'movie',
  id: 693134,
  title: 'Dune: Part Two',
  original_title: 'Dune: Part Two',
  release_date: '2024-02-27',
  overview: 'Paul Atreides unites with Chani…',
  poster_path: '/czembW0Rk1Ke7lCJGahbOhdCuhV.jpg',
  backdrop_path: '/xOMo8BRK7PfcJv9JCnx7s5hj0PX.jpg',
  vote_average: 8.2,
}
const andor = {
  media_type: 'tv',
  id: 83867,
  name: 'Andor',
  original_name: 'Andor',
  first_air_date: '',
  overview: '',
  poster_path: null,
  backdrop_path: null,
  vote_average: 8.3,
}

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

describe('searchTitles', () => {
  it('queries the proxy and keeps only movies and series', async () => {
    respond({ page: 1, total_pages: 3, total_results: 41, results: [dune, { media_type: 'person', id: 1, name: 'Zendaya' }, andor] })

    const page = await searchTitles('dune & co', { language: 'ru-RU' })

    expect(lastUrl()).toBe('/tmdb/search/multi?query=dune+%26+co&include_adult=false&language=ru-RU')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin', redirect: 'manual' })
    expect(page).toMatchObject({ page: 1, totalPages: 3, totalResults: 41 })
    expect(page.titles.map((t) => [t.type, t.title, t.year])).toEqual([
      ['movie', 'Dune: Part Two', 2024],
      ['tv', 'Andor', undefined],
    ])
  })

  it('passes the abort signal', async () => {
    respond({ page: 1, total_pages: 0, total_results: 0, results: [] })
    const controller = new AbortController()
    await searchTitles('x', { signal: controller.signal })
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(controller.signal)
  })

  it('asks for a page', async () => {
    respond({ page: 3, total_pages: 3, total_results: 41, results: [] })
    const page = await searchTitles('dune', { page: 3 })
    expect(lastUrl()).toBe('/tmdb/search/multi?query=dune&page=3&include_adult=false')
    expect(page).toMatchObject({ page: 3, totalPages: 3 })
  })

  it('searches only the type asked for, by its year, and tags its results with it', async () => {
    const { media_type: _, ...tv } = andor
    respond({ page: 2, total_pages: 4, total_results: 70, results: [tv] })

    const page = await searchTitles('andor', { type: 'tv', year: 2022, page: 2 })

    expect(lastUrl()).toBe('/tmdb/search/tv?query=andor&page=2&include_adult=false&first_air_date_year=2022')
    expect(page).toMatchObject({ page: 2, totalPages: 4, totalResults: 70, titles: [{ type: 'tv', title: 'Andor' }] })
  })

  it('searches a type without a year', async () => {
    respond({ page: 1, total_pages: 1, total_results: 0, results: [] })
    await searchTitles('dune', { type: 'movie' })
    expect(lastUrl()).toBe('/tmdb/search/movie?query=dune&include_adult=false')
  })

  it('with a year, searches movies and series by their own year and adds up their counts', async () => {
    respond({ page: 1, total_pages: 2, total_results: 21, results: [] })
    respond({ page: 1, total_pages: 1, total_results: 3, results: [] })

    const page = await searchTitles('star', { year: 2022, language: 'en-US' })

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      '/tmdb/search/movie?query=star&include_adult=false&primary_release_year=2022&language=en-US',
      '/tmdb/search/tv?query=star&include_adult=false&first_air_date_year=2022&language=en-US',
    ])
    expect(page).toMatchObject({ page: 1, totalPages: 2, totalResults: 24 })
  })

  it('with a year, asks both for the same page and goes on with the longer list past the shorter one’s end', async () => {
    const { media_type: _, ...movie } = dune
    respond({ page: 3, total_pages: 4, total_results: 70, results: [{ ...movie, popularity: 5 }] })
    // TMDB answers a page past the end with no results.
    respond({ page: 3, total_pages: 1, total_results: 3, results: [] })

    const page = await searchTitles('star', { year: 2022, page: 3 })

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      '/tmdb/search/movie?query=star&page=3&include_adult=false&primary_release_year=2022',
      '/tmdb/search/tv?query=star&page=3&include_adult=false&first_air_date_year=2022',
    ])
    expect(page).toMatchObject({ page: 3, totalPages: 4, totalResults: 73, titles: [{ type: 'movie', title: 'Dune: Part Two' }] })
  })

  it('with a year, interleaves movies and series by popularity, each keeping TMDB\'s order', async () => {
    const { media_type: _movie, ...movie } = dune
    const { media_type: _tv, ...tv } = andor
    // TMDB puts the exact title first, though it's the least popular of the movies.
    respond({
      page: 1,
      total_pages: 1,
      total_results: 2,
      results: [
        { ...movie, id: 1, title: 'The Thing', popularity: 10 },
        { ...movie, id: 2, title: 'Swamp Thing', popularity: 50 },
      ],
    })
    respond({ page: 1, total_pages: 1, total_results: 1, results: [{ ...tv, id: 3, name: 'Things', popularity: 30 }] })

    const page = await searchTitles('the thing', { year: 1982 })

    expect(page.titles.map((t) => [t.type, t.title])).toEqual([
      ['tv', 'Things'],
      ['movie', 'The Thing'],
      ['movie', 'Swamp Thing'],
    ])
  })
})

describe('the WebUI build', () => {
  it("calls TMDB from the page rather than through Kinopeer's server", async () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.stubGlobal('__TMDB_PROXY__', 'https://tmdb.example.test/3')
    vi.stubGlobal('location', new URL('http://192.168.1.20:8080/'))
    // qBittorrent keeps no key of the user's own, then the proxy's answer.
    fetchMock.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({ ...dune, genres: [] }))
    await expect(getMovie(693134, { language: 'en-US' })).resolves.toMatchObject({ id: 693134 })
    expect(lastUrl()).toBe('https://tmdb.example.test/3/movie/693134?language=en-US')
  })
})

describe('errors', () => {
  it('reports a missing proxy route as a key problem', async () => {
    respond('Not Found', 404, 'text/plain')
    await expect(getMovie(1)).rejects.toBeInstanceOf(TmdbKeyError)
    // An answer that says no type at all is no JSON either.
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404, headers: { [BRIDGE_HEADER]: '1' } }))
    await expect(getMovie(1)).rejects.toBeInstanceOf(TmdbKeyError)
  })

  it('says how long a 429 asks to wait', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status_message: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '10', [BRIDGE_HEADER]: '1' } }))
    await expect(getMovie(1)).rejects.toMatchObject({ status: 429, retryAfterMs: 10_000 })
    respond({ status_message: 'Too many requests' }, 429)
    await expect(getMovie(1)).rejects.toMatchObject({ status: 429, retryAfterMs: undefined })
    // Retry-After: 0 says nothing about how long, so the caller's own wait applies.
    fetchMock.mockResolvedValueOnce(Response.json({ status_message: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '0', [BRIDGE_HEADER]: '1' } }))
    await expect(getMovie(1)).rejects.toMatchObject({ status: 429, retryAfterMs: undefined })
  })

  // The rule itself is retryAfterSeconds' (src/logic/retryAfter.test.ts); this holds that the client uses it.
  it('takes a 429’s wait for ten minutes at most', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status_message: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '86400', [BRIDGE_HEADER]: '1' } }))
    await expect(getMovie(1)).rejects.toMatchObject({ status: 429, retryAfterMs: 600_000 })
  })

  it('tells a failure of TMDB, which the server’s bridge answers for, from one that never reached the server', async () => {
    respond({ status_message: 'TMDB is unreachable' }, 502)
    const tmdbFailed = await getMovie(1).catch((error: unknown) => error)
    expect(tmdbFailed).toBeInstanceOf(TmdbError)
    // `unreachable` reads anything but Kinopeer's server as the service behind it.
    expect(unreachable(tmdbFailed)).toBe('qbittorrent')

    // Umbrel's 502 for a stopped app: something in front of the server answered, without the bridge's mark.
    fetchMock.mockResolvedValueOnce(new Response('Bad Gateway', { status: 502, headers: { 'Content-Type': 'text/html' } }))
    const inFront = await getMovie(1).catch((error: unknown) => error)
    expect(inFront).toBeInstanceOf(KinopeerUnreachableError)
    expect(inFront).toMatchObject({ status: 502 })
    expect(unreachable(inFront)).toBe('kinopeer')
  })
})

describe('discoverTitles', () => {
  it('passes the filters and tags results with the requested type', async () => {
    const { media_type: _, ...tv } = andor
    respond({ page: 1, total_pages: 1, total_results: 1, results: [tv] })
    const page = await discoverTitles('tv', { sort_by: 'popularity.desc', 'air_date.gte': '2026-10-14' }, { language: 'en-US' })
    expect(lastUrl()).toBe('/tmdb/discover/tv?sort_by=popularity.desc&air_date.gte=2026-10-14&language=en-US')
    expect(page.titles[0]).toMatchObject({ type: 'tv', title: 'Andor' })
  })
})

describe('related titles', () => {
  it('asks for the recommendations of a title and tags them with its type', async () => {
    respond({ page: 1, total_pages: 2, total_results: 40, results: [andor] })
    const page = await getRecommendations('tv', 83867, { language: 'ru-RU' })
    expect(lastUrl()).toBe('/tmdb/tv/83867/recommendations?language=ru-RU')
    expect(page).toMatchObject({ page: 1, totalPages: 2, titles: [{ type: 'tv', id: 83867, title: 'Andor' }] })
  })

  it('tags similar titles, which come without media_type, with the title type', async () => {
    const { media_type: _, ...movie } = dune
    respond({ page: 1, total_pages: 1, total_results: 1, results: [movie] })
    const page = await getSimilar('movie', 438631)
    expect(lastUrl()).toBe('/tmdb/movie/438631/similar')
    expect(page.titles[0]).toMatchObject({ type: 'movie', id: 693134 })
  })
})

describe('helpers', () => {
  it('maps series fields', () => {
    expect(toTitle({ ...andor, first_air_date: '2022-09-21' } as Parameters<typeof toTitle>[0])).toMatchObject({
      type: 'tv',
      title: 'Andor',
      originalTitle: 'Andor',
      year: 2022,
    })
  })

  it('builds same-origin image URLs', () => {
    expect(posterUrl('/abc.jpg', 'w185')).toBe('/tmdb-img/w185/abc.jpg')
    expect(posterUrl(null)).toBeUndefined()
    expect(backdropUrl('/abc.jpg')).toBe('/tmdb-img/w1280/abc.jpg')
    expect(backdropUrl(null)).toBeUndefined()
  })

  it("takes images from TMDB's own CDN in the WebUI build, which has no server", () => {
    vi.stubGlobal('__WEBUI__', true)
    expect(posterUrl('/abc.jpg', 'w185')).toBe('https://image.tmdb.org/t/p/w185/abc.jpg')
    expect(backdropUrl('/abc.jpg', 'w780')).toBe('https://image.tmdb.org/t/p/w780/abc.jpg')
  })

  it('maps app languages to TMDB ones', () => {
    expect(tmdbLanguage('ru')).toBe('ru-RU')
    expect(tmdbLanguage('en')).toBe('en-US')
  })
})

it('tells the rows before a search of each language apart', () => {
  expect(browseRowKey('newEpisodes', 'en-US')).not.toBe(browseRowKey('newEpisodes', 'ru-RU'))
})

describe('the keys a title’s answers are shared under', () => {
  it.each([
    ['details', titleDetailsKey],
    ['related titles', relatedTitlesKey],
  ])('tells the %s of each type, id and language apart, and from the other answer', (_name, key) => {
    const keys = [key('movie', 1396, 'en-US'), key('tv', 1396, 'en-US'), key('movie', 1397, 'en-US'), key('movie', 1396, 'ru-RU')]
    expect(new Set(keys).size).toBe(4)
    expect(key('movie', 1396, 'en-US')).toBe(key('movie', 1396, 'en-US'))
    const other = key === titleDetailsKey ? relatedTitlesKey : titleDetailsKey
    expect(other('movie', 1396, 'en-US')).not.toBe(key('movie', 1396, 'en-US'))
  })
})
