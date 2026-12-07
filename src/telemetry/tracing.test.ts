import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pageOf } from '../logic/errorReports'
import { IDLE_MS, MAX_MS, type SentryTransaction } from '../logic/tracing'
import { TELEMETRY_PROJECTS } from '../test/fixtures'
import { startTracing, type TracingDeps } from './tracing'

const TRACE_HEADER = /^[0-9a-f]{32}-[0-9a-f]{16}-1$/

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** A tracer over a fake `fetch` that answers `answer`, with the transactions it sent and the clock. */
function setup(deps: Partial<TracingDeps> = {}, answer: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = async () => new Response('{}')) {
  const fetch = vi.fn(answer)
  const target = { fetch: fetch as typeof globalThis.fetch }
  const sent: SentryTransaction[] = []
  let clock = 1_000_000
  const tracer = startTracing({
    build: 'app',
    version: '1.3.0',
    dsn: TELEMETRY_PROJECTS.sentryDsn,
    consent: () => ({ errors: true, installId: 'install-1' }),
    page: pageOf('http://192.168.1.10:3000/', false),
    services: { relay: '/relay' },
    send: ([, [[, event]]]) => void sent.push(event),
    target,
    random: () => 0,
    now: () => clock,
    opened: 900_000,
    ...deps,
  })
  const tick = async (ms: number) => {
    clock += ms
    await vi.advanceTimersByTimeAsync(ms)
  }
  return { tracer, target, fetch, sent, tick }
}

describe('startTracing', () => {
  it('sends the first screen as the page load, from when the page opened, with a span for each call, by its route template', async () => {
    const { tracer, target, sent, tick } = setup()
    tracer.screen('/title/movie/9876543210')
    await target.fetch('/tmdb/movie/9876543210?language=ru')
    await target.fetch('/qbt/api/v2/torrents/add', { method: 'post' })
    await tick(IDLE_MS)
    expect(sent).toHaveLength(1)
    // Sent once: staying on the screen past MAX_MS sends nothing more.
    await tick(MAX_MS)
    expect(sent).toHaveLength(1)
    const [event] = sent
    // It ends as its last call did, not IDLE_MS later, as Sentry's own idle spans are trimmed.
    expect(event).toMatchObject({ transaction: '/title/:type/:id', start_timestamp: 900, timestamp: 1000, contexts: { trace: { op: 'pageload', status: 'ok' } }, tags: { build: 'app' }, user: { id: 'install-1' } })
    expect(event.spans.map(({ description, status, tags, data }) => ({ description, status, tags, data }))).toEqual([
      { description: 'GET /tmdb/movie/:id', status: 'ok', tags: { link: 'kinopeer' }, data: { 'http.response.status_code': 200 } },
      { description: 'POST /qbt/api/v2/torrents/add', status: 'ok', tags: { link: 'kinopeer' }, data: { 'http.response.status_code': 200 } },
    ])
    expect(JSON.stringify(event)).not.toMatch(/9876543210|language|192\.168/)
  })

  it('sends another path as a navigation from when it was opened, and ends the screen before it', async () => {
    const { tracer, target, sent, tick } = setup()
    tracer.screen('/')
    await target.fetch('/qbt/api/v2/sync/maindata')
    await tick(100)
    tracer.screen('/settings')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ transaction: '/', contexts: { trace: { op: 'pageload' } } })
    await tick(IDLE_MS)
    // With no call, it ends when it went idle.
    expect(sent[1]).toMatchObject({ transaction: '/settings', start_timestamp: 1000.1, timestamp: 1001.1, contexts: { trace: { op: 'navigation' } }, spans: [] })
  })

  it('starts nothing again for the same path', async () => {
    const { tracer, sent, tick } = setup()
    tracer.screen('/')
    tracer.screen('/')
    await tick(IDLE_MS)
    expect(sent).toHaveLength(1)
  })

  it('carries the trace to Kinopeer’s server on a traced call, its span the server’s parent, keeping the call’s headers', async () => {
    const { tracer, target, fetch, sent, tick } = setup()
    tracer.screen('/')
    await target.fetch('/qbt/api/v2/torrents/info', { headers: { 'X-Kinopeer': '1' } })
    await tick(IDLE_MS)
    const headers = new Headers(fetch.mock.calls[0][1]?.headers)
    expect(headers.get('X-Kinopeer')).toBe('1')
    expect(headers.get('sentry-trace')).toBe(`${sent[0].contexts.trace.trace_id}-${sent[0].spans[0].span_id}-1`)
    expect(headers.get('sentry-trace')).toMatch(TRACE_HEADER)
  })

  it('carries a Request’s own method and headers', async () => {
    const { tracer, target, fetch, sent, tick } = setup()
    tracer.screen('/')
    await target.fetch(new Request('http://192.168.1.10:3000/api/settings', { method: 'PUT', headers: { 'X-Kinopeer': '1' } }))
    await tick(IDLE_MS)
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('X-Kinopeer')).toBe('1')
    expect(sent[0].spans[0].description).toBe('PUT /api/settings')
  })

  it('sends no trace header in the WebUI build, whose calls go to qBittorrent, Prowlarr and TMDB themselves', async () => {
    const { tracer, target, fetch, sent, tick } = setup({ build: 'webui', page: pageOf('http://192.168.1.10:8080/', true), services: { relay: 'https://relay.kinopeer.test/relay' } })
    tracer.screen('/')
    await target.fetch('http://192.168.1.10:8080/api/v2/torrents/info')
    await tick(IDLE_MS)
    expect(new Headers(fetch.mock.calls[0][1]?.headers).has('sentry-trace')).toBe(false)
    expect(sent[0]).toMatchObject({ tags: { build: 'webui' }, spans: [{ description: 'GET /api/v2/torrents/info', tags: { link: 'qbittorrent' } }] })
  })

  it('leaves a call no span is for as it is: the relay’s, another origin’s, or one while no screen is traced', async () => {
    const { tracer, target, fetch, sent, tick } = setup()
    await target.fetch('/api/settings')
    tracer.screen('/')
    await target.fetch('/relay/sentry', { method: 'POST' })
    await target.fetch('https://example.com/x')
    await tick(IDLE_MS)
    expect(fetch.mock.calls.map(([, init]) => init)).toEqual([undefined, { method: 'POST' }, undefined])
    expect(sent[0].spans).toEqual([])
  })

  it('names why a call got no answer, and passes its throw on', async () => {
    const failures = [new TypeError('Failed to fetch'), new DOMException('aborted', 'AbortError'), new DOMException('late', 'TimeoutError')]
    const { tracer, target, sent, tick } = setup({}, async () => Promise.reject(failures.shift()))
    tracer.screen('/')
    for (const path of ['/a', '/b', '/c']) await expect(target.fetch(path)).rejects.toBeTruthy()
    await tick(IDLE_MS)
    expect(sent[0].spans.map(({ status, tags }) => ({ status, tags }))).toEqual([
      { status: 'unavailable', tags: { link: 'kinopeer', failure: 'other' } },
      { status: 'cancelled', tags: { link: 'kinopeer', failure: 'cancelled' } },
      { status: 'deadline_exceeded', tags: { link: 'kinopeer', failure: 'timeout' } },
    ])
  })

  it('waits for open calls before it goes idle, and ends a screen that never does after MAX_MS, without the calls still open', async () => {
    const { tracer, target, sent, tick } = setup({}, (input) => (String(input) === '/slow' ? new Promise(() => {}) : Promise.resolve(new Response('{}'))))
    tracer.screen('/')
    void target.fetch('/slow')
    await target.fetch('/fast')
    await tick(IDLE_MS * 2)
    expect(sent).toHaveLength(0)
    await tick(MAX_MS)
    expect(sent).toHaveLength(1)
    expect(sent[0].spans.map(({ description }) => description)).toEqual(['GET /fast'])
    // A page load from when the page opened (900): bounded at MAX_MS from there (910) or its kept call's end if later.
    expect(sent[0]).toMatchObject({ start_timestamp: 900, timestamp: 1000 })
  })

  it('samples TRACES_SAMPLE_RATE of the screens: one not sampled gets no spans or header', async () => {
    const { tracer, target, fetch, sent, tick } = setup({ random: () => 0.1 })
    tracer.screen('/')
    await target.fetch('/api/settings')
    await tick(MAX_MS)
    expect(fetch.mock.calls[0][1]).toBeUndefined()
    expect(sent).toHaveLength(0)
  })

  it.each([
    ['with error reports off', { consent: () => ({ errors: false }) }],
    ['while the switch isn’t known', { consent: () => undefined }],
  ])('sends nothing %s, read as the screen ends', async (_, deps) => {
    const { tracer, sent, tick } = setup(deps)
    tracer.screen('/')
    await tick(IDLE_MS)
    expect(sent).toHaveLength(0)
  })

  it('goes without a user without an install ID', async () => {
    const { tracer, sent, tick } = setup({ consent: () => ({ errors: true, installId: null }) })
    tracer.screen('/')
    await tick(IDLE_MS)
    expect(sent[0]).not.toHaveProperty('user')
  })

  it('sends from a page on plain HTTP, which has no crypto.randomUUID', async () => {
    const { tracer, sent, tick } = setup()
    vi.stubGlobal('crypto', { getRandomValues: (array: Uint8Array) => array.fill(7) })
    tracer.screen('/')
    await tick(IDLE_MS)
    expect(sent).toHaveLength(1)
    expect(sent[0].event_id).toMatch(/^[0-9a-f]{32}$/)
  })

  it('lets a call through as the page sent it when its span can’t be made', async () => {
    const { tracer, target, fetch } = setup({ now: () => { throw new Error('clock') } })
    tracer.screen('/')
    const init = { headers: { 'X-Kinopeer': '1' } }
    await expect(target.fetch('/api/settings', init)).resolves.toBeInstanceOf(Response)
    expect(fetch.mock.calls[0][1]).toBe(init)
  })

  it('answers a call as fetch did when its span can’t be ended', async () => {
    let clock = 0
    const { tracer, target } = setup({ now: () => (clock++ ? (() => { throw new Error('clock') })() : 0) })
    tracer.screen('/')
    await expect(target.fetch('/api/settings')).resolves.toBeInstanceOf(Response)
    await expect(target.fetch('/fails-later')).resolves.toBeInstanceOf(Response)
  })

  it('drops a transaction it can’t build or send, without a throw or an unhandled rejection', async () => {
    const { tracer, tick } = setup({ send: () => Promise.reject(new Error('offline')) })
    tracer.screen('/')
    await tick(IDLE_MS)
    const throwing = setup({ consent: () => { throw new Error('consent') } })
    throwing.tracer.screen('/')
    expect(() => throwing.tracer.screen('/settings')).not.toThrow()
  })

  it('ends a screen only by its own timers, not those of the screen before it', async () => {
    const { tracer, target, sent, tick } = setup({}, (input) => (String(input) === '/slow' ? new Promise(() => {}) : Promise.resolve(new Response('{}'))))
    tracer.screen('/')
    await tick(100)
    tracer.screen('/settings')
    void target.fetch('/slow')
    await tick(MAX_MS - 50)
    expect(sent.map(({ transaction }) => transaction)).toEqual(['/'])
    await tick(100)
    expect(sent.map(({ transaction }) => transaction)).toEqual(['/', '/settings'])
  })

  it('leaves the next screen to its own end when a call of the screen before it ends late', async () => {
    const answers: Record<string, number> = { '/slow': 2000, '/later': 3000 }
    const { tracer, target, sent, tick } = setup({}, (input) => new Promise((resolve) => setTimeout(() => resolve(new Response('{}')), answers[String(input)])))
    tracer.screen('/')
    void target.fetch('/slow')
    await tick(500)
    tracer.screen('/settings')
    void target.fetch('/later')
    await tick(1500 + IDLE_MS)
    expect(sent.map(({ transaction }) => transaction)).toEqual(['/'])
    await tick(1000 + IDLE_MS)
    expect(sent.map(({ transaction, spans }) => [transaction, spans.map(({ description }) => description)])).toEqual([
      ['/', []],
      ['/settings', ['GET /later']],
    ])
  })

  it('ends a screen as its latest call ended once none is open, and when it ended while one still is', async () => {
    const answers: Record<string, number> = { '/a': 700, '/b': 300 }
    const { tracer, target, sent, tick } = setup({}, (input) => new Promise((resolve) => setTimeout(() => resolve(new Response('{}')), answers[String(input)] ?? 1e9)))
    // In steps at the answers, since the test's clock moves before its timers do.
    // Idle: as the call that ended last did, though one started after it ended sooner.
    tracer.screen('/')
    void target.fetch('/a')
    void target.fetch('/b')
    for (const ms of [300, 400, IDLE_MS]) await tick(ms)
    // The final timer, a call still open, started after the last answer: when it ended, so the hang shows.
    tracer.screen('/settings')
    void target.fetch('/b')
    for (const ms of [300, 100]) await tick(ms)
    void target.fetch('/never')
    await tick(MAX_MS - 400)
    // A move with none open: as its last call did.
    tracer.screen('/search')
    void target.fetch('/b')
    for (const ms of [300, 100]) await tick(ms)
    tracer.screen('/')
    expect(sent.map(({ transaction, timestamp, spans }) => [transaction, timestamp, spans.length])).toEqual([
      ['/', 1000.7, 2],
      ['/settings', 1011.7, 1],
      ['/search', 1012, 1],
    ])
  })

  it('ends a screen with a call still open by MAX_MS after it started, however late its timer fired', async () => {
    let clock = 1_000_000
    const { tracer, target, sent } = setup({ now: () => clock, opened: clock }, (input) => (String(input) === '/never' ? new Promise(() => {}) : Promise.resolve(new Response('{}'))))
    tracer.screen('/settings')
    await target.fetch('/a')
    void target.fetch('/never')
    // The page frozen meanwhile (a locked phone): its final timer fires an hour late by the page's clock.
    clock += 3_600_000
    await vi.advanceTimersByTimeAsync(MAX_MS)
    expect(sent.map(({ transaction, start_timestamp, timestamp }) => [transaction, start_timestamp, timestamp])).toEqual([['/settings', 1000, 1010]])
  })

  it('goes idle IDLE_MS after the last of calls that ran together ended', async () => {
    const answers: Record<string, number> = { '/a': 100, '/b': 700 }
    const { tracer, target, sent, tick } = setup({}, (input) => new Promise((resolve) => setTimeout(() => resolve(new Response('{}')), answers[String(input)])))
    tracer.screen('/')
    void target.fetch('/a')
    void target.fetch('/b')
    await tick(700 + IDLE_MS - 50)
    expect(sent).toHaveLength(0)
    await tick(100)
    expect(sent).toHaveLength(1)
  })

  it.each([
    ['a string', 'offline'],
    ['null', null],
  ])('passes on a rejection with %s as it came, its span failed as other', async (_, reason) => {
    const { tracer, target, sent, tick } = setup({}, () => Promise.reject(reason))
    tracer.screen('/')
    await expect(target.fetch('/a')).rejects.toBe(reason)
    await tick(IDLE_MS)
    expect(sent[0].spans[0].tags).toEqual({ link: 'kinopeer', failure: 'other' })
  })
})

describe('speed metrics', () => {
  // The page load runs from 900,000 to its call's end at 1,000,000 and goes idle at 1,001,000; the
  // navigation after it from 1,001,000 to 1,001,000, idle at 1,002,000.
  const entries = {
    shifts: [
      { at: 950_000, value: 0.12, input: false },
      // Its last answer's render, after the call ended.
      { at: 1_000_030, value: 0.2, input: false },
      // The navigation's.
      { at: 1_001_500, value: 0.5, input: false },
    ],
    interactions: [
      { at: 960_000, duration: 180 },
      { at: 1_001_400, duration: 400 },
    ],
    // The content's paint, after the last answer; then one in the navigation, which isn't a page load.
    paints: [920_000, 1_000_030, 1_001_500],
  }

  it('gives the page load its Web Vitals as it ends, up to when it went idle: its last answer’s paint and shift included', async () => {
    const read = vi.fn(() => entries)
    const { tracer, target, sent, tick } = setup({ vitals: { read } })
    tracer.screen('/')
    await target.fetch('/qbt/api/v2/sync/maindata')
    expect(read).not.toHaveBeenCalled()
    await tick(IDLE_MS)
    expect(read).toHaveBeenCalledTimes(1)
    // The duration ends with the call, as #645 has it.
    expect(sent[0]).toMatchObject({ start_timestamp: 900, timestamp: 1000 })
    expect(sent[0].measurements).toEqual({ lcp: { value: 100_030, unit: 'millisecond' }, cls: { value: 0.2, unit: '' }, inp: { value: 180, unit: 'millisecond' } })
  })

  it('gives a navigation no LCP, and its own times’ shifts and interactions', async () => {
    const { tracer, target, sent, tick } = setup({ vitals: { read: () => entries } })
    tracer.screen('/')
    await target.fetch('/qbt/api/v2/sync/maindata')
    await tick(IDLE_MS)
    tracer.screen('/settings')
    await target.fetch('/api/settings')
    await tick(IDLE_MS)
    expect(sent[1]).toMatchObject({ transaction: '/settings', contexts: { trace: { op: 'navigation' } } })
    expect(sent[1].measurements).toEqual({ cls: { value: 0.5, unit: '' }, inp: { value: 400, unit: 'millisecond' } })
  })

  it('reads no further than IDLE_MS past the end when its timer fires late, as on a frozen page', async () => {
    let clock = 1_000_000
    const { tracer, target, sent } = setup({ vitals: { read: () => ({ paints: [1_000_900, 1_001_100] }) }, now: () => clock })
    tracer.screen('/')
    await target.fetch('/a')
    // The page was frozen for a minute before the idle timer ran.
    clock += 60_000
    await vi.advanceTimersByTimeAsync(IDLE_MS)
    expect(sent[0].measurements).toEqual({ lcp: { value: 100_900, unit: 'millisecond' } })
  })

  it('sends no measurement the browser doesn’t report', async () => {
    const { tracer, sent, tick } = setup({ vitals: { read: () => ({}) } })
    tracer.screen('/')
    await tick(IDLE_MS)
    expect(sent[0]).not.toHaveProperty('measurements')
  })

  it('gives the screen open then the time from the page’s start to the first list of torrents, once a page', async () => {
    const { tracer, sent, tick } = setup({ vitals: { read: () => ({}) } })
    tracer.screen('/')
    await tick(200)
    tracer.torrentList()
    await tick(100)
    tracer.torrentList()
    await tick(IDLE_MS)
    tracer.screen('/settings')
    tracer.torrentList()
    await tick(IDLE_MS)
    expect(sent[0].measurements).toEqual({ torrent_list: { value: 100_200, unit: 'millisecond' } })
    expect(sent[1]).not.toHaveProperty('measurements')
  })

  it('gives a navigation no first list, which would count the time spent on screens before it', async () => {
    const { tracer, sent, tick } = setup({ vitals: { read: () => ({}) } })
    tracer.screen('/search')
    await tick(IDLE_MS)
    tracer.screen('/')
    tracer.torrentList()
    await tick(IDLE_MS)
    expect(sent).toHaveLength(2)
    expect(sent[1]).not.toHaveProperty('measurements')
  })

  it('gives no later screen the first list of a screen not traced', async () => {
    let draw = 0.5
    const { tracer, sent, tick } = setup({ vitals: { read: () => ({}) }, random: () => draw })
    tracer.screen('/')
    tracer.torrentList()
    draw = 0
    tracer.screen('/settings')
    tracer.torrentList()
    await tick(IDLE_MS)
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('measurements')
  })

  it('gives work that ends later the screen it started on, only while that screen is still open', async () => {
    const { tracer, sent, tick } = setup({ vitals: { read: () => ({}) } })
    tracer.screen('/')
    const first = tracer.measurer()
    first({ search: 300 })
    await tick(IDLE_MS)
    // The screen's transaction is gone: what ends after it measures nothing on the next.
    tracer.screen('/settings')
    first({ search: 900 })
    const second = tracer.measurer()
    second({ indexers_with_results: 3 })
    await tick(IDLE_MS)
    expect(sent.map((event) => event.measurements)).toEqual([{ search: { value: 300, unit: 'millisecond' } }, { indexers_with_results: { value: 3, unit: 'none' } }])
  })

  it('gives a screen not traced no measurements, and work started then none on the next', async () => {
    let draw = 0.5
    const { tracer, sent, tick } = setup({ vitals: { read: () => ({}) }, random: () => draw })
    tracer.screen('/')
    const untraced = tracer.measurer()
    draw = 0
    tracer.screen('/settings')
    untraced({ search: 300 })
    await tick(IDLE_MS)
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('measurements')
  })
})
