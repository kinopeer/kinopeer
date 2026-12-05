import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { RELAY_PATHS } from '../src/logic/telemetryProjects.ts'
import {
  RELAY_MAX_BYTES,
  RELAY_MAX_DECODED_BYTES,
  RELAY_PROJECTS,
  isRelayPath,
  keysOf,
  posthogPayload,
  relay,
  sentryTarget,
  telemetryRelayMiddleware,
  type RelayProjects,
} from './telemetryRelay.ts'

const DSN = 'https://abc123@o1.ingest.de.sentry.test/42'
const KEY = 'phc_kinopeer'
const PROJECTS: RelayProjects = { sentryDsn: DSN, posthogKey: KEY, posthogHost: 'https://eu.posthog.test' }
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
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(vendor).not.toHaveBeenCalled()
  })

  it('refuses an envelope whose header isn’t JSON, or one header alone that is', () => {
    expect(sentryTarget(bytes('not json\n{}'), DSN)).toBe(403)
    expect(sentryTarget(bytes('[1]\n{}'), DSN)).toBe(403)
    expect(sentryTarget(bytes(JSON.stringify({ dsn: DSN })), DSN)).toBe('https://o1.ingest.de.sentry.test/api/42/envelope/')
  })

  it('passes nothing while Kinopeer has no Sentry project', () => {
    expect(sentryTarget(bytes(envelope(DSN)), '')).toBe(403)
  })
})

describe('relay to PostHog', () => {
  const event = (token: unknown = KEY) => ({ event: 'heartbeat', properties: { distinct_id: 'install', token } })

  it('sends a batch with Kinopeer’s key to the same path on PostHog EU, with the query as sent', async () => {
    const { call, calledUrl, calledInit } = setup()
    const body = JSON.stringify({ api_key: KEY, batch: [event(), event()] })
    const response = await call(`${RELAY_PATHS.posthog}/batch/?ver=1.2&compression=none`, { body, headers: { 'Content-Type': 'application/json' } })

    expect(response.status).toBe(200)
    expect(calledUrl()).toBe('https://eu.posthog.test/batch/?ver=1.2&compression=none')
    expect(new TextDecoder().decode(calledInit().body as Uint8Array)).toBe(body)
    expect(new Headers(calledInit().headers).get('content-type')).toBe('application/json')
  })

  it.each(['/e/', '/e', '/i/v0/e/', '/batch', '/capture/'])('passes the capture path %s', async (path) => {
    const { call, calledUrl } = setup()
    expect((await call(`${RELAY_PATHS.posthog}${path}`, { body: JSON.stringify(event()) })).status).toBe(200)
    expect(calledUrl()).toBe(`https://eu.posthog.test${path}`)
  })

  it.each(['/flags/', '/decide/', '/array/phc_kinopeer/config.js', '/static/recorder.js', '/s/', '/batch/x', ''])('refuses %s, which isn’t a capture path, asking PostHog nothing', async (path) => {
    const { call, vendor } = setup()
    const response = await call(`${RELAY_PATHS.posthog}${path}`, { body: JSON.stringify(event()) })

    expect(response.status).toBe(404)
    expect(vendor).not.toHaveBeenCalled()
  })

  it.each([
    ['another key', JSON.stringify({ api_key: 'phc_theirs', batch: [event()] })],
    ['Kinopeer’s key on the body and another on an event', JSON.stringify({ api_key: KEY, batch: [event('phc_theirs')] })],
    ['another key on one event of an array', JSON.stringify([event(), event('phc_theirs')])],
    ['a key that isn’t a string', JSON.stringify(event(1))],
    ['no key at all', JSON.stringify({ event: 'heartbeat', properties: {} })],
    ['a body that isn’t JSON', 'nope'],
    ['an array holding something else', JSON.stringify([event(), 'x'])],
  ])('refuses %s, asking PostHog nothing', async (_case, body) => {
    const { call, vendor } = setup()
    expect((await call(`${RELAY_PATHS.posthog}/e/`, { body })).status).toBe(403)
    expect(vendor).not.toHaveBeenCalled()
  })

  it('passes nothing while Kinopeer has no PostHog project', async () => {
    const vendor = fakeVendor()
    const response = await relay(new Request(`${ORIGIN}${RELAY_PATHS.posthog}/e/`, { method: 'POST', body: JSON.stringify({ api_key: '' }) }), {
      fetch: vendor,
      projects: { ...PROJECTS, posthogKey: '' },
    })
    expect(response.status).toBe(403)
    expect(vendor).not.toHaveBeenCalled()
  })

  it('reads the key in every form posthog-js sends: gzip, a form with JSON, base64 or base64 of gzip', async () => {
    const json = JSON.stringify({ api_key: KEY, batch: [event()] })
    const gzip = new Uint8Array(gzipSync(json))
    const base64 = Buffer.from(json).toString('base64')
    const gzipBase64 = Buffer.from(gzip).toString('base64url')
    const expected = { api_key: KEY, batch: [event()] }

    expect(await posthogPayload(gzip, 'text/plain')).toEqual(expected)
    expect(await posthogPayload(bytes(`data=${encodeURIComponent(json)}`), 'text/plain')).toEqual(expected)
    expect(await posthogPayload(bytes(`data=${encodeURIComponent(base64)}`), 'application/x-www-form-urlencoded')).toEqual(expected)
    expect(await posthogPayload(bytes(`data=${gzipBase64}&compression=base64`), 'application/x-www-form-urlencoded')).toEqual(expected)
  })

  it('sends a gzip body on as it came, compressed', async () => {
    const { call, calledInit } = setup()
    const gzip = new Uint8Array(gzipSync(JSON.stringify(event())))
    const response = await call(`${RELAY_PATHS.posthog}/e/?compression=gzip-js`, { body: gzip, headers: { 'Content-Type': 'text/plain' } })

    expect(response.status).toBe(200)
    expect(calledInit().body).toEqual(gzip)
  })

  it('reads nothing from a broken gzip, a form without data, data that isn’t base64, or a gzip that unpacks too large', async () => {
    const huge = new Uint8Array(gzipSync(`{"api_key":"${'x'.repeat(RELAY_MAX_DECODED_BYTES)}"}`))
    expect(await posthogPayload(new Uint8Array([0x1f, 0x8b, 1, 2, 3]), null)).toBeUndefined()
    expect(await posthogPayload(bytes('other=1'), 'application/x-www-form-urlencoded')).toBeUndefined()
    expect(await posthogPayload(bytes('data=***'), null)).toBeUndefined()
    expect(await posthogPayload(huge, null)).toBeUndefined()
  })

  it('finds every key wherever PostHog reads one', () => {
    expect(keysOf({ api_key: 'a', token: 'b', properties: { token: 'c' }, batch: [{ api_key: 'd', properties: { token: 'e' } }] })).toEqual(['a', 'b', 'c', 'd', 'e'])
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

    expect([...new Headers(calledInit().headers).keys()].sort()).toEqual(['content-encoding', 'content-type'])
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

  it('refuses a body over RELAY_MAX_BYTES, by its length or as it’s read', async () => {
    const { call, vendor } = setup()
    const large = new Uint8Array(RELAY_MAX_BYTES + 1)
    expect((await call(RELAY_PATHS.sentry, { body: large })).status).toBe(413)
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
    expect(isRelayPath('/relay/sentry/x')).toBe(false)
    expect(isRelayPath('/relay/posthog')).toBe(true)
  })

  it('answers 502 when the vendor can’t be reached, and 504 when it doesn’t answer in time', async () => {
    const unreachable = await relay(new Request(`${ORIGIN}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope(DSN) }), {
      projects: PROJECTS,
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
    expect(unreachable.status).toBe(502)
    const slow = await relay(new Request(`${ORIGIN}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope(DSN) }), {
      projects: PROJECTS,
      timeoutMs: 10,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error))),
    })
    expect(slow.status).toBe(504)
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
    expect(response.headers.get('x-sentry-rate-limits')).toBe('60:error')
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(String(vendor.mock.lastCall?.[0])).toBe('https://o1.ingest.de.sentry.test/api/42/envelope/')
    expect([...new Headers(vendor.mock.lastCall?.[1]?.headers).keys()]).toEqual(['content-type'])
  })

  it('refuses a body over RELAY_MAX_BYTES before reading it all, and closes the connection', async () => {
    const response = await fetch(`${base}${RELAY_PATHS.sentry}`, { method: 'POST', body: new Uint8Array(RELAY_MAX_BYTES + 1) })
    expect(response.status).toBe(413)
    expect(response.headers.get('connection')).toBe('close')
  })

  it('refuses a body that grows past RELAY_MAX_BYTES with no length given', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(RELAY_MAX_BYTES))
        controller.enqueue(new Uint8Array(1))
        controller.close()
      },
    })
    const response = await fetch(`${base}${RELAY_PATHS.sentry}`, { method: 'POST', body: stream, duplex: 'half' } as RequestInit)
    expect(response.status).toBe(413)
  })

  it('answers another method with a 405 and hands other paths on', async () => {
    expect((await fetch(`${base}${RELAY_PATHS.sentry}`)).status).toBe(405)
    expect(await (await fetch(`${base}/relay-ish`)).text()).toBe('next')
  })
})
