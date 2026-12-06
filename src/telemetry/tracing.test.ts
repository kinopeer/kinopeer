import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pageOf } from '../logic/errorReports'
import type { SentryTransaction } from '../logic/tracing'
import { TELEMETRY_PROJECTS } from '../test/fixtures'
import { IDLE_MS, MAX_MS, startTracing, type TracingDeps } from './tracing'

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
    tracer.screen('/title/movie/603')
    await target.fetch('/tmdb/movie/603?language=ru')
    await target.fetch('/qbt/api/v2/torrents/add', { method: 'post' })
    await tick(IDLE_MS)
    expect(sent).toHaveLength(1)
    const [event] = sent
    expect(event).toMatchObject({ transaction: '/title/:type/:id', start_timestamp: 900, timestamp: 1001, contexts: { trace: { op: 'pageload', status: 'ok' } }, tags: { build: 'app' }, user: { id: 'install-1' } })
    expect(event.spans.map(({ description, status, tags, data }) => ({ description, status, tags, data }))).toEqual([
      { description: 'GET /tmdb/movie/:id', status: 'ok', tags: { link: 'kinopeer' }, data: { 'http.response.status_code': 200 } },
      { description: 'POST /qbt/api/v2/torrents/add', status: 'ok', tags: { link: 'kinopeer' }, data: { 'http.response.status_code': 200 } },
    ])
    expect(JSON.stringify(event)).not.toMatch(/603|language|192\.168/)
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
    expect(sent[1]).toMatchObject({ transaction: '/settings', start_timestamp: 1000.1, contexts: { trace: { op: 'navigation' } }, spans: [] })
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
})
