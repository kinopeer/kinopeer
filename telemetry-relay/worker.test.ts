import { describe, expect, it, vi } from 'vitest'
import { RELAY_PATHS } from '../src/logic/telemetryConfig.ts'
import { TELEMETRY_PROJECTS } from '../src/test/fixtures.ts'
import worker, { handle, type Env } from './worker.ts'

const RELAY = 'https://relay.example.test'
const PROJECTS = TELEMETRY_PROJECTS
const DSN = PROJECTS.sentryDsn
const LAN_PAGE = 'http://192.168.1.10:8080'
const envelope = `${JSON.stringify({ dsn: DSN })}\n{"type":"event"}\n{}`

/** A rate limiter that lets every call through, noting the keys it counted. */
function limiter(success = true) {
  return { limit: vi.fn(async (_options: { key: string }) => ({ success })) }
}

function setup(env: Env = { LIMITER: limiter() }) {
  const vendor = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200, headers: { 'X-Sentry-Rate-Limits': '60:error' } }))
  const call = (path: string, init: RequestInit = {}) => handle(new Request(`${RELAY}${path}`, { method: 'POST', ...init }), env, { fetch: vendor, projects: PROJECTS })
  /** A call as Cloudflare hands it over, with the country it knows the caller's address by. */
  const callFrom = (country: unknown, path: string, body: string) =>
    handle(Object.assign(new Request(`${RELAY}${path}`, { method: 'POST', body }), { cf: { country } }), env, { fetch: vendor, projects: PROJECTS })
  const sentBody = () => vendor.mock.calls[0]?.[1]?.body
  return { call, callFrom, vendor, sentBody }
}

describe('telemetry relay worker', () => {
  it('relays an envelope for Kinopeer’s DSN, as Kinopeer’s server does', async () => {
    const { call, vendor } = setup()
    const response = await call(RELAY_PATHS.sentry, { body: envelope })

    expect(response.status).toBe(200)
    expect(String(vendor.mock.calls[0]?.[0])).toBe('https://o1.ingest.de.sentry.test/api/42/envelope/')
  })

  it('gives each usage event of a batch the caller’s country, and has PostHog look for none by Cloudflare’s address', async () => {
    const { callFrom, sentBody } = setup()
    const batch = [
      { event: '$pageview', properties: { $pathname: '/' } },
      { event: 'heartbeat', properties: { build: 'webui' } },
    ]
    await callFrom('RS', `${RELAY_PATHS.posthog}/batch/`, JSON.stringify({ api_key: PROJECTS.posthogKey, batch }))

    expect(JSON.parse(String(sentBody()))).toEqual({
      api_key: PROJECTS.posthogKey,
      batch: [
        { event: '$pageview', properties: { $pathname: '/', $geoip_country_code: 'RS', $geoip_disable: true } },
        { event: 'heartbeat', properties: { build: 'webui', $geoip_country_code: 'RS', $geoip_disable: true } },
      ],
    })
  })

  // Cloudflare says XX for an address it knows no country of, and T1 for Tor.
  it.each([['XX'], ['T1'], [null], [undefined]])('sends no country where Cloudflare gives %s, nor one the page claims, and still has PostHog look for none', async (country) => {
    const { callFrom, sentBody } = setup()
    const event = { event: 'heartbeat', api_key: PROJECTS.posthogKey, properties: { $geoip_country_code: 'US' } }
    await callFrom(country, `${RELAY_PATHS.posthog}/i/v0/e/`, JSON.stringify(event))

    expect(JSON.parse(String(sentBody()))).toEqual({ ...event, properties: { $geoip_disable: true } })
  })

  it('leaves an error report as the page sent it, with no country', async () => {
    const { callFrom, sentBody } = setup()
    await callFrom('RS', RELAY_PATHS.sentry, envelope)

    expect(new TextDecoder().decode(sentBody() as Uint8Array)).toBe(envelope)
  })

  it('gives a page on a private origin CORS headers that let it read the answer and the waits', async () => {
    const { call } = setup()
    const response = await call(RELAY_PATHS.sentry, { body: envelope, headers: { Origin: LAN_PAGE } })

    expect(response.headers.get('access-control-allow-origin')).toBe(LAN_PAGE)
    expect(response.headers.get('access-control-expose-headers')).toBe('Retry-After, X-Sentry-Rate-Limits')
    expect(response.headers.get('vary')).toBe('Origin')
    expect(response.headers.get('access-control-allow-methods')).toBeNull()
  })

  it('gives a page on a public origin no CORS headers', async () => {
    const { call } = setup()
    const response = await call(RELAY_PATHS.sentry, { body: envelope, headers: { Origin: 'https://example.com' } })

    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(response.headers.get('vary')).toBe('Origin')
  })

  it.each([RELAY_PATHS.sentry, `${RELAY_PATHS.posthog}/batch/`])('answers a private page’s preflight for a JSON POST to %s without the limit or the vendors', async (path) => {
    const env = { LIMITER: limiter() }
    const { call, vendor } = setup(env)
    const response = await call(path, { method: 'OPTIONS', headers: { Origin: LAN_PAGE, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } })

    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe(LAN_PAGE)
    expect(response.headers.get('access-control-allow-methods')).toBe('POST')
    expect(response.headers.get('access-control-allow-headers')).toBe('Content-Type')
    expect(response.headers.get('access-control-max-age')).toBe('7200')
    expect(response.headers.get('allow')).toBe('POST, OPTIONS')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(env.LIMITER.limit).not.toHaveBeenCalled()
    expect(vendor).not.toHaveBeenCalled()
  })

  it.each(['/other', `${RELAY_PATHS.posthog}/flags/`])('admits no preflight for %s, which the relay doesn’t pass', async (path) => {
    const { call } = setup()
    const response = await call(path, { method: 'OPTIONS', headers: { Origin: LAN_PAGE, 'Access-Control-Request-Method': 'POST' } })

    expect(response.status).toBe(404)
    expect(response.headers.get('access-control-allow-methods')).toBeNull()
  })

  it('gives a public page’s preflight nothing that admits the POST', async () => {
    const { call } = setup()
    const response = await call(`${RELAY_PATHS.posthog}/batch/`, { method: 'OPTIONS', headers: { Origin: 'https://example.com' } })

    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(response.headers.get('access-control-allow-methods')).toBeNull()
  })

  it('counts calls by the caller’s IP, an IPv6 one by its /64, and answers 429 over the limit, asking the vendors nothing', async () => {
    const allowing = { LIMITER: limiter() }
    await setup(allowing).call(RELAY_PATHS.sentry, { body: envelope, headers: { 'CF-Connecting-IP': '2001:db8:1:2:3:4:5:6' } })
    expect(allowing.LIMITER.limit).toHaveBeenCalledWith({ key: '2001:db8:1:2::/64' })

    const refusing = { LIMITER: limiter(false) }
    const { call, vendor } = setup(refusing)
    const response = await call(RELAY_PATHS.sentry, { body: envelope, headers: { Origin: LAN_PAGE } })
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('60')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(response.headers.get('access-control-allow-origin')).toBe(LAN_PAGE)
    // A refusal isn't a preflight's answer.
    expect(response.headers.get('access-control-allow-methods')).toBeNull()
    expect(vendor).not.toHaveBeenCalled()
  })

  it('counts a call that comes without an address as one caller', async () => {
    const env = { LIMITER: limiter() }
    await setup(env).call(RELAY_PATHS.sentry, { body: envelope })
    expect(env.LIMITER.limit).toHaveBeenCalledWith({ key: 'unknown' })
  })

  it('refuses to relay without its rate limiter, rather than relay without a limit', async () => {
    const { call, vendor } = setup({})
    const response = await call(RELAY_PATHS.sentry, { body: envelope, headers: { Origin: LAN_PAGE } })
    expect(response.status).toBe(500)
    expect(response.headers.get('access-control-allow-origin')).toBe(LAN_PAGE)
    expect(response.headers.get('access-control-allow-methods')).toBeNull()
    expect(vendor).not.toHaveBeenCalled()
  })

  it('answers through `fetch` with Kinopeer’s projects, which pass nothing until they exist', async () => {
    const response = await worker.fetch(new Request(`${RELAY}${RELAY_PATHS.sentry}`, { method: 'POST', body: envelope }), { LIMITER: limiter() })
    expect(response.status).toBe(403)
  })
})
