import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { RELAY_PATHS } from '../src/logic/telemetryConfig.ts'
import { TELEMETRY_PROJECTS } from '../src/test/fixtures.ts'
import {
  RELAY_MAX_BYTES,
  RELAY_PROJECTS,
  RELAY_TIMEOUT_MS,
  isRelayPath,
  isRelayTarget,
  keysOf,
  relay,
  sentryTarget,
  telemetryRelayMiddleware,
  type RelayProjects,
} from './telemetryRelay.ts'

const PROJECTS: RelayProjects = TELEMETRY_PROJECTS
const DSN = PROJECTS.sentryDsn
const KEY = PROJECTS.posthogKey
const ORIGIN = 'https://relay.example.test'

const bytes = (text: string) => new TextEncoder().encode(text)
const envelope = (dsn: unknown) => `${JSON.stringify({ event_id: 'e1', dsn })}\n{"type":"event"}\n{"message":"boom"}`

/** A vendor answering every call with `status` and Sentry's and PostHog's headers. */
function fakeVendor(status = 200) {
  return vi.fn<typeof fetch>(async () =>
    new Response('{"status":"ok"}', {
      status,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '30', 'X-Sentry-Rate-Limits': '60:error', 'Set-Cookie': 'vendor=1', 'X-Vendor': 'x' },
    }),
  )
}

function setup(status = 200) {
  const vendor = fakeVendor(status)
  const call = (path: string, init: RequestInit = {}) => relay(new Request(`${ORIGIN}${path}`, { method: 'POST', ...init }), { fetch: vendor, projects: PROJECTS })
  const calledUrl = () => String(vendor.mock.calls[0]?.[0])
  const calledInit = () => vendor.mock.calls[0]?.[1] ?? {}
  return { call, vendor, calledUrl, calledInit }
}

describe('relay to Sentry', () => {
  it('sends an envelope for Kinopeer’s DSN to that DSN’s envelope endpoint, the body as sent', async () => {
    const { call, calledUrl, calledInit } = setup()
    const body = envelope(DSN)
    const response = await call(RELAY_PATHS.sentry, { body, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } })

    expect(response.status).toBe(200)
    expect(calledUrl()).toBe('https://o1.ingest.de.sentry.test/api/42/envelope/')
    expect(new TextDecoder().decode(calledInit().body as Uint8Array)).toBe(body)
    expect(calledInit().method).toBe('POST')
    expect(calledInit().redirect).toBe('manual')
    // Only the headers the request came with: no Content-Encoding it didn't send.
    expect([...new Headers(calledInit().headers).keys()]).toEqual(['content-type'])
  })

  it('forwards a body that came in several chunks whole, in order', async () => {
    const { call, calledInit } = setup()
    const [head, tail] = [bytes(`${JSON.stringify({ dsn: DSN })}\n`), bytes('{"type":"event"}')]
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(head)
        controller.enqueue(tail)
        controller.close()
      },
    })
    expect((await call(RELAY_PATHS.sentry, { body: stream, duplex: 'half' } as RequestInit)).status).toBe(200)
    expect(new TextDecoder().decode(calledInit().body as Uint8Array)).toBe(`${JSON.stringify({ dsn: DSN })}\n{"type":"event"}`)
  })

  it.each([
    ['another project', 'https://abc123@o1.ingest.de.sentry.test/43'],
    ['another host', 'https://abc123@o1.ingest.sentry.test/42'],
    ['another key', 'https://other@o1.ingest.de.sentry.test/42'],
    ['plain HTTP', 'http://abc123@o1.ingest.de.sentry.test/42'],
    ['no key', 'https://o1.ingest.de.sentry.test/42'],
    ['no DSN', undefined],
    ['a DSN that isn’t a string', 42],
    ['a DSN that isn’t a URL', 'not a dsn'],
  ])('refuses an envelope for %s, asking Sentry nothing', async (_case, dsn) => {
    const { call, vendor } = setup()
    const response = await call(RELAY_PATHS.sentry, { body: envelope(dsn) })

    expect(response.status).toBe(403)
    expect(await response.text()).toBe("Not Kinopeer's project")
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(vendor).not.toHaveBeenCalled()
  })

  it('refuses an envelope whose header isn’t JSON, and passes one header alone that is', () => {
    expect(sentryTarget(bytes('not json\n{}'), DSN)).toBe(403)
    expect(sentryTarget(bytes('[1]\n{}'), DSN)).toBe(403)
    expect(sentryTarget(bytes('null\n{}'), DSN)).toBe(403)
    expect(sentryTarget(bytes(JSON.stringify({ dsn: DSN })), DSN)).toMatchObject({ url: 'https://o1.ingest.de.sentry.test/api/42/envelope/' })
  })

  it('passes nothing while Kinopeer has no Sentry project', () => {
    expect(sentryTarget(bytes(envelope(DSN)), '')).toBe(403)
  })
})

describe('relay to PostHog', () => {
  const event = (token: unknown = KEY) => ({ event: 'heartbeat', properties: { distinct_id: 'install', token } })

  it('sends a batch with Kinopeer’s key to the same path on PostHog EU, as JSON', async () => {
    const { call, calledUrl, calledInit } = setup()
    const body = JSON.stringify({ api_key: KEY, batch: [event(), event()] })
    const response = await call(`${RELAY_PATHS.posthog}/batch/`, { body, headers: { 'Content-Type': 'text/plain' } })

    expect(response.status).toBe(200)
    expect(calledUrl()).toBe('https://eu.posthog.test/batch/')
    expect(calledInit().body).toBe(body)
    expect(new Headers(calledInit().headers).get('content-type')).toBe('application/json')
  })

  // PostHog reads a query's `data` in place of the body, and its `compression` as how to read the body.
  it('sends no query, so PostHog reads only the JSON the relay checked', async () => {
    const { call, calledUrl, calledInit } = setup()
    const theirs = encodeURIComponent(JSON.stringify(event('phc_theirs')))
    const body = JSON.stringify(event())
    await call(`${RELAY_PATHS.posthog}/i/v0/e/?data=${theirs}&compression=base64`, { body })

    expect(calledUrl()).toBe('https://eu.posthog.test/i/v0/e/')
    expect(calledInit().body).toBe(body)
  })

  it('writes the JSON anew, so a key given twice goes as the one it was checked as', async () => {
    const { call, calledInit } = setup()
    const response = await call(`${RELAY_PATHS.posthog}/batch/`, { body: `{"api_key":"phc_theirs","api_key":"${KEY}","batch":[]}` })

    expect(response.status).toBe(200)
    expect(calledInit().body).toBe(`{"api_key":"${KEY}","batch":[]}`)
  })

  // A batch is no event of its own: only the events in it get them.
  it.each([
    ['an event', (events: object[]) => ({ api_key: KEY, ...events[0] })],
    ['each event of an array', (events: object[]) => events],
    ['each event of a batch, not the batch', (events: object[]) => ({ api_key: KEY, batch: events })],
  ])('sets the properties it’s given on %s, in place of the event’s own', async (_case, payload) => {
    const vendor = fakeVendor()
    const theirs = [{ ...event(), properties: { token: KEY, country: 'theirs' } }, { event: 'without properties' }, { event: 'with a batch', batch: [] }]
    const ours = [{ ...event(), properties: { token: KEY, country: 'ours' } }, { event: 'without properties', properties: { country: 'ours' } }, { event: 'with a batch', batch: [], properties: { country: 'ours' } }]
    await relay(new Request(`${ORIGIN}${RELAY_PATHS.posthog}/batch/`, { method: 'POST', body: JSON.stringify(payload(theirs)) }), {
      fetch: vendor,
      projects: PROJECTS,
      eventProperties: { country: 'ours' },
    })

    expect(JSON.parse(String(vendor.mock.calls[0]?.[1]?.body))).toEqual(payload(ours))
  })

  it.each(['/i/v0/e/', '/i/v0/e', '/batch/', '/batch'])('passes the capture path %s', async (path) => {
    const { call, calledUrl } = setup()
    expect((await call(`${RELAY_PATHS.posthog}${path}`, { body: JSON.stringify(event()) })).status).toBe(200)
    expect(calledUrl()).toBe(`https://eu.posthog.test${path}`)
  })

  it.each(['/e/', '/capture/', '/flags/', '/decide/', '/array/phc_kinopeer/config.js', '/static/recorder.js', '/s/', '/batch/x', ''])('refuses %s, which isn’t a capture path, asking PostHog nothing', async (path) => {
    const { call, vendor } = setup()
    const response = await call(`${RELAY_PATHS.posthog}${path}`, { body: JSON.stringify(event()) })

    expect(response.status).toBe(404)
    expect(await response.text()).toBe('Not found')
    expect(vendor).not.toHaveBeenCalled()
  })

  it.each([
    ['another key', JSON.stringify({ api_key: 'phc_theirs', batch: [event()] })],
    ['Kinopeer’s key on the body and another on an event', JSON.stringify({ api_key: KEY, batch: [event('phc_theirs')] })],
    ['another key on one event of an array', JSON.stringify([event(), event('phc_theirs')])],
    ['a key that isn’t a string', JSON.stringify(event(1))],
    ['another key as an event’s own `token`', JSON.stringify({ ...event(), token: 'phc_theirs' })],
    ['another key as a batch event’s `api_key`', JSON.stringify({ api_key: KEY, batch: [{ ...event(), api_key: 'phc_theirs' }] })],
    ['another key as `$token`, which PostHog reads before the properties’ token', JSON.stringify({ ...event(), $token: 'phc_theirs' })],
    ['another key as the properties’ `$token`', JSON.stringify({ event: 'x', properties: { token: KEY, $token: 'phc_theirs' } })],
    ['no key at all', JSON.stringify({ event: 'heartbeat', properties: {} })],
    ['a body that isn’t JSON', 'nope'],
    ['an array holding something else', JSON.stringify([event(), 'x'])],
  ])('refuses %s, asking PostHog nothing', async (_case, body) => {
    const { call, vendor } = setup()
    expect((await call(`${RELAY_PATHS.posthog}/i/v0/e/`, { body })).status).toBe(403)
    expect(vendor).not.toHaveBeenCalled()
  })

  // JSON.parse reads nesting that JSON.stringify can't write again, which PostHog would refuse anyway.
  it('refuses JSON nested too deep to write again, asking PostHog nothing', async () => {
    const { call, vendor } = setup()
    const deep = `{"event":"x","token":"${KEY}","properties":{"a":${'['.repeat(200_000)}${']'.repeat(200_000)}}}`
    const response = await call(`${RELAY_PATHS.posthog}/batch/`, { body: deep })

    expect(response.status).toBe(400)
    expect(vendor).not.toHaveBeenCalled()
  })

  it('passes nothing while Kinopeer has no PostHog project', async () => {
    const vendor = fakeVendor()
    const response = await relay(new Request(`${ORIGIN}${RELAY_PATHS.posthog}/i/v0/e/`, { method: 'POST', body: JSON.stringify({ api_key: '' }) }), {
      fetch: vendor,
      projects: { ...PROJECTS, posthogKey: '' },
    })
    expect(response.status).toBe(403)
    expect(vendor).not.toHaveBeenCalled()
  })

  it('finds every key wherever PostHog reads one', () => {
    expect(keysOf({ api_key: 'a', token: 'b', $token: 'c', properties: { token: 'd', $token: 'e' }, batch: [{ api_key: 'f', properties: { token: 'g' } }] })).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    expect(keysOf([{ properties: { token: 'a' } }, { token: 'b' }])).toEqual(['a', 'b'])
    expect(keysOf('x')).toBeUndefined()
    expect(keysOf({ batch: [null] })).toBeUndefined()
  })
})

describe('relay', () => {
  it('passes on only what the body is, none of the client’s headers, its address among them', async () => {
    const { call, calledInit } = setup()
    await call(RELAY_PATHS.sentry, {
      body: envelope(DSN),
      headers: {
        'Content-Type': 'text/plain',
        'Content-Encoding': 'identity',
        Cookie: 'kinopeer_session=s',
        Authorization: 'Bearer phc_x',
        'X-Forwarded-For': '203.0.113.7',
        'X-Real-IP': '203.0.113.7',
        'CF-Connecting-IP': '203.0.113.7',
        'User-Agent': 'browser',
        Origin: 'http://kinopeer.local',
      },
    })

    expect([...new Headers(calledInit().headers).keys()]).toEqual(['content-type'])
  })

  it('sends no Content-Type when the client sent none', async () => {
    const { call, calledInit } = setup()
    await call(RELAY_PATHS.sentry, { body: bytes(envelope(DSN)) })
    expect([...new Headers(calledInit().headers).keys()]).toEqual([])
  })

  it('answers with the vendor’s status and its waits, nothing else of its headers, never kept', async () => {
    const { call } = setup(429)
    const response = await call(RELAY_PATHS.sentry, { body: envelope(DSN) })

    expect(response.status).toBe(429)
    expect(await response.text()).toBe('{"status":"ok"}')
    expect(Object.fromEntries(response.headers)).toEqual({
      'cache-control': 'no-store',
      'content-type': 'application/json',
      'retry-after': '30',
      'x-sentry-rate-limits': '60:error',
    })
  })

  it('answers with no wait the vendor didn’t send', async () => {
    const response = await relay(new Request(`${ORIGIN}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope(DSN) }), {
      projects: PROJECTS,
      fetch: async () => new Response(null, { status: 200 }),
    })
    expect(Object.fromEntries(response.headers)).toEqual({ 'cache-control': 'no-store' })
  })

  it('answers 400 for a body that broke off, asking the vendor nothing', async () => {
    const { call, vendor } = setup()
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('the connection broke'))
      },
    })
    expect((await call(RELAY_PATHS.sentry, { body: broken, duplex: 'half' } as RequestInit)).status).toBe(400)
    expect(vendor).not.toHaveBeenCalled()
  })

  it('refuses a body over RELAY_MAX_BYTES, by its length or as it’s read', async () => {
    const { call, vendor } = setup()
    // The length alone refuses it, before the body is read.
    expect((await call(RELAY_PATHS.sentry, { body: envelope(DSN), headers: { 'Content-Length': String(RELAY_MAX_BYTES + 1) } })).status).toBe(413)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(RELAY_MAX_BYTES))
        controller.enqueue(new Uint8Array(1))
        controller.close()
      },
    })
    expect((await call(RELAY_PATHS.sentry, { body: stream, duplex: 'half' } as RequestInit)).status).toBe(413)
    expect(vendor).not.toHaveBeenCalled()
  })

  it('takes a body of RELAY_MAX_BYTES exactly', async () => {
    const { call } = setup()
    const header = bytes(`${JSON.stringify({ dsn: DSN })}\n`)
    const body = new Uint8Array(RELAY_MAX_BYTES)
    body.set(header)
    expect((await call(RELAY_PATHS.sentry, { body })).status).toBe(200)
    expect((await call(RELAY_PATHS.sentry, { body, headers: { 'Content-Length': String(RELAY_MAX_BYTES) } })).status).toBe(200)
  })

  it('reads a POST with no body as an empty one', async () => {
    const { call, vendor } = setup()
    expect((await call(RELAY_PATHS.sentry)).status).toBe(403)
    expect(vendor).not.toHaveBeenCalled()
  })

  it('answers only POST', async () => {
    const { call, vendor } = setup()
    const response = await call(RELAY_PATHS.sentry, { method: 'GET' })
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('POST')
    expect(vendor).not.toHaveBeenCalled()
  })

  it('answers 404 for a path that isn’t the relay’s', async () => {
    const { call } = setup()
    expect((await call('/relay/other', { body: '' })).status).toBe(404)
    // As long as the PostHog prefix, so a slice of it would read as a capture path.
    expect((await call('/relay/posthoq/batch/', { body: JSON.stringify({ api_key: KEY }) })).status).toBe(404)
    expect(isRelayPath('/relay/sentry/x')).toBe(false)
    expect(isRelayPath('/relay/posthog/')).toBe(true)
    expect(isRelayPath('/relay/posthogs/batch/')).toBe(false)
  })

  it.each([
    [RELAY_PATHS.sentry, true],
    ['/relay/posthog/batch/', true],
    ['/relay/posthog/batch', true],
    ['/relay/posthog/i/v0/e', true],
    ['/relay/posthoq/batch/', false],
    ['/relay/sentry/x', false],
    ['/relay/posthog/', false],
    ['/relay/posthog/flags/', false],
  ])('tells %s as a path the relay forwards: %s', (path, forwarded) => {
    expect(isRelayTarget(path)).toBe(forwarded)
  })

  it('answers 502 when the vendor can’t be reached, and 504 when it doesn’t answer in time', async () => {
    const unreachable = await relay(new Request(`${ORIGIN}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope(DSN) }), {
      projects: PROJECTS,
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
    expect(unreachable.status).toBe(502)
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const slow = relay(new Request(`${ORIGIN}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope(DSN) }), {
      projects: PROJECTS,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error))),
    })
    let settled = false
    void slow.then(() => (settled = true))
    await vi.advanceTimersByTimeAsync(RELAY_TIMEOUT_MS - 1)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect((await slow).status).toBe(504)
  })

  it('lets a vendor that answered in time send its body for longer', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    let body: ReadableStreamDefaultController<Uint8Array> | undefined
    let signal: AbortSignal | undefined
    const answer = await relay(new Request(`${ORIGIN}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope(DSN) }), {
      projects: PROJECTS,
      fetch: async (_url, init) => {
        signal = init?.signal ?? undefined
        return new Response(new ReadableStream<Uint8Array>({ start: (controller) => void (body = controller) }), { status: 200 })
      },
    })
    await vi.advanceTimersByTimeAsync(RELAY_TIMEOUT_MS * 2)
    expect(signal?.aborted).toBe(false)
    body?.enqueue(bytes('{"id":"1"}'))
    body?.close()
    expect(answer.status).toBe(200)
    expect(await answer.text()).toBe('{"id":"1"}')
  })

  it('gives the vendor’s call up once the caller’s signal aborts', async () => {
    const caller = new AbortController()
    let signal: AbortSignal | undefined
    const answer = relay(new Request(`${ORIGIN}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope(DSN) }), {
      projects: PROJECTS,
      signal: caller.signal,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          signal = init?.signal ?? undefined
          signal?.addEventListener('abort', () => reject(signal?.reason as Error))
        }),
    })
    await vi.waitFor(() => expect(signal).toBeDefined())
    caller.abort()
    expect(signal?.aborted).toBe(true)
    expect((await answer).status).toBe(502)
  })

  it('passes Kinopeer’s own projects by default, PostHog’s EU host among them', () => {
    expect(RELAY_PROJECTS.posthogHost).toBe('https://eu.i.posthog.com')
  })

  it('sends Kinopeer’s own Sentry envelopes to its project in Sentry’s EU region', () => {
    const envelope = bytes(`${JSON.stringify({ dsn: RELAY_PROJECTS.sentryDsn })}\n{"type":"event"}\n{}`)
    expect(sentryTarget(envelope, RELAY_PROJECTS.sentryDsn)).toMatchObject({ url: 'https://o4512551511916544.ingest.de.sentry.io/api/4512551557857360/envelope/' })
  })
})

describe('telemetryRelayMiddleware', () => {
  let server: Server
  let base: string
  const vendor = fakeVendor()

  beforeAll(async () => {
    const route = telemetryRelayMiddleware({ fetch: vendor, projects: PROJECTS })
    server = createServer((request, response) =>
      route(request, response, () => {
        response.statusCode = 418
        response.end('next')
      }),
    )
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(() => new Promise((resolve) => server.close(resolve)))

  it('relays an envelope through Kinopeer’s server, passing on its answer', async () => {
    const response = await fetch(`${base}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope(DSN), headers: { 'Content-Type': 'text/plain', 'X-Forwarded-For': '203.0.113.7' } })

    expect(response.status).toBe(200)
    expect(response.headers.get('connection')).not.toBe('close')
    expect(response.headers.get('x-sentry-rate-limits')).toBe('60:error')
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(String(vendor.mock.lastCall?.[0])).toBe('https://o1.ingest.de.sentry.test/api/42/envelope/')
    expect([...new Headers(vendor.mock.lastCall?.[1]?.headers).keys()]).toEqual(['content-type'])
  })

  // The worker alone adds a country: PostHog takes the server build's from the address the server calls from.
  it('passes the page’s usage events on as they are, with nothing added', async () => {
    const body = JSON.stringify({ api_key: KEY, batch: [{ event: '$pageview', properties: { $pathname: '/' } }] })
    await fetch(`${base}${RELAY_PATHS.posthog}/batch/`, { method: 'POST', body })

    expect(vendor.mock.lastCall?.[1]?.body).toBe(body)
  })

  it('gives the vendor’s call up once the browser leaves', async () => {
    let signal: AbortSignal | undefined
    const hanging = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          signal = init?.signal ?? undefined
          signal?.addEventListener('abort', () => reject(signal?.reason as Error))
        }),
    )
    const route = telemetryRelayMiddleware({ fetch: hanging, projects: PROJECTS })
    const left = createServer((request, response) => route(request, response, () => response.end()))
    await new Promise<void>((resolve) => left.listen(0, '127.0.0.1', resolve))
    const browser = new AbortController()
    const sent = fetch(`http://127.0.0.1:${(left.address() as AddressInfo).port}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope(DSN), signal: browser.signal }).catch(() => undefined)
    try {
      await vi.waitFor(() => expect(signal).toBeDefined())
      browser.abort()
      await sent
      await vi.waitFor(() => expect(signal?.aborted).toBe(true))
    } finally {
      left.closeAllConnections()
      await new Promise((resolve) => left.close(resolve))
    }
  })

  // The middleware reads the body itself (`readRequest`), with a limit of its own: this and the
  // next test hold that reader's edge, which `relay`'s own tests of the limit don't reach.
  it('refuses a body that grows past RELAY_MAX_BYTES, and closes the connection', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(RELAY_MAX_BYTES))
        controller.enqueue(new Uint8Array(1))
        controller.close()
      },
    })
    const response = await fetch(`${base}${RELAY_PATHS.sentry}`, { method: 'POST', body: stream, duplex: 'half' } as RequestInit)
    expect(response.status).toBe(413)
    expect(response.headers.get('connection')).toBe('close')
  })

  it('takes a body of RELAY_MAX_BYTES exactly as it reads it, sending no type the browser didn’t', async () => {
    const body = new Uint8Array(RELAY_MAX_BYTES)
    body.set(bytes(`${JSON.stringify({ dsn: DSN })}\n`))
    expect((await fetch(`${base}${RELAY_PATHS.sentry}`, { method: 'POST', body })).status).toBe(200)
    // Sent with no type, so none goes on.
    expect([...new Headers(vendor.mock.lastCall?.[1]?.headers).keys()]).toEqual([])
  })

  it('answers 502 when the vendor’s answer breaks off', async () => {
    const route = telemetryRelayMiddleware({
      projects: PROJECTS,
      fetch: async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error('the vendor went away'))
            },
          }),
          { headers: { 'Retry-After': '30' } },
        ),
    })
    const broken = createServer((request, response) => route(request, response, () => response.end()))
    await new Promise<void>((resolve) => broken.listen(0, '127.0.0.1', resolve))
    try {
      const response = await fetch(`http://127.0.0.1:${(broken.address() as AddressInfo).port}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope(DSN) })
      expect(response.status).toBe(502)
      // Not the vendor's type, which had been set before its body broke off.
      expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
      // Nor the vendor's waits, which would make the SDK back off for a call that failed.
      expect(response.headers.get('retry-after')).toBeNull()
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.text()).toBe('The service could not be reached')
    } finally {
      await new Promise((resolve) => broken.close(resolve))
    }
  })

  it('answers another method with a 405 and hands other paths on', async () => {
    const got = await fetch(`${base}${RELAY_PATHS.sentry}`)
    expect(got.status).toBe(405)
    expect(got.headers.get('allow')).toBe('POST')
    // `fetch` can't send TRACE, which a `Request` can't be built for either.
    const traced = await new Promise<{ status?: number; allow?: string | string[] }>((resolve, reject) =>
      request(`${base}${RELAY_PATHS.sentry}`, { method: 'TRACE' }, (answer) => {
        answer.resume()
        resolve({ status: answer.statusCode, allow: answer.headers.allow })
      })
        .on('error', reject)
        .end(),
    )
    expect(traced).toEqual({ status: 405, allow: 'POST' })
    expect(await (await fetch(`${base}/relay-ish`)).text()).toBe('next')
  })
})
