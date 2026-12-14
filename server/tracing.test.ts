import { execFile } from 'node:child_process'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { TracedTransaction } from '../src/logic/tracing.ts'
import { FLARESOLVERR_TIMEOUT_MS } from '../src/releases/prowlarrResults.ts'
import { readProwlarrStatus } from './prowlarr.ts'
import { CLOSED_ADDRESS, closeServers, listen, silentService } from './test/fakes.ts'
import { tmdbMiddleware } from './tmdb.ts'
import { requestTracing, type TracingDeps } from './tracing.ts'

const TRACE = 'a'.repeat(32)
const PAGE_SPAN = 'b'.repeat(16)
const SAMPLED = `${TRACE}-${PAGE_SPAN}-1`

// A request a test left open (one the browser gave up, a call to `/slow` beyond the answer) would
// keep `close` alone waiting for its connection to end: `closeServers` closes them all.
afterEach(closeServers)

// Each `requestTracing` wraps the global `fetch`, as `main()`'s does once: put back the real one, so
// a test's tracing doesn't wrap the next one's.
const realFetch = globalThis.fetch
afterEach(() => void (globalThis.fetch = realFetch))

/** What the fake qBittorrent does as a request to `/slow` reaches it, before it answers half a second later. */
let slowArrived = () => {}

/** A fake qBittorrent that answers each path with its status, and another host no link names. */
async function upstreams() {
  const qbittorrent = await listen((request, response) => {
    if (request.url?.startsWith('/slow')) {
      slowArrived()
      const answer = setTimeout(() => response.end(), 500)
      // Not past its test, whose connection the test's end closes.
      return void response.on('close', () => clearTimeout(answer))
    }
    response.statusCode = request.url?.startsWith('/missing') ? 404 : 200
    response.end('{}')
  })
  const other = await listen((_, response) => response.end())
  return { qbittorrent, other }
}

/**
 * A signal that aborts once the call to `/slow` has reached the fake qBittorrent, so the call is open
 * then, whatever the machine's speed: as `abandoned` does, with no reason (an `AbortError`), or with
 * the `reason` given.
 */
function abortOnArrival(reason?: unknown): AbortSignal {
  const controller = new AbortController()
  slowArrived = () => {
    slowArrived = () => {}
    controller.abort(reason)
  }
  return controller.signal
}

/**
 * What `AbortSignal.timeout` aborts with as its time runs out, taken from one that ran out. Not the
 * timer on the call itself, whose race with the connect would leave which case a test sees to the
 * machine's speed (#746): each test aborts at a point of its own, before the connection opens or after.
 */
async function timedOut(): Promise<unknown> {
  const limit = AbortSignal.timeout(0)
  await new Promise((resolve) => limit.addEventListener('abort', resolve, { once: true }))
  return limit.reason
}

/**
 * A call to `url` whose limit runs out with `reason` as it's made, so before its connection is open,
 * whatever the machine's speed: undici has published the call's `undici:request:create` by the time
 * `fetch` returns (Node 22 and 24), and its connect needs the event loop.
 */
function ranOutBeforeConnect(url: string, reason: unknown): Promise<Response> {
  const limit = new AbortController()
  const call = fetch(url, { signal: limit.signal })
  limit.abort(reason)
  return call
}

/**
 * Kinopeer's server with request tracing first, whose route calls `calls` in turn, and the requests
 * the reporter got, each once the answer has gone.
 */
async function kinopeer(calls: (() => Promise<unknown>)[], deps: Partial<TracingDeps> = {}, taken: () => boolean | Promise<boolean> = () => true) {
  const traced: TracedTransaction[] = []
  let sent: () => void = () => {}
  const reporter = { trace: vi.fn(async (request: TracedTransaction) => (traced.push(request), sent(), taken())) }
  const tracing = requestTracing({ reporter, links: () => ({}), ...deps })
  const base = await listen((request, response) =>
    tracing(request, response, () => {
      void (async () => {
        for (const call of calls) await call().catch(() => {})
        response.statusCode = 502
        response.end()
      })()
    }),
  )
  const get = async (path: string, headers: Record<string, string> = { 'sentry-trace': SAMPLED }, method = 'GET') => {
    const reported = new Promise<void>((resolve) => (sent = resolve))
    await (await fetch(`${base}${path}`, { headers, method })).arrayBuffer()
    return { reported }
  }
  return { get, traced, reporter }
}

describe('requestTracing', () => {
  it('continues a sampled trace with a span for each call to a link, by its route template and the answer’s status', async () => {
    const { qbittorrent, other } = await upstreams()
    const { get, traced } = await kinopeer(
      [() => fetch(`${qbittorrent}/api/v2/torrents/info?hashes=abc`), () => fetch(`${qbittorrent}/missing/603`, { method: 'POST' }), () => fetch(`${other}/bot123/sendMessage`)],
      { links: () => ({ qbittorrent: [`${qbittorrent}/`], prowlarr: [undefined, 'not an address'] }) },
    )
    const { reported } = await get('/qbt/api/v2/torrents/info?hashes=abc')
    await reported
    expect(traced).toHaveLength(1)
    const [request] = traced
    expect(request).toMatchObject({ traceId: TRACE, parentSpanId: PAGE_SPAN, name: 'GET /qbt/api/v2/torrents/info', method: 'GET', status: 'internal_error' })
    expect(request.spanId).toMatch(/^[0-9a-f]{16}$/)
    expect(request.end).toBeGreaterThanOrEqual(request.start)
    expect(request.spans).toEqual([
      expect.objectContaining({ trace_id: TRACE, parent_span_id: request.spanId, op: 'http.client', description: 'GET /api/v2/torrents/info', status: 'ok', data: { 'http.response.status_code': 200 }, tags: { link: 'qbittorrent' } }),
      expect.objectContaining({ description: 'POST /missing/:id', status: 'not_found', data: { 'http.response.status_code': 404 }, tags: { link: 'qbittorrent' } }),
    ])
    for (const span of request.spans) {
      expect(span.span_id).toMatch(/^[0-9a-f]{16}$/)
      expect(span.timestamp).toBeGreaterThanOrEqual(span.start_timestamp)
    }
    expect(JSON.stringify(traced)).not.toMatch(/127\.0\.0\.1|hashes|sendMessage/)
  })

  it('names the request’s method on its transaction', async () => {
    const { get, traced } = await kinopeer([])
    const { reported } = await get('/qbt/api/v2/torrents/add', undefined, 'POST')
    await reported
    expect(traced).toEqual([expect.objectContaining({ name: 'POST /qbt/api/v2/torrents/add', method: 'POST' })])
  })

  it('names a call that got no answer by why, as connectionFailure reads it', async () => {
    const { qbittorrent } = await upstreams()
    // A port nothing listens on, which refuses the connection.
    const prowlarr = CLOSED_ADDRESS
    const reason = await timedOut()
    const { get, traced } = await kinopeer([() => fetch(`${qbittorrent}/slow`, { signal: abortOnArrival(reason) }), () => fetch(`${prowlarr}/api/v1/search`)], {
      links: () => ({ qbittorrent: [qbittorrent], prowlarr: [prowlarr] }),
    })
    const { reported } = await get('/qbt/slow')
    await reported
    expect(traced[0].spans.map(({ status, tags }) => ({ status, tags }))).toEqual([
      { status: 'deadline_exceeded', tags: { link: 'qbittorrent', failure: 'timeout' } },
      { status: 'unavailable', tags: { link: 'prowlarr', failure: 'refused' } },
    ])
    expect(traced[0].spans[0]).not.toHaveProperty('data')
  })

  it('names a call whose limit ran out before its connection opened a timeout, though the answer went at once', async () => {
    const { qbittorrent } = await upstreams()
    const reason = await timedOut()
    // The route answers 502 as the call rejects, as Prowlarr's `failing` check does against a host
    // that drops the connect, before undici publishes anything for the call.
    const { get, traced } = await kinopeer([() => ranOutBeforeConnect(`${qbittorrent}/api/v2/app/version`, reason)], { links: () => ({ qbittorrent: [qbittorrent] }) })
    const { reported } = await get('/qbt/api/v2/app/version')
    await reported
    expect(traced[0].spans.map(({ status, tags }) => ({ status, tags }))).toEqual([{ status: 'deadline_exceeded', tags: { link: 'qbittorrent', failure: 'timeout' } }])
  })

  it('keeps a call whose limit ran out before its connection opened a timeout once undici publishes its own AbortError for it', async () => {
    const { qbittorrent } = await upstreams()
    const reason = await timedOut()
    // Undici publishes its `AbortError` for this call once the connection to the fake qBittorrent opens.
    const published = new Promise<void>((resolve) => {
      const once = (message: unknown) => {
        if (!(message as { request: { origin?: string } }).request.origin?.startsWith(qbittorrent)) return
        unsubscribe('undici:request:error', once)
        resolve()
      }
      subscribe('undici:request:error', once)
      onTestFinished(() => void unsubscribe('undici:request:error', once))
    })
    const { get, traced } = await kinopeer(
      [
        async () => {
          await ranOutBeforeConnect(`${qbittorrent}/api/v2/app/version`, reason).catch(() => {})
          await published
        },
      ],
      { links: () => ({ qbittorrent: [qbittorrent] }) },
    )
    const { reported } = await get('/qbt/api/v2/app/version')
    await reported
    expect(traced[0].spans.map(({ status, tags }) => ({ status, tags }))).toEqual([{ status: 'deadline_exceeded', tags: { link: 'qbittorrent', failure: 'timeout' } }])
  })

  it('names a redirected call’s next request a timeout when the limit runs out before its connection opens', async () => {
    const prowlarr = await listen((_, response) => response.end())
    const qbittorrent = await listen((_, response) => {
      response.writeHead(302, { location: `${prowlarr}/api/v1/search` })
      response.end()
    })
    const reason = await timedOut()
    // The limit runs out as the redirect's request is made, to another origin, so on a connection of its own.
    const limit = new AbortController()
    const made = (message: unknown) => {
      if (!(message as { request: { origin?: string } }).request.origin?.startsWith(prowlarr)) return
      unsubscribe('undici:request:create', made)
      queueMicrotask(() => limit.abort(reason))
    }
    subscribe('undici:request:create', made)
    onTestFinished(() => void unsubscribe('undici:request:create', made))
    const { get, traced } = await kinopeer([() => fetch(`${qbittorrent}/api/v2/app/version`, { signal: limit.signal })], {
      links: () => ({ qbittorrent: [qbittorrent], prowlarr: [prowlarr] }),
    })
    await (await get('/qbt/api/v2/app/version')).reported
    expect(traced[0].spans.map(({ status, tags }) => ({ status, tags }))).toEqual([
      { status: 'ok', tags: { link: 'qbittorrent' } },
      { status: 'deadline_exceeded', tags: { link: 'prowlarr', failure: 'timeout' } },
    ])
  })

  it('hands a traced request’s calls what fetch gave them: the same answer, or the very rejection', async () => {
    const { qbittorrent } = await upstreams()
    const reason = await timedOut()
    const results: unknown[] = []
    const { get } = await kinopeer(
      [
        async () => results.push(await (await fetch(`${qbittorrent}/missing/1`)).text()),
        () => ranOutBeforeConnect(`${qbittorrent}/api/v2/app/version`, reason).catch((rejection: unknown) => results.push(rejection)),
      ],
      { links: () => ({ qbittorrent: [qbittorrent] }) },
    )
    await (await get('/qbt/api/v2/app/version')).reported
    expect(results).toEqual(['{}', reason])
    expect(results[1]).toBe(reason)
  })

  it('leaves a traced call’s rejection no caller handles raised as unhandled, as fetch’s own is', async () => {
    // In a Node of its own, since Vitest fails a run on an unhandled rejection; the call to a port
    // that refuses it is made in a traced request, and its rejection is left alone.
    const script = `
      import { createServer } from 'node:http'
      import { requestTracing } from ${JSON.stringify(new URL('./tracing.ts', import.meta.url).href)}
      process.on('unhandledRejection', (reason) => (console.log('unhandled:', reason.message), process.exit(0)))
      const tracing = requestTracing({ reporter: { trace: async () => true }, links: () => ({ qbittorrent: ['${CLOSED_ADDRESS}'] }) })
      const server = createServer((request, response) => tracing(request, response, () => (void fetch('${CLOSED_ADDRESS}/api/v2/app/version'), response.end())))
      server.listen(0, '127.0.0.1', () => fetch('http://127.0.0.1:' + server.address().port, { headers: { 'sentry-trace': '${SAMPLED}' } }))
      setTimeout(() => (console.log('handled'), process.exit(1)), 10_000)
    `
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', script]).catch((error: { stdout: string }) => error)
    expect(stdout.trim()).toBe('unhandled: fetch failed')
    // Beyond the script's own 10 s, which only a failing run waits out.
  }, 15_000)

  it('hands a call outside a traced request fetch’s own promise', () => {
    const own = Promise.resolve(new Response())
    const stubbed = vi.fn((..._args: Parameters<typeof fetch>) => own)
    vi.stubGlobal('fetch', stubbed)
    requestTracing({ reporter: { trace: async () => true }, links: () => ({}) })
    const init = { method: 'POST' }
    expect(fetch('http://example.org/a', init)).toBe(own)
    expect(stubbed).toHaveBeenCalledWith('http://example.org/a', init)
  })

  it('hands a call its rejection, and answers the request, when its span can’t be ended as fetch rejects', async () => {
    const { qbittorrent } = await upstreams()
    const reason = await timedOut()
    // A clock that throws while the call rejects, and only then.
    let failing = false
    const results: unknown[] = []
    const { get, traced } = await kinopeer(
      [
        () => {
          const call = ranOutBeforeConnect(`${qbittorrent}/api/v2/app/version`, reason)
          failing = true
          return call.catch((rejection: unknown) => ((failing = false), results.push(rejection)))
        },
      ],
      {
        links: () => ({ qbittorrent: [qbittorrent] }),
        now: () => {
          if (failing) throw new Error('clock unreadable')
          return Date.now()
        },
      },
    )
    await (await get('/qbt/api/v2/app/version')).reported
    expect(results).toEqual([reason])
    expect(traced[0]).toMatchObject({ status: 'internal_error' })
  })

  it('names a call by its path under its link’s address, the longest that matches, so a reverse proxy’s path isn’t sent', async () => {
    const { qbittorrent } = await upstreams()
    const { get, traced } = await kinopeer([() => fetch(`${qbittorrent}/nas/qbt/api/v2/app/version`), () => fetch(`${qbittorrent}/nas/prowlarr/api/v1/search?query=x`), () => fetch(`${qbittorrent}/nas`)], {
      // The shortest last, so a link isn't taken for being the last that matches.
      links: () => ({ qbittorrent: [`${qbittorrent}/nas/qbt`], prowlarr: [`${qbittorrent}/nas/prowlarr/`], 'tmdb-proxy': [`${qbittorrent}/nas/`] }),
    })
    const { reported } = await get('/qbt/api/v2/app/version')
    await reported
    expect(traced[0].spans.map(({ description, tags }) => ({ description, link: tags?.link }))).toEqual([
      { description: 'GET /api/v2/app/version', link: 'qbittorrent' },
      { description: 'GET /api/v1/search', link: 'prowlarr' },
      { description: 'GET /', link: 'tmdb-proxy' },
    ])
  })

  it('traces a request the browser left before its answer as cancelled, and a call still open then as cancelled at its end', async () => {
    const { qbittorrent } = await upstreams()
    const traced: TracedTransaction[] = []
    let sent: () => void = () => {}
    const reported = new Promise<void>((resolve) => (sent = resolve))
    const tracing = requestTracing({ reporter: { trace: async (request) => (traced.push(request), sent(), true) }, links: () => ({ qbittorrent: [qbittorrent] }) })
    let calling: () => void = () => {}
    const called = new Promise<void>((resolve) => (calling = resolve))
    const base = await listen((request, response) => tracing(request, response, () => void (fetch(`${qbittorrent}/slow`).catch(() => {}), calling())))
    const browser = new AbortController()
    const request = fetch(`${base}/qbt/slow`, { headers: { 'sentry-trace': SAMPLED }, signal: browser.signal }).catch(() => {})
    await called
    browser.abort()
    await request
    await reported
    expect(traced[0]).toMatchObject({ name: 'GET /qbt/slow', status: 'cancelled', spans: [{ description: 'GET /slow', status: 'cancelled' }] })
    expect(traced[0].spans[0].timestamp).toBe(traced[0].end / 1000)
  })

  it('leaves out a call still open once the answer has gone: the server’s own work beyond the request', async () => {
    const { qbittorrent } = await upstreams()
    const { get, traced } = await kinopeer([async () => void fetch(`${qbittorrent}/slow`).catch(() => {}), () => fetch(`${qbittorrent}/api/v2/app/version`)], { links: () => ({ qbittorrent: [qbittorrent] }) })
    const { reported } = await get('/qbt/api/v2/app/version')
    await reported
    expect(traced[0]).toMatchObject({ status: 'internal_error' })
    expect(traced[0].spans.map(({ description }) => description)).toEqual(['GET /api/v2/app/version'])
  })

  it('names a TMDB call its bridge gave up for time as a timeout', async () => {
    const tmdb = await silentService()
    const traced: TracedTransaction[] = []
    let sent: () => void = () => {}
    const reported = new Promise<void>((resolve) => (sent = resolve))
    const tracing = requestTracing({ reporter: { trace: async (request) => (traced.push(request), sent(), true) }, links: () => ({ tmdb: [`${tmdb.base}/3`] }) })
    const bridge = tmdbMiddleware({ apiKey: 'abc123', apiBase: `${tmdb.base}/3`, timeoutMs: 50 })
    const base = await listen((request, response) => tracing(request, response, () => bridge(request, response, () => response.end())))
    // A first fetch before the fake clock: undici starts its own tick with the global `setTimeout` on a
    // worker's first fetch, which the fake clock would hold for the rest of the file.
    await (await fetch(base)).arrayBuffer()
    // The bridge's limit runs out only once the call has reached TMDB, so the connection is open then,
    // whatever the machine's speed (#746); a limit that runs out before has its own tests above.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => void vi.useRealTimers())
    const answered = fetch(`${base}/tmdb/movie/771`, { headers: { 'sentry-trace': SAMPLED } })
    await tmdb.received
    vi.advanceTimersByTime(50)
    await (await answered).arrayBuffer()
    vi.useRealTimers()
    await reported
    expect(traced[0]).toMatchObject({ status: 'deadline_exceeded', spans: [{ description: 'GET /movie/:id', status: 'deadline_exceeded', tags: { link: 'tmdb', failure: 'timeout' } }] })
  })

  it('names the FlareSolverr lists Prowlarr’s status gave up for time timeouts', async () => {
    // A fake Prowlarr that answers its status and its indexers, but never the two lists the
    // FlareSolverr facts read, and says when both have reached it.
    let listsArrived = 0
    let bothArrived: () => void = () => {}
    const bothReached = new Promise<void>((resolve) => (bothArrived = resolve))
    const prowlarr = await listen((request, response) => {
      if (request.url === '/api/v1/indexerproxy' || request.url === '/api/v1/indexerstatus') return void (++listsArrived === 2 && bothArrived())
      response.setHeader('content-type', 'application/json')
      response.end(request.url === '/api/v1/system/status' ? '{"version":"1.30.2"}' : '[]')
    })
    // The route stands in for `GET /api/telemetry/heartbeat`, whose read of the heartbeat's facts is the
    // one traced request that asks these lists (`serverHeartbeat().shown()`, server/usage.ts).
    const { get, traced } = await kinopeer([() => readProwlarrStatus(prowlarr, 'key', new AbortController().signal, { flaresolverr: true })], { links: () => ({ prowlarr: [prowlarr] }) })
    // A first fetch before the fake clock, as in the TMDB test above.
    await (await fetch(prowlarr)).arrayBuffer()
    // The lists' limit runs out only once both calls have reached Prowlarr, so their connections are open then.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => void vi.useRealTimers())
    const answered = get('/api/settings/prowlarr')
    await bothReached
    vi.advanceTimersByTime(FLARESOLVERR_TIMEOUT_MS)
    const { reported } = await answered
    vi.useRealTimers()
    await reported
    expect(traced[0].spans.map(({ description, status, tags }) => ({ description, status, tags }))).toEqual([
      { description: 'GET /api/v1/system/status', status: 'ok', tags: { link: 'prowlarr' } },
      { description: 'GET /api/v1/indexer', status: 'ok', tags: { link: 'prowlarr' } },
      { description: 'GET /api/v1/indexerproxy', status: 'deadline_exceeded', tags: { link: 'prowlarr', failure: 'timeout' } },
      { description: 'GET /api/v1/indexerstatus', status: 'deadline_exceeded', tags: { link: 'prowlarr', failure: 'timeout' } },
    ])
  })

  it('names a call the server gave up cancelled', async () => {
    const { qbittorrent } = await upstreams()
    const { get, traced } = await kinopeer([() => fetch(`${qbittorrent}/slow`, { signal: abortOnArrival() })], { links: () => ({ qbittorrent: [qbittorrent] }) })
    const { reported } = await get('/qbt/slow')
    await reported
    expect(traced[0].spans.map(({ status, tags }) => ({ status, tags }))).toEqual([{ status: 'cancelled', tags: { link: 'qbittorrent', failure: 'cancelled' } }])
  })

  it('leaves a call without its span, and the server up, when reading the links throws', async () => {
    const { qbittorrent } = await upstreams()
    const { get, traced } = await kinopeer([() => fetch(`${qbittorrent}/api/v2/app/version`)], {
      links: () => {
        throw new Error('settings unreadable')
      },
    })
    const { reported } = await get('/qbt/api/v2/app/version')
    await reported
    expect(traced[0].spans).toEqual([])
  })

  it.each([
    ['without a trace header', {}],
    ['not sampled by the browser', { 'sentry-trace': `${TRACE}-${PAGE_SPAN}-0` }],
  ])('traces nothing %s, and gives its calls no span', async (_, headers) => {
    const { qbittorrent } = await upstreams()
    const { get, traced, reporter } = await kinopeer([() => fetch(`${qbittorrent}/api/v2/app/version`)], { links: () => ({ qbittorrent: [qbittorrent] }) })
    await get('/qbt/api/v2/app/version', headers)
    // A traced request after it shows what this one would have sent.
    const { reported } = await get('/qbt/api/v2/app/version')
    await reported
    expect(reporter.trace).toHaveBeenCalledOnce()
    expect(traced[0].spans).toHaveLength(1)
  })

  it('gives a call made after the answer went no span on its request', async () => {
    const { qbittorrent } = await upstreams()
    let traced: TracedTransaction | undefined
    let done: () => void = () => {}
    const finished = new Promise<void>((resolve) => (done = resolve))
    const reporter = {
      trace: async (request: TracedTransaction) => {
        traced = request
        await fetch(`${qbittorrent}/api/v2/app/version`)
        done()
        return true
      },
    }
    const tracing = requestTracing({ reporter, links: () => ({ qbittorrent: [qbittorrent] }) })
    const base = await listen((request, response) => tracing(request, response, () => response.end()))
    await (await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'sentry-trace': SAMPLED } })).arrayBuffer()
    await finished
    expect(traced).toMatchObject({ name: 'PUT /api/settings', status: 'ok', spans: [] })
  })

  it('gives each traced request the memory as it ends, and how long the server took to listen until a transaction with it is taken', async () => {
    let listened: number | undefined
    let rss = 1000
    // Sentry takes all but the second: dropped (the switch off, the minute's limit, Sentry's wait).
    const taken = [true, false, true, true]
    const { get, traced } = await kinopeer([], { started: () => listened, memory: () => ({ rss: (rss += 1000), heapUsed: 500 }) }, () => taken.shift()!)
    await (await get('/api/settings')).reported
    listened = 412
    await (await get('/api/settings')).reported
    await (await get('/api/settings')).reported
    await (await get('/api/settings')).reported
    expect(traced.map((request) => request.measurements)).toEqual([
      { 'memory.rss': 2000, 'memory.heap_used': 500, 'server.start': undefined },
      { 'memory.rss': 3000, 'memory.heap_used': 500, 'server.start': 412 },
      // The one dropped leaves the start to the next taken.
      { 'memory.rss': 4000, 'memory.heap_used': 500, 'server.start': 412 },
      { 'memory.rss': 5000, 'memory.heap_used': 500, 'server.start': undefined },
    ])
  })

  it('gives the start to no other transaction while Sentry hasn’t answered for the one carrying it, and to the next once that one is dropped', async () => {
    // Sentry's answers, in order, each left on its way until the test gives it.
    const answers: ((taken: boolean) => void)[] = []
    const { get, traced } = await kinopeer([], { started: () => 412, memory: () => ({ rss: 1, heapUsed: 1 }) }, () => new Promise<boolean>((resolve) => answers.push(resolve)))
    // A page load's calls at once: both close before Sentry answers for the first.
    await (await get('/api/settings')).reported
    await (await get('/qbt/api/v2/sync/maindata')).reported
    answers[1](true)
    answers[0](false)
    await (await get('/api/settings')).reported
    answers[2](true)
    await (await get('/api/settings')).reported
    expect(traced.map((request) => request.measurements!['server.start'])).toEqual([412, undefined, 412, undefined])
  })

  it('sends the transaction without the memory, and answers the request, when Node can’t read it', async () => {
    const { get, traced } = await kinopeer([], {
      started: () => 412,
      memory: () => {
        throw new Error('EMFILE: too many open files, uv_resident_set_memory')
      },
    })
    await (await get('/api/settings')).reported
    expect(traced).toHaveLength(1)
    expect(traced[0]).toMatchObject({ status: 'internal_error', measurements: { 'server.start': 412 } })
    expect(traced[0].measurements).not.toHaveProperty('memory.rss')
    expect(traced[0].measurements).not.toHaveProperty('memory.heap_used')
  })

  it('reads Node’s own memory by default', async () => {
    const { get, traced } = await kinopeer([])
    await (await get('/api/settings')).reported
    expect(traced[0].measurements).toMatchObject({ 'memory.rss': expect.any(Number), 'memory.heap_used': expect.any(Number) })
    expect(traced[0].measurements!['memory.rss']).toBeGreaterThan(traced[0].measurements!['memory.heap_used']!)
  })

})
