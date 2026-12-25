import { readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { checkTmdbKey, tmdbJson, tmdbMiddleware, type TmdbConfig } from './tmdb.ts'
import { abandon, closeServers, fakeTmdb, listen, serve, settlesWithin, silentService } from './test/fakes.ts'

/** Kinopeer's side: the middleware under test. */
const kinopeer = (config: TmdbConfig) => serve(tmdbMiddleware(config))

/** GETs `path` as written: `fetch` would resolve its dots and backslashes first, as browsers do. */
function getRaw(base: string, path: string): Promise<number> {
  const { hostname, port } = new URL(base)
  return new Promise((resolve, reject) => {
    httpRequest({ hostname, port, path }, (response) => {
      response.resume()
      resolve(response.statusCode!)
    })
      .on('error', reject)
      .end()
  })
}

/**
 * Puts the time limit of `app`'s bridge on a clock the test moves, until the test ends, so it runs out
 * where the test says, whatever the machine's speed.
 */
async function stillClock(app: string): Promise<void> {
  // A first fetch before the fake clock: undici starts its own tick with the global `setTimeout` on a
  // worker's first fetch, which the fake clock would hold for the rest of the file.
  await (await fetch(app)).arrayBuffer()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => void vi.useRealTimers())
}

afterEach(closeServers)

describe('tmdbMiddleware', () => {
  it('adds a v3 key as a query parameter and drops browser cookies', async () => {
    const tmdb = await fakeTmdb()
    const app = await kinopeer({ apiKey: ' abc123 ', apiBase: `${tmdb.base}/3` })

    const response = await fetch(`${app}/tmdb/search/multi?query=alien&language=ru-RU`, { headers: { Cookie: 'SID=secret' } })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ results: [] })
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(tmdb.seen).toEqual([{ url: '/3/search/multi?query=alien&language=ru-RU&api_key=abc123', authorization: undefined, cookie: undefined }])
  })

  it('sends a v4 read access token as a bearer token', async () => {
    const tmdb = await fakeTmdb()
    const app = await kinopeer({ apiKey: 'eyJhbGciOi.token', apiBase: `${tmdb.base}/3` })

    await fetch(`${app}/tmdb/movie/771`)

    expect(tmdb.seen).toEqual([{ url: '/3/movie/771', authorization: 'Bearer eyJhbGciOi.token', cookie: undefined }])
  })

  it('reads the key on every request, so a key saved from the app applies at once', async () => {
    const tmdb = await fakeTmdb()
    let key: string | undefined
    const app = await kinopeer({ apiKey: () => key, apiBase: `${tmdb.base}/3` })

    expect((await fetch(`${app}/tmdb/movie/693134`)).status).toBe(401)
    key = 'saved'
    expect((await fetch(`${app}/tmdb/movie/693134`)).status).toBe(200)
    expect(tmdb.seen.map((request) => request.url)).toEqual(['/3/movie/693134?api_key=saved'])
  })

  it('answers 401 without a key, so the app reports a missing key', async () => {
    const app = await kinopeer({})

    const response = await fetch(`${app}/tmdb/movie/771`)

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ status_message: 'The TMDB API key is not set' })
  })

  it('marks every answer as its own, its failures and TMDB’s answers alike, so the client tells them from a proxy’s in front', async () => {
    const tmdb = await fakeTmdb()
    const silent = await silentService()
    const answered = await kinopeer({ apiKey: 'abc123', apiBase: `${tmdb.base}/3` })
    const late = await kinopeer({ apiKey: 'abc123', apiBase: `${silent.base}/3`, timeoutMs: 50 })
    const unreachable = await kinopeer({ proxyBase: 'http://127.0.0.1:1/3' })
    const noKey = await kinopeer({})

    for (const url of [
      `${answered}/tmdb/movie/771`,
      `${answered}/tmdb-img/w342/poster.jpg`,
      `${late}/tmdb/movie/771`,
      `${unreachable}/tmdb/movie/771`,
      `${noKey}/tmdb/movie/771`,
      // Refused, as a path that leads out of /3/ (#305).
      `${noKey}/tmdb/movie%2F..%2Fauth`,
    ]) {
      expect((await fetch(url)).headers.get('x-kinopeer-bridge'), url).toBe('1')
    }
  })

  it('sends calls without a key to Kinopeer’s proxy, which adds its own', async () => {
    const tmdb = await fakeTmdb()
    const proxy = await fakeTmdb()
    const app = await kinopeer({ apiBase: tmdb.apiBase, proxyBase: proxy.apiBase })

    const response = await fetch(`${app}/tmdb/search/multi?query=alien&language=ru-RU`, { headers: { Cookie: 'SID=secret' } })

    expect(response.status).toBe(200)
    // No Authorization header: Workers Cache bypasses a request that carries one.
    expect(proxy.seen).toEqual([{ url: '/3/search/multi?query=alien&language=ru-RU', authorization: undefined, cookie: undefined }])
    expect(tmdb.seen).toEqual([])
  })

  it('sends calls to TMDB once a key is set, not to the proxy', async () => {
    const tmdb = await fakeTmdb()
    const proxy = await fakeTmdb()
    let key: string | undefined
    const app = await kinopeer({ apiKey: () => key, apiBase: tmdb.apiBase, proxyBase: proxy.apiBase })

    await fetch(`${app}/tmdb/movie/771`)
    key = 'saved'
    await fetch(`${app}/tmdb/movie/771`)

    expect(proxy.seen.map((request) => request.url)).toEqual(['/3/movie/771'])
    expect(tmdb.seen.map((request) => request.url)).toEqual(['/3/movie/771?api_key=saved'])
  })

  it('names Kinopeer and its version on every call, to the proxy, TMDB and its images alike, never the browser', async () => {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
    const tmdb = await fakeTmdb()
    const proxy = await fakeTmdb()
    let key: string | undefined
    const app = await kinopeer({ apiKey: () => key, apiBase: tmdb.apiBase, proxyBase: proxy.apiBase, imageBase: `${tmdb.base}/t/p` })
    const browser = { headers: { 'User-Agent': 'Mozilla/5.0 (a browser)' } }

    await fetch(`${app}/tmdb/movie/771`, browser)
    await fetch(`${app}/tmdb-img/w342/poster.jpg`, browser)
    key = 'saved'
    await fetch(`${app}/tmdb/movie/771`, browser)
    await tmdbJson({ apiKey: 'saved', apiBase: tmdb.apiBase }, 'movie/693134')
    await checkTmdbKey('good-key', tmdb.apiBase)

    expect(proxy.agents).toEqual([`Kinopeer/${version}`])
    expect(tmdb.agents).toEqual(Array(4).fill(`Kinopeer/${version}`))
  })

  it('reports an unreachable proxy as TMDB being unreachable, not as a missing key', async () => {
    const app = await kinopeer({ proxyBase: 'http://127.0.0.1:1/3' })

    expect((await fetch(`${app}/tmdb/movie/771`)).status).toBe(502)
  })

  it('serves images without a key, with their cache headers', async () => {
    const tmdb = await fakeTmdb()
    const app = await kinopeer({ imageBase: `${tmdb.base}/t/p` })

    const response = await fetch(`${app}/tmdb-img/w342/poster.jpg`)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(response.headers.get('cache-control')).toBe('max-age=31536000')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8, 0xff]))
    expect(tmdb.seen[0].url).toBe('/t/p/w342/poster.jpg')
  })

  // Passed on as sent, a page in another type would open as Kinopeer's own: HTML, or an SVG (TMDB's
  // logos, uploaded by its users), which can carry a script.
  describe('passes on only the content types the app reads', () => {
    async function answering(contentType: string | undefined) {
      const tmdb = await listen((_request, response) => {
        if (contentType) response.setHeader('Content-Type', contentType)
        response.end('<html><script>alert(1)</script></html>')
      })
      return kinopeer({ apiKey: 'abc123', apiBase: `${tmdb}/3`, imageBase: `${tmdb}/t/p` })
    }
    const typeOf = async (url: string) => (await fetch(url)).headers.get('content-type')

    it.each(['application/json;charset=utf-8', 'APPLICATION/JSON'])('keeps %s from the API', async (type) => {
      expect(await typeOf(`${await answering(type)}/tmdb/movie/771`)).toBe(type)
    })

    it.each(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])('keeps %s from the images', async (type) => {
      expect(await typeOf(`${await answering(type)}/tmdb-img/w342/poster.jpg`)).toBe(type)
    })

    it.each([
      ['an HTML page from the API', 'text/html; charset=utf-8', '/tmdb/movie/771'],
      ['an image type from the API', 'image/jpeg', '/tmdb/movie/771'],
      ['JSON from the images', 'application/json', '/tmdb-img/w342/poster.jpg'],
      ['an HTML page from the images', 'text/html', '/tmdb-img/w342/poster.jpg'],
      ['an SVG from the images', 'image/svg+xml', '/tmdb-img/original/logo.svg'],
      ['no type at all', undefined, '/tmdb/movie/771'],
      // The type is what comes first, not a word anywhere in the header.
      ['HTML that names JSON after it', 'text/html; profile=application/json', '/tmdb/movie/771'],
      ['HTML that names an image after it', 'text/html; profile=image/jpeg', '/tmdb-img/w342/poster.jpg'],
      // A type is the whole word: JSONP is a script, and a made-up image type is none of the app's.
      ['JSONP from the API', 'application/jsonp', '/tmdb/movie/771'],
      ['a type that only starts like an image one', 'image/pngx', '/tmdb-img/w342/poster.jpg'],
    ])('sends %s as bytes to download', async (_, type, path) => {
      expect(await typeOf(`${await answering(type)}${path}`)).toBe('application/octet-stream')
    })
  })

  it('reports an unreachable TMDB without the key', async () => {
    const app = await kinopeer({ apiKey: 'abc123', apiBase: 'http://127.0.0.1:1/3' })

    const response = await fetch(`${app}/tmdb/movie/771`)

    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain('abc123')
  })

  it('lets an answer that started in time finish, however long its body takes', async () => {
    let finish: () => void = () => {}
    const images = await listen((_request, response) => {
      response.setHeader('Content-Type', 'image/jpeg')
      response.write(Buffer.alloc(1000, 1))
      finish = () => response.end(Buffer.alloc(1000, 2))
    })
    const app = await kinopeer({ imageBase: images, timeoutMs: 50 })
    await stillClock(app)

    // The answer has started, then the whole limit passes, then the body ends.
    const response = await fetch(`${app}/tmdb-img/w342/poster.jpg`)
    vi.advanceTimersByTime(50)
    finish()

    expect(response.status).toBe(200)
    expect((await response.arrayBuffer()).byteLength).toBe(2000)
  })

  it('passes a HEAD on as a HEAD', async () => {
    const methods: (string | undefined)[] = []
    const images = await listen((request, response) => {
      methods.push(request.method)
      response.setHeader('Content-Type', 'image/jpeg')
      response.end()
    })
    const app = await kinopeer({ imageBase: images })

    expect((await fetch(`${app}/tmdb-img/w342/poster.jpg`, { method: 'HEAD' })).status).toBe(200)
    expect(methods).toEqual(['HEAD'])
  })

  it('gives up its request to TMDB when the browser gives up on it', async () => {
    const tmdb = await silentService()
    const app = await kinopeer({ apiKey: 'abc123', apiBase: `${tmdb.base}/3` })

    await abandon(`${app}/tmdb/search/multi?query=alien`, tmdb.received)

    expect(await settlesWithin(tmdb.closed, 1000)).toBe(true)
  })

  it('answers 504 when TMDB doesn’t answer in time, and gives its request up', async () => {
    const tmdb = await silentService()
    const app = await kinopeer({ apiKey: 'abc123', apiBase: `${tmdb.base}/3`, timeoutMs: 50 })
    await stillClock(app)

    // The limit runs out only once the call has reached TMDB, so there is a request to give up.
    const answered = fetch(`${app}/tmdb/movie/771`)
    await tmdb.received
    vi.advanceTimersByTime(50)
    const response = await answered

    expect(response.status).toBe(504)
    expect(await response.json()).toEqual({ status_message: 'TMDB didn’t answer in time' })
    await tmdb.closed
  })

  // fetch resolves dot segments, encoded ones too, and reads a backslash as a slash, so these would
  // reach paths outside /3/ (with the user's key, or on the proxy's host) or /t/p/ (#305). An encoded
  // slash or backslash would too, through a server on the way that decodes it first.
  describe.each([
    ['with a key', { apiKey: 'abc123' }],
    ['through the proxy', {}],
  ])('refuses a path that leads out of its prefix %s', (_, config) => {
    async function bridge() {
      const tmdb = await fakeTmdb()
      const proxy = await fakeTmdb()
      const app = await kinopeer({ ...config, apiBase: tmdb.apiBase, proxyBase: proxy.apiBase, imageBase: `${tmdb.base}/t/p` })
      return { app, seen: () => [...tmdb.seen, ...proxy.seen] }
    }

    it.each([
      '/tmdb/../4/account',
      '/tmdb/%2e%2e/4/account',
      '/tmdb/%2E%2E/4/account',
      '/tmdb/.%2e/4/account',
      '/tmdb/..\\4/account',
      '/tmdb/movie\\..\\..\\4/account',
      // Even where it would stay under /3/.
      '/tmdb/movie/../tv/1399',
      '/tmdb/movie/./771',
      '/tmdb-img/../../4/account',
      '/tmdb-img/w342/%2e%2e/%2e%2e/x.jpg',
      '/tmdb/..%2f4/account',
      '/tmdb/..%2F4/account',
      '/tmdb/%2e%2e%2f4/account',
      '/tmdb/..%5c4/account',
      '/tmdb/..%5C4/account',
    ])('%s', async (path) => {
      const { app, seen } = await bridge()
      expect(await getRaw(app, path)).toBe(404)
      expect(seen()).toEqual([])
    })
  })

  it('passes on dots that fetch keeps: in a name and in the query, an encoded slash there too', async () => {
    const tmdb = await fakeTmdb()
    const app = await kinopeer({ apiKey: 'abc123', apiBase: tmdb.apiBase, imageBase: `${tmdb.base}/t/p` })

    await getRaw(app, '/tmdb/search/multi?query=..%2f4/account')
    await getRaw(app, '/tmdb-img/w342/poster.v2.jpg')

    expect(tmdb.seen.map((request) => request.url)).toEqual([
      '/3/search/multi?query=..%2f4/account&api_key=abc123',
      '/t/p/w342/poster.v2.jpg',
    ])
  })

  it('leaves other paths and methods alone', async () => {
    const app = await kinopeer({ apiKey: 'abc123' })

    expect(await (await fetch(`${app}/tmdbx/movie`)).text()).toBe('fallback')
    expect((await fetch(`${app}/tmdb/movie/771`, { method: 'POST' })).status).toBe(405)
  })
})

describe('tmdbJson', () => {
  it('asks TMDB with the key and answers its JSON', async () => {
    const tmdb = await fakeTmdb()
    const found = (await tmdbJson({ apiKey: 'abc123', apiBase: `${tmdb.base}/3` }, 'movie/693134?language=en-US')) as { title?: string }
    expect(found.title).toBeTypeOf('string')
    expect(tmdb.seen).toEqual([{ url: '/3/movie/693134?language=en-US&api_key=abc123', authorization: undefined, cookie: undefined }])
  })

  it('rejects without a key or a proxy, asking nothing', async () => {
    const tmdb = await fakeTmdb()
    await expect(tmdbJson({ apiKey: () => undefined, apiBase: `${tmdb.base}/3` }, 'movie/1')).rejects.toThrow('No TMDB key')
    expect(tmdb.seen).toEqual([])
  })

  it('rejects, never with the key, when TMDB refuses, isn’t reachable or doesn’t answer in time', async () => {
    const tmdb = await fakeTmdb()
    await expect(tmdbJson({ apiKey: 'abc123', apiBase: `${tmdb.base}/3` }, 'movie/999999999')).rejects.toThrow('TMDB responded 404')
    const unreachable = await tmdbJson({ apiKey: 'abc123', apiBase: 'http://127.0.0.1:1/3' }, 'movie/1').catch((e: unknown) => e)
    expect(String(unreachable)).toBe('Error: TMDB did not answer')
    const { base } = await silentService()
    await expect(tmdbJson({ apiKey: 'abc123', apiBase: `${base}/3`, timeoutMs: 50 }, 'movie/1')).rejects.toThrow('TMDB did not answer')
  })
})
