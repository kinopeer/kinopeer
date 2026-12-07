import { describe, expect, it, vi } from 'vitest'
import { OTHER_ROUTE, SDK, pageOf } from './errorReports'
import { TELEMETRY_PROJECTS } from '../test/fixtures'
import { MAX_SPANS, browserCall, endSpan, sampledTrace, screenName, spanId, spanMethod, spanStatus, startSpan, traceHeader, traceId, transactionEnvelope, transactionEvent, type TracedTransaction } from './tracing'

const TRACE = 'a'.repeat(32)
const PAGE_SPAN = 'b'.repeat(16)
const PARENT = { traceId: TRACE, spanId: PAGE_SPAN }

describe('spanStatus', () => {
  it.each([
    [200, 'ok'],
    [302, 'ok'],
    [400, 'invalid_argument'],
    [401, 'unauthenticated'],
    [403, 'permission_denied'],
    [404, 'not_found'],
    [409, 'already_exists'],
    [413, 'failed_precondition'],
    [418, 'invalid_argument'],
    [429, 'resource_exhausted'],
    [499, 'cancelled'],
    [500, 'internal_error'],
    [501, 'unimplemented'],
    [502, 'internal_error'],
    [503, 'unavailable'],
    [504, 'deadline_exceeded'],
    [undefined, 'unknown_error'],
    [200.5, 'unknown_error'],
    // An opaque answer's, or one the page's fetch was given by a service worker or an extension: not an HTTP status.
    [0, 'unknown_error'],
    [99, 'unknown_error'],
    [100, 'ok'],
  ])('reads %s as %s', (status, expected) => {
    expect(spanStatus(status)).toBe(expected)
  })

  it('reads a time limit as deadline_exceeded, a call given up as cancelled and any other failure as unavailable, whatever the status', () => {
    expect(spanStatus(undefined, 'timeout')).toBe('deadline_exceeded')
    expect(spanStatus(200, 'cancelled')).toBe('cancelled')
    expect(spanStatus(200, 'refused')).toBe('unavailable')
    expect(spanStatus(undefined, 'other')).toBe('unavailable')
  })
})

describe('sampledTrace', () => {
  it('continues a trace the browser sampled', () => {
    expect(sampledTrace(`${TRACE}-${PAGE_SPAN}-1`)).toEqual({ traceId: TRACE, parentSpanId: PAGE_SPAN })
    expect(sampledTrace(` ${TRACE}-${PAGE_SPAN}-1 `)).toEqual({ traceId: TRACE, parentSpanId: PAGE_SPAN })
  })

  it.each([
    ['not sampled', `${TRACE}-${PAGE_SPAN}-0`],
    ['with the decision left to the server', `${TRACE}-${PAGE_SPAN}`],
    ['with a short trace ID', `${'a'.repeat(31)}-${PAGE_SPAN}-1`],
    ['in capitals', `${'A'.repeat(32)}-${PAGE_SPAN}-1`],
    ['with more after it', `${TRACE}-${PAGE_SPAN}-1-x`],
    ['before more', `x${TRACE}-${PAGE_SPAN}-1`],
    ['given twice', [`${TRACE}-${PAGE_SPAN}-1`]],
    ['missing', undefined],
  ])('continues none %s', (_, header) => {
    expect(sampledTrace(header)).toBeUndefined()
  })
})

describe('spanId and traceId', () => {
  it('are random hex of Sentry’s lengths', () => {
    expect(spanId()).toMatch(/^[0-9a-f]{16}$/)
    expect(traceId()).toMatch(/^[0-9a-f]{32}$/)
    expect(spanId()).not.toBe(spanId())
    expect(traceHeader(TRACE, PAGE_SPAN)).toBe(`${TRACE}-${PAGE_SPAN}-1`)
  })
})

describe('spanMethod', () => {
  it.each([
    ['GET', 'GET'],
    ['DELETE', 'DELETE'],
    ['get', 'GET'],
    ['X'.repeat(11), 'GET'],
    ['GET /x', 'GET'],
    [undefined, 'GET'],
    [{ toString: (): string => 'POST' }, 'GET'],
  ])('keeps %s as %s', (method, expected) => {
    expect(spanMethod(method)).toBe(expected)
  })
})

describe('startSpan and endSpan', () => {
  it('make a span of only the link, method, route, times and the answer’s status', () => {
    const span = startSpan(PARENT, { link: 'qbittorrent', method: 'POST', route: '/api/v2/torrents/add' }, 1000)
    endSpan(span, 1250, { status: 200 })
    expect(span).toEqual({
      trace_id: TRACE,
      span_id: expect.stringMatching(/^[0-9a-f]{16}$/),
      parent_span_id: PAGE_SPAN,
      op: 'http.client',
      description: 'POST /api/v2/torrents/add',
      start_timestamp: 1,
      timestamp: 1.25,
      status: 'ok',
      data: { 'http.response.status_code': 200 },
      tags: { link: 'qbittorrent' },
    })
  })

  it('names why there was no answer as a tag and the status, without an HTTP status', () => {
    const span = startSpan(PARENT, { link: 'prowlarr', method: 'GET', route: '/api/v1/search' }, 1000)
    endSpan(span, 2000, { failure: 'refused' })
    expect(span).toMatchObject({ status: 'unavailable', tags: { link: 'prowlarr', failure: 'refused' } })
    expect(span).not.toHaveProperty('data')
  })

  it.each([
    ['none', undefined],
    ['one that isn’t a whole number', 200.5],
    ['one below 100, an opaque answer’s 0', 0],
  ])('goes without an HTTP status for %s', (_, status) => {
    const span = startSpan(PARENT, { link: 'tmdb', method: 'GET', route: '/3/movie/:id' }, 1000)
    endSpan(span, 2000, { status })
    expect(span).toMatchObject({ status: 'unknown_error' })
    expect(span).not.toHaveProperty('data')
  })
})

const TRACED: TracedTransaction = { traceId: TRACE, spanId: 'd'.repeat(16), op: 'pageload', name: '/title/:type/:id', start: 1000, end: 3000, status: 'ok', spans: [] }

describe('transactionEvent', () => {
  it('builds the transaction of only the fields it sets', () => {
    const span = startSpan(PARENT, { link: 'kinopeer', method: 'GET', route: '/tmdb/movie/:id' }, 1500)
    expect(transactionEvent({ ...TRACED, spans: [span] }, { build: 'app', version: '1.3.0+abc1234', installId: 'install-1', id: 'e'.repeat(32) })).toEqual({
      type: 'transaction',
      event_id: 'e'.repeat(32),
      timestamp: 3,
      start_timestamp: 1,
      platform: 'javascript',
      release: '1.3.0+abc1234',
      environment: 'edge',
      transaction: '/title/:type/:id',
      transaction_info: { source: 'route' },
      contexts: { trace: { trace_id: TRACE, span_id: 'd'.repeat(16), op: 'pageload', status: 'ok' } },
      spans: [span],
      tags: { build: 'app' },
      user: { id: 'install-1' },
      sdk: SDK,
    })
  })

  it('continues the browser’s span on the server, as a Node event, and goes without a user without an install ID', () => {
    const event = transactionEvent({ ...TRACED, op: 'http.server', parentSpanId: PAGE_SPAN }, { build: 'server', version: '1.3.0', installId: null, id: 'e'.repeat(32) })
    expect(event).toMatchObject({ platform: 'node', environment: 'production', contexts: { trace: { parent_span_id: PAGE_SPAN, op: 'http.server' } } })
    expect(event).not.toHaveProperty('user')
  })

  it('names a request’s HTTP method on the server’s transaction, as Sentry’s SDKs do, and only a method', () => {
    const context = { build: 'server', version: '1.3.0', installId: null, id: 'e'.repeat(32) } as const
    const request = { ...TRACED, op: 'http.server', name: 'POST /qbt/api/v2/torrents/add' } as const
    expect(transactionEvent({ ...request, method: 'POST' }, context).contexts.trace.data).toEqual({ 'http.request.method': 'POST' })
    expect(transactionEvent({ ...request, method: 'post /secret' }, context).contexts.trace.data).toEqual({ 'http.request.method': 'GET' })
  })

  it('names no method on a transaction that isn’t a request’s, nor where the tracer gave none', () => {
    const context = { build: 'app', version: '1.3.0', installId: null, id: 'e'.repeat(32) } as const
    expect(transactionEvent(TRACED, context).contexts.trace).not.toHaveProperty('data')
    expect(transactionEvent({ ...TRACED, op: 'http.server' }, context).contexts.trace).not.toHaveProperty('data')
    expect(transactionEvent({ ...TRACED, method: 'GET' }, context).contexts.trace).not.toHaveProperty('data')
  })

  it('has no parent span in the browser, where the trace starts', () => {
    const event = transactionEvent(TRACED, { build: 'app', version: '1.3.0', installId: null, id: 'e'.repeat(32) })
    expect(event.contexts.trace).not.toHaveProperty('parent_span_id')
  })

  it('carries the speed metrics the tracer read, as Sentry’s measurements, and none when it read none', () => {
    const context = { build: 'app', version: '1.3.0', installId: null, id: 'e'.repeat(32) } as const
    expect(transactionEvent({ ...TRACED, measurements: { lcp: 812.4, cls: 0 } }, context).measurements).toEqual({ lcp: { value: 812, unit: 'millisecond' }, cls: { value: 0, unit: '' } })
    expect(transactionEvent({ ...TRACED, measurements: { lcp: undefined } }, context)).not.toHaveProperty('measurements')
  })

  it(`sends the first ${MAX_SPANS} spans`, () => {
    const spans = Array.from({ length: MAX_SPANS + 5 }, (_, n) => startSpan(PARENT, { link: 'kinopeer', method: 'GET', route: `/${n}` }, 1000))
    expect(transactionEvent({ ...TRACED, spans }, { build: 'app', version: '1.3.0', installId: null, id: 'e'.repeat(32) }).spans).toEqual(spans.slice(0, MAX_SPANS))
  })
})

describe('transactionEnvelope', () => {
  it('puts the transaction in an envelope with the DSN the relay checks', () => {
    const event = transactionEvent(TRACED, { build: 'server', version: '1.3.0', installId: null, id: 'e'.repeat(32) })
    const [header, item, body] = transactionEnvelope(event, TELEMETRY_PROJECTS.sentryDsn, 0).trimEnd().split('\n').map((line) => JSON.parse(line) as unknown)
    expect(header).toEqual({ event_id: 'e'.repeat(32), sent_at: '1970-01-01T00:00:00.000Z', dsn: TELEMETRY_PROJECTS.sentryDsn, sdk: { name: SDK.name, version: SDK.version } })
    expect(item).toEqual({ type: 'transaction' })
    expect(body).toEqual(event)
  })
})

describe('screenName', () => {
  it('names a screen by its route’s template, and any other path as OTHER_ROUTE', () => {
    expect(screenName('/title/movie/603')).toBe('/title/:type/:id')
    expect(screenName('/')).toBe('/')
    expect(screenName('/The Matrix 1999')).toBe(OTHER_ROUTE)
  })
})

describe('browserCall', () => {
  const SERVICES = { tmdb: 'https://api.themoviedb.org/3', tmdbProxy: 'https://tmdb.kinopeer.test/3', relay: '/relay' }
  const app = pageOf('http://192.168.1.10:3000/title/movie/603', false)
  const webui = pageOf('https://nas.example.org:8080/kinopeer/', true, [SERVICES.tmdb, SERVICES.tmdbProxy])

  it.each([
    ['a call to Kinopeer’s server, by its route', '/qbt/api/v2/torrents/info?hashes=abc', { link: 'kinopeer', route: '/qbt/api/v2/torrents/info' }],
    ['one with a title’s id', 'http://192.168.1.10:3000/tmdb/movie/603?language=ru', { link: 'kinopeer', route: '/tmdb/movie/:id' }],
    ['a search, without its query', '/prowlarr/search?query=The%20Matrix', { link: 'kinopeer', route: '/prowlarr/search' }],
  ])('in the server build, names %s', (_, url, expected) => {
    expect(browserCall(url, app, { relay: '/relay' })).toEqual(expected)
  })

  it.each([
    ['the relay', '/relay/sentry'],
    ['another origin', 'https://example.com/x'],
    ['a data URL', 'data:text/plain,x'],
    ['a URL that isn’t one', 'http://[nas'],
  ])('in the server build, gives %s no span', (_, url) => {
    expect(browserCall(url, app, { relay: '/relay' })).toBeUndefined()
  })

  it.each([
    ['qBittorrent on its own origin, without the proxy’s path', 'https://nas.example.org:8080/kinopeer/api/v2/torrents/info?hashes=abc', { link: 'qbittorrent', route: '/api/v2/torrents/info' }],
    ['Prowlarr behind the same proxy', 'https://nas.example.org:8080/prowlarr/api/v1/search?query=x', { link: 'prowlarr', route: '/api/v1/search' }],
    ['Prowlarr at its own address, without its URL base', 'http://192.168.1.10:9696/my-prowlarr/api/v1/indexer', { link: 'prowlarr', route: '/api/v1/indexer' }],
    ['TMDB', 'https://api.themoviedb.org/3/movie/603?api_key=k', { link: 'tmdb', route: '/:id/movie/:id' }],
    ['the TMDB proxy', 'https://tmdb.kinopeer.test/3/search/movie?query=x', { link: 'tmdb-proxy', route: '/:id/search/movie' }],
  ])('in the WebUI build, names %s', (_, url, expected) => {
    expect(browserCall(url, webui, { ...SERVICES, relay: 'https://relay.kinopeer.test/relay' })).toEqual(expected)
  })

  it('reads a call’s URL where the browser has no URL.parse (before Safari 18)', () => {
    vi.spyOn(URL, 'parse').mockImplementation(() => {
      throw new TypeError('URL.parse is not a function')
    })
    expect(browserCall('https://api.themoviedb.org/3/movie/603', webui, { ...SERVICES, relay: 'https://relay.kinopeer.test/relay' })).toEqual({ link: 'tmdb', route: '/:id/movie/:id' })
    expect(browserCall('/relay/sentry', app, { relay: '/relay' })).toBeUndefined()
  })

  it('in the WebUI build, gives the relay no span', () => {
    expect(browserCall('https://relay.kinopeer.test/relay/sentry', webui, { ...SERVICES, relay: 'https://relay.kinopeer.test/relay' })).toBeUndefined()
  })

  it.each(['data:text/plain,x', 'blob:https://nas.example.org:8080/1f2e', 'xhttp://nas.example.org/api/v2/x'])('in the WebUI build, gives a call that isn’t HTTP no span: %s', (url) => {
    expect(browserCall(url, webui, { ...SERVICES, relay: 'https://relay.kinopeer.test/relay' })).toBeUndefined()
  })

  it('reads a service’s address as a whole segment: a path that only starts with its letters isn’t under it', () => {
    expect(browserCall('/relayed/x', app, { relay: '/relay' })).toEqual({ link: 'kinopeer', route: '/relayed/x' })
  })
})
