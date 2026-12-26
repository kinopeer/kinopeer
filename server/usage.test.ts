import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { TelemetryConsent } from '../src/api/settings/types.ts'
import type { HeartbeatFacts } from '../src/logic/heartbeat.ts'
import type { ServerSettings } from '../src/api/settings/types.ts'
import { USER_AGENT } from './tmdb.ts'
import { VERSION } from './version.ts'
import { HEARTBEAT_CHECK_MS, SHOWN_HEARTBEAT_PATH } from '../src/logic/heartbeat.ts'
import { FLARESOLVERR_TIMEOUT_MS } from '../src/releases/prowlarrResults.ts'
import { closeServers, serve } from './test/fakes.ts'
import {
  HEARTBEAT_FIRST_MS,
  heartbeatMiddleware,
  serverHeartbeat,
  SERVER_BATCH_URL,
  qbittorrentVersion,
  readHeartbeatFacts,
  torrentCount,
} from './usage.ts'

const INSTALL_ID = '6f1c1c0e-2b1a-4c55-9a43-0d3a3f0b9e11'
const ON: TelemetryConsent = { errors: true, usage: true, installId: INSTALL_ID }
const FACTS: HeartbeatFacts = { installMethod: 'umbrel', qbittorrentVersion: '5.1.2', torrents: 42 }
const DAY = 24 * 60 * 60_000
/** When the jobs start in these tests: midnight UTC, so the first check comes ten minutes into a UTC day. */
const START = Date.UTC(2026, 11, 6)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
})

afterEach(() => {
  vi.useRealTimers()
})

function setup(initial: TelemetryConsent | undefined = ON, facts: () => Promise<HeartbeatFacts> = async () => FACTS, apiKey = 'phc_test') {
  let consent: TelemetryConsent | undefined = initial
  const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
  const read = vi.fn(facts)
  const stop = serverHeartbeat({ consent: () => consent, facts: read, apiKey, fetch: send }).start()
  onTestFinished(stop)
  const events = () => send.mock.calls.flatMap(([, init]) => JSON.parse(String(init?.body)).batch as { event: string; distinct_id: string; properties: Record<string, unknown> }[])
  return { send, read, stop, events, setConsent: (next: TelemetryConsent | undefined) => (consent = next) }
}

describe('serverHeartbeat: its checks', () => {
  it('sends the heartbeat to PostHog EU once the first check comes, as Kinopeer under the install ID', async () => {
    const { send, events } = setup()
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS - 1)
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(send).toHaveBeenCalledTimes(1)
    const [url, init] = send.mock.calls[0]
    expect(url).toBe(SERVER_BATCH_URL)
    const headers = new Headers(init?.headers)
    expect(headers.get('User-Agent')).toBe(USER_AGENT)
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(events()).toEqual([
      expect.objectContaining({
        event: 'heartbeat',
        distinct_id: INSTALL_ID,
        properties: { install_method: 'umbrel', qbittorrent_version: '5.1.2', torrents: '11-100', version: VERSION, build: 'server', $process_person_profile: false },
      }),
    ])
  })

  it('sends one a UTC day, checking every hour: none more that day, and the first check past midnight UTC sends', async () => {
    const { send, read } = setup()
    // The first check, ten minutes into the day, sends; the last one of that day, at 23:10, doesn't.
    await vi.advanceTimersByTimeAsync(DAY - HEARTBEAT_CHECK_MS + HEARTBEAT_FIRST_MS)
    expect(send).toHaveBeenCalledTimes(1)
    // A check that isn't due reads nothing either.
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('sends at the first check of a new UTC day less than a day after the last, so a server that slept through the hour of the last one still counts that day', async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 6, 20) - HEARTBEAT_FIRST_MS)
    const { send, events } = setup()
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS)
    expect(send).toHaveBeenCalledTimes(1)
    // The machine sleeps without a restart: its clock moves on, the timers don't, and it wakes on the next UTC day at 08:00.
    vi.setSystemTime(Date.UTC(2026, 11, 7, 8))
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    expect(send).toHaveBeenCalledTimes(2)
    expect(events()[1]).toEqual(expect.objectContaining({ timestamp: new Date(Date.UTC(2026, 11, 7, 9)).toISOString() }))
  })

  it('counts the day the heartbeat is dated, so one whose facts come past midnight UTC is that day\'s', async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 6, 23, 59, 59, 500) - HEARTBEAT_FIRST_MS)
    const { send, read, events } = setup(ON, () => new Promise((resolve) => setTimeout(() => resolve(FACTS), 1_000)))
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS + 1_000)
    expect(send).toHaveBeenCalledTimes(1)
    expect(events()[0]).toEqual(expect.objectContaining({ timestamp: new Date(Date.UTC(2026, 11, 7, 0, 0, 0, 500)).toISOString() }))
    // The next check, at 00:59:59.5 on the day the heartbeat is dated, reads and sends none.
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    expect(read).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends again when the clock is set back to an earlier UTC day, rather than holding the heartbeat back', async () => {
    const { send } = setup()
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS)
    vi.setSystemTime(START - DAY)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('sends nothing while usage statistics are off or not known, and sends at the check after they may be', async () => {
    const { send, read, setConsent } = setup({ ...ON, usage: false })
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS)
    setConsent(undefined)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    expect(read).not.toHaveBeenCalled()
    setConsent(ON)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the switch turns off while the facts are read, and sends once it is on again', async () => {
    let answer: (facts: HeartbeatFacts) => void = () => {}
    const first = new Promise<HeartbeatFacts>((resolve) => (answer = resolve))
    let reads = 0
    const { send, setConsent } = setup(ON, () => (reads++ === 0 ? first : Promise.resolve(FACTS)))
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS)
    setConsent({ ...ON, usage: false })
    answer(FACTS)
    await vi.advanceTimersByTimeAsync(0)
    expect(send).not.toHaveBeenCalled()
    // Not counted as the day's: turned on again, the next check sends.
    setConsent(ON)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends under one ID of the run where the server keeps no install ID', async () => {
    const { events } = setup({ ...ON, installId: null })
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS)
    expect(events()[0].distinct_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('sends nothing without a project key', async () => {
    const { send, read } = setup(ON, async () => FACTS, '')
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS + HEARTBEAT_CHECK_MS)
    expect(read).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('says so in the log when the facts fail, and tries again at the next check', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let fail = true
    const { send } = setup(ON, async () => {
      if (fail) throw new Error('settings.json')
      return FACTS
    })
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS)
    expect(send).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledOnce()
    fail = false
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('starts no second read while one is on its way', async () => {
    const { read } = setup(ON, () => new Promise<HeartbeatFacts>(() => {}))
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS + 2 * HEARTBEAT_CHECK_MS)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('sends nothing once stopped, not even for a read that answers after', async () => {
    let answer: (facts: HeartbeatFacts) => void = () => {}
    const { send, read, stop } = setup(ON, () => new Promise((resolve) => (answer = resolve)))
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS)
    stop()
    answer(FACTS)
    await vi.advanceTimersByTimeAsync(DAY)
    expect(send).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('checks nothing once stopped before the first check', async () => {
    const { read, stop } = setup()
    stop()
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS + HEARTBEAT_CHECK_MS)
    expect(read).not.toHaveBeenCalled()
  })
})

describe('serverHeartbeat: what Settings shows (#652)', () => {
  function heartbeat(initial: TelemetryConsent | undefined = ON, apiKey = 'phc_test', silent = false) {
    let consent: TelemetryConsent | undefined = initial
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
    const read = vi.fn(async () => FACTS)
    const made = serverHeartbeat({ consent: () => consent, facts: read, apiKey, fetch: send, silent })
    const sentBody = () => JSON.parse(String(send.mock.calls.at(-1)?.[1]?.body)).batch.at(-1)
    return { made, send, read, sentBody, setConsent: (next: TelemetryConsent | undefined) => (consent = next) }
  }

  it('shows one made now from the facts before any went, as it would go, and sends nothing for it', async () => {
    const { made, send } = heartbeat({ ...ON, usage: false })
    expect(await made.shown()).toEqual({
      event: {
        event: 'heartbeat',
        distinct_id: INSTALL_ID,
        timestamp: expect.any(String),
        properties: { install_method: 'umbrel', qbittorrent_version: '5.1.2', torrents: '11-100', version: VERSION, build: 'server', $process_person_profile: false },
      },
    })
    expect(send).not.toHaveBeenCalled()
  })

  it('reads the facts once for the openings that ask while that read is on its way, and afresh after', async () => {
    const { made, read } = heartbeat({ ...ON, usage: false })
    let answer: (facts: HeartbeatFacts) => void = () => {}
    read.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const first = made.shown()
    const second = made.shown()
    answer(FACTS)
    expect(await first).toEqual(await second)
    expect(read).toHaveBeenCalledTimes(1)
    await made.shown()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('shows the one sent, as it was sent, once one went, reading no facts for it', async () => {
    const { made, read, sentBody } = heartbeat()
    onTestFinished(made.start())
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS)
    expect(read).toHaveBeenCalledTimes(1)
    expect(await made.shown()).toEqual({ event: sentBody(), sentAt: new Date().toISOString() })
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('shows the last one sent after the switch went off, since that one went', async () => {
    const { made, setConsent, sentBody } = heartbeat()
    onTestFinished(made.start())
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS)
    setConsent({ ...ON, usage: false })
    expect(await made.shown()).toEqual({ event: sentBody(), sentAt: expect.any(String) })
  })

  it.each<[string, string, boolean]>([
    ['without a project key', '', false],
    ["in a build that isn't official", 'phc_test', true],
  ])('starts no checks %s, and shows none as going, reading no facts', async (_, apiKey, silent) => {
    const { made, send, read } = heartbeat(ON, apiKey, silent)
    onTestFinished(made.start())
    await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_MS)
    expect(send).not.toHaveBeenCalled()
    expect(await made.shown()).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
  })
})

describe('heartbeatMiddleware', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })
  afterEach(() => closeServers())

  const shown = { event: { event: 'heartbeat', distinct_id: INSTALL_ID, timestamp: '2026-12-06T10:00:00.000Z', properties: { install_method: 'docker' } }, sentAt: '2026-12-06T10:00:05.000Z' }

  it('answers GET with the heartbeat as Settings shows it, not kept by a cache', async () => {
    const app = await serve(heartbeatMiddleware({ shown: async () => shown }))
    const response = await fetch(`${app}${SHOWN_HEARTBEAT_PATH}`)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual(shown)
  })

  it('answers null where none goes', async () => {
    const app = await serve(heartbeatMiddleware({ shown: async () => undefined }))
    expect(await (await fetch(`${app}${SHOWN_HEARTBEAT_PATH}`)).json()).toBeNull()
  })

  it('refuses another method, and leaves other paths to the next route', async () => {
    const app = await serve(heartbeatMiddleware({ shown: async () => shown }))
    expect((await fetch(`${app}${SHOWN_HEARTBEAT_PATH}`, { method: 'POST' })).status).toBe(405)
    expect(await (await fetch(`${app}/api/telemetry`)).text()).toBe('fallback')
  })

  it('answers 500 when the heartbeat could not be made, and says why in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const app = await serve(heartbeatMiddleware({ shown: async () => Promise.reject(new Error('no settings')) }))
    const response = await fetch(`${app}${SHOWN_HEARTBEAT_PATH}`)
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'unknown' })
    expect(warn).toHaveBeenCalled()
  })
})

describe('qbittorrentVersion', () => {
  it("reads qBittorrent's version through the server's session", async () => {
    const get = vi.fn(async () => new Response('v5.1.2\n'))
    const signal = new AbortController().signal
    await expect(qbittorrentVersion(get, signal)).resolves.toBe('5.1.2')
    // Only a leading "v": a suffix's own stays (round 1).
    await expect(qbittorrentVersion(async () => new Response('5.2.0-dev'))).resolves.toBe('5.2.0-dev')
    expect(get).toHaveBeenCalledWith('/api/v2/app/version', signal)
  })

  it('gives nothing when qBittorrent refuses', async () => {
    await expect(qbittorrentVersion(async () => new Response('Forbidden', { status: 403 }))).resolves.toBeUndefined()
  })
})

describe('torrentCount', () => {
  it('counts the torrents qBittorrent lists', async () => {
    const get = vi.fn(async () => Response.json([{ hash: 'a' }, { hash: 'b' }]))
    const signal = new AbortController().signal
    await expect(torrentCount(get, signal)).resolves.toBe(2)
    expect(get).toHaveBeenCalledWith('/api/v2/torrents/info', signal)
  })

  it('leaves out the torrents the page adds for a moment', async () => {
    const torrents = [{ hash: 'a', tags: 'mine' }, { hash: 't', tags: 'mine, kinopeer:temporary' }, { hash: 'b', tags: '' }]
    await expect(torrentCount(async () => Response.json(torrents))).resolves.toBe(2)
  })

  it('gives nothing when qBittorrent refuses or answers something else', async () => {
    await expect(torrentCount(async () => new Response('Forbidden', { status: 403 }))).resolves.toBeUndefined()
    await expect(torrentCount(async () => Response.json({ torrents: [] }))).resolves.toBeUndefined()
    await expect(torrentCount(async () => Response.json('Ok.'))).resolves.toBeUndefined()
  })
})

describe('readHeartbeatFacts', () => {
  const SETTINGS: ServerSettings = {
    tmdb: { configured: true, source: 'shared', fallback: null },
    prowlarr: { configured: true, source: 'saved', serverKey: true, address: { source: 'saved', url: 'http://prowlarr.test' } },
    qbittorrent: { configured: true, source: 'saved', address: { source: 'saved', url: 'http://qbittorrent.test' } },
    downloads: null,
  }
  const qbittorrent = async (path: string) => (path === '/api/v2/app/version' ? new Response('v5.1.2') : Response.json([{ hash: 'a' }]))
  /**
   * Prowlarr at http://prowlarr.test, taking the key `k`, with two indexers, one enabled and needing
   * FlareSolverr without its tag, which Prowlarr holds off for another minute, and a FlareSolverr
   * proxy; `extra` answers the proxies' and statuses' paths in their place.
   */
  function prowlarrAnswers(status = 200, extra: Record<string, (init?: RequestInit) => Response | Promise<Response>> = {}) {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      if (new Headers(init?.headers).get('X-Api-Key') !== 'k') return new Response(null, { status: 401 })
      const path = new URL(String(url)).pathname
      if (extra[path]) return extra[path](init)
      if (path === '/api/v1/system/status') return Response.json({ version: '1.30.2.4939' }, { status })
      if (path === '/api/v1/indexerproxy') return Response.json([{ implementation: 'FlareSolverr', tags: [1] }], { status })
      if (path === '/api/v1/indexerstatus') return Response.json([{ indexerId: 1, disabledTill: new Date(Date.now() + 60_000).toISOString() }], { status })
      return Response.json([{ id: 1, enable: true, tags: [], fields: [{ name: 'info_flaresolverr' }] }, { id: 2, enable: false }], { status })
    })
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  it("reads the settings, qBittorrent's version and torrents, and Prowlarr's status with what it says of FlareSolverr", async () => {
    prowlarrAnswers()
    const facts = await readHeartbeatFacts({ installMethod: 'compose', settings: async () => SETTINGS, qbittorrent, prowlarr: async () => ({ base: 'http://prowlarr.test', apiKey: 'k' }) })
    expect(facts).toEqual({
      installMethod: 'compose',
      settings: SETTINGS,
      qbittorrentVersion: '5.1.2',
      torrents: 1,
      prowlarr: { version: '1.30.2.4939', indexers: 1, flaresolverr: { proxy: true, needing: 1, untagged: 1, untaggedOnHold: 1 } },
    })
    // The extra reads' own deadline is cleared once they're read, not left to fire.
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ['proxies', '/api/v1/indexerproxy', () => new Response(null, { status: 500 })],
    ['indexer statuses', '/api/v1/indexerstatus', () => new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } })],
    ['proxies, as no list,', '/api/v1/indexerproxy', () => Response.json({ message: 'NotFound' })],
    ['indexer statuses, refused with a list,', '/api/v1/indexerstatus', () => Response.json([], { status: 500 })],
  ])("leaves FlareSolverr out, and keeps Prowlarr's version and indexers, when its %s aren't read", async (_, path, answer) => {
    prowlarrAnswers(200, { [path]: answer })
    const facts = await readHeartbeatFacts({ installMethod: 'compose', settings: async () => SETTINGS, qbittorrent, prowlarr: async () => ({ base: 'http://prowlarr.test', apiKey: 'k' }) })
    expect(facts.prowlarr).toEqual({ version: '1.30.2.4939', indexers: 1 })
  })

  it("leaves FlareSolverr out, and keeps Prowlarr's version and indexers, when its proxies hang past their own time", async () => {
    const fetch = prowlarrAnswers(200, {
      // As fetch does: no answer, until the request is given up.
      '/api/v1/indexerproxy': (init) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
    })
    const facts = readHeartbeatFacts({ installMethod: 'compose', settings: async () => SETTINGS, qbittorrent, prowlarr: async () => ({ base: 'http://prowlarr.test', apiKey: 'k' }) })
    await vi.advanceTimersByTimeAsync(FLARESOLVERR_TIMEOUT_MS)
    await expect(facts).resolves.toMatchObject({ prowlarr: { version: '1.30.2.4939', indexers: 1 } })
    expect((await facts).prowlarr).not.toHaveProperty('flaresolverr')
    // Given up, not left open.
    const proxyCall = fetch.mock.calls.find(([url]) => String(url).endsWith('/api/v1/indexerproxy'))
    expect(proxyCall?.[1]?.signal?.aborted).toBe(true)
  })

  it("gives up Prowlarr's requests with the fact, however long its address and key took to read (#757)", async () => {
    const fetch = prowlarrAnswers(200, {
      '/api/v1/system/status': (init) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
    })
    const facts = readHeartbeatFacts({
      installMethod: 'compose',
      settings: async () => SETTINGS,
      qbittorrent,
      // config.xml read slowly.
      prowlarr: () => new Promise((resolve) => setTimeout(resolve, 60, { base: 'http://prowlarr.test', apiKey: 'k' })),
      timeoutMs: 100,
    })
    await vi.advanceTimersByTimeAsync(99)
    const statusCall = fetch.mock.calls.find(([url]) => String(url).endsWith('/api/v1/system/status'))
    expect(statusCall?.[1]?.signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(facts).resolves.toMatchObject({ prowlarr: undefined })
    expect(statusCall?.[1]?.signal?.reason?.name).toBe('TimeoutError')
  })

  it('asks for the proxies and statuses only once the key is taken', async () => {
    const fetch = prowlarrAnswers()
    await readHeartbeatFacts({ installMethod: 'compose', settings: async () => SETTINGS, qbittorrent, prowlarr: async () => ({ base: 'http://prowlarr.test', apiKey: 'wrong' }) })
    expect(fetch.mock.calls.map(([url]) => new URL(String(url)).pathname).sort()).toEqual(['/api/v1/indexer', '/api/v1/system/status'])
  })

  it("leaves FlareSolverr out, and keeps the rest, when Prowlarr's proxies don't answer at all", async () => {
    prowlarrAnswers(200, {
      '/api/v1/indexerproxy': () => {
        throw new TypeError('fetch failed')
      },
    })
    const facts = await readHeartbeatFacts({ installMethod: 'compose', settings: async () => SETTINGS, qbittorrent, prowlarr: async () => ({ base: 'http://prowlarr.test', apiKey: 'k' }) })
    expect(facts.prowlarr).toEqual({ version: '1.30.2.4939', indexers: 1 })
  })

  it("asks Prowlarr nothing while its address or key is missing", async () => {
    const fetch = prowlarrAnswers()
    const facts = await readHeartbeatFacts({ installMethod: 'docker', settings: async () => SETTINGS, qbittorrent, prowlarr: async () => undefined })
    expect(facts.prowlarr).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['refuses the key', 'wrong', 200],
    ['answers an error', 'k', 500],
  ])('leaves Prowlarr out when it %s', async (_, apiKey, status) => {
    prowlarrAnswers(status)
    const facts = await readHeartbeatFacts({ installMethod: 'docker', settings: async () => SETTINGS, qbittorrent, prowlarr: async () => ({ base: 'http://prowlarr.test', apiKey }) })
    expect(facts.prowlarr).toBeUndefined()
  })

  it('leaves out each fact that fails or is late, and keeps the rest', async () => {
    const facts = readHeartbeatFacts({
      installMethod: 'docker',
      settings: () => Promise.reject(new Error('settings.json')),
      qbittorrent: (path) => (path === '/api/v2/app/version' ? new Promise<Response>(() => {}) : Promise.resolve(Response.json([]))),
      prowlarr: async () => undefined,
      timeoutMs: 100,
    })
    await vi.advanceTimersByTimeAsync(100)
    await expect(facts).resolves.toEqual({ installMethod: 'docker', settings: undefined, qbittorrentVersion: undefined, torrents: 0, prowlarr: undefined })
  })

  it("gives up qBittorrent's requests with the facts it leaves out for time (#757)", async () => {
    const signals = new Map<string, AbortSignal | undefined>()
    const facts = readHeartbeatFacts({
      installMethod: 'docker',
      settings: async () => SETTINGS,
      qbittorrent: (path, signal) => {
        signals.set(path, signal)
        return new Promise<Response>(() => {})
      },
      prowlarr: async () => undefined,
      timeoutMs: 100,
    })
    await vi.advanceTimersByTimeAsync(99)
    expect([...signals.keys()].sort()).toEqual(['/api/v2/app/version', '/api/v2/torrents/info'])
    expect([...signals.values()].map((signal) => signal?.aborted)).toEqual([false, false])
    await vi.advanceTimersByTimeAsync(1)
    await expect(facts).resolves.toMatchObject({ qbittorrentVersion: undefined, torrents: undefined })
    expect([...signals.values()].map((signal) => signal?.reason?.name)).toEqual(['TimeoutError', 'TimeoutError'])
  })
})
