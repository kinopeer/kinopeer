import { breadcrumbsIntegration, close, defaultStackParser, flush, makeFetchTransport, type BrowserOptions, type ErrorEvent } from '@sentry/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { TMDB_API } from '../api/tmdb/direct'
import { environmentOf } from '../logic/errorReports'
import { RELAY_PATHS, TELEMETRY_RELAY } from '../logic/telemetryConfig'
import { TELEMETRY_PROJECTS } from '../test/fixtures'
import { LOAD_EVERY_MS, MAX_BREADCRUMBS, exampleErrorReport, reportRenderError, startErrorReports, type ErrorReportsDeps } from './errorReports'

// The real SDK, its breadcrumbs integration watched for the options it's given.
vi.mock('@sentry/react', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@sentry/react')>()
  return { ...sdk, breadcrumbsIntegration: vi.fn(sdk.breadcrumbsIntegration) }
})

const PAGE = 'http://192.168.1.10:8080/#/title/movie/603?q=The%20Matrix'

/** Starts the reports with a fake start of the SDK's client, and the options it was given. */
function start(deps: Partial<ErrorReportsDeps> = {}): BrowserOptions {
  const client = vi.fn()
  startErrorReports({ consent: () => ({ errors: true, installId: 'install-1' }), version: '1.3.0', webui: false, dsn: TELEMETRY_PROJECTS.sentryDsn, url: () => PAGE, start: client, tracing: vi.fn(), ...deps })
  expect(client).toHaveBeenCalledOnce()
  return client.mock.calls[0][0] as BrowserOptions
}

const EVENT = { type: undefined, message: 'The Matrix', exception: { values: [{ type: 'TypeError', value: 'Failed to fetch' }] } } as ErrorEvent

describe('startErrorReports', () => {
  it('starts nothing without a DSN, until Kinopeer’s Sentry project exists', () => {
    const client = vi.fn()
    startErrorReports({ consent: () => ({ errors: true }), version: '1.3.0', webui: false, dsn: '', start: client })
    expect(client).not.toHaveBeenCalled()
  })

  it('starts nothing in a build that isn’t official (#838)', () => {
    const client = vi.fn()
    startErrorReports({ consent: () => ({ errors: true }), version: '1.3.0', webui: false, silent: true, dsn: TELEMETRY_PROJECTS.sentryDsn, start: client })
    expect(client).not.toHaveBeenCalled()
  })

  it('sends the event under the route of the page’s own address', () => {
    window.history.pushState({}, '', '/title/movie/603?q=The%20Matrix')
    onTestFinished(() => window.history.pushState({}, '', '/'))
    expect(start({ url: undefined }).beforeSend?.(EVENT, {})).toMatchObject({ transaction: '/title/movie/:id' })
  })

  // How a page's path is read is pageOf's (src/logic/errorReports.test.ts); here, that the build is
  // handed to it, and the page so read to the event's route and the breadcrumbs' scrubber.
  it('reads the page as its build serves it: the WebUI build under a reverse proxy’s path, for the event and its breadcrumbs', () => {
    const page = 'https://nas.example.org/johns-qbit/'
    const webui = start({ webui: true, url: () => page })
    expect(webui.beforeSend?.(EVENT, {})).toMatchObject({ transaction: '/' })
    expect(webui.beforeBreadcrumb?.({ category: 'fetch', data: { method: 'GET', url: `${page}api/v2/sync/maindata` } })).toMatchObject({ data: { url: '/api/v2/sync/maindata' } })
    expect(start({ webui: false, url: () => page }).beforeSend?.(EVENT, {})).toMatchObject({ transaction: '/johns-qbit' })
  })

  it.each([
    [false, '/relay/sentry'],
    [true, 'https://relay.kinopeer.com/relay/sentry'],
  ])('sends the build’s envelopes through its relay (WebUI: %s)', (webui, tunnel) => {
    expect(start({ webui }).tunnel).toBe(tunnel)
  })

  it.each([
    [false, '/relay'],
    [true, 'https://relay.kinopeer.com/relay'],
  ])('starts request tracing with the build’s page and services, its relay’s calls without spans (WebUI: %s)', (webui, relay) => {
    const tracing = vi.fn()
    start({ webui, tracing, version: '1.3.0+abc1234' })
    expect(tracing).toHaveBeenCalledWith(expect.objectContaining({ build: webui ? 'webui' : 'app', version: '1.3.0+abc1234', dsn: TELEMETRY_PROJECTS.sentryDsn, services: { tmdb: TMDB_API, tmdbProxy: __TMDB_PROXY__, relay } }))
  })

  // Which version is an edge build is environmentOf's (src/logic/errorReports.test.ts).
  it('names the version and its environment', () => {
    expect(start({ version: '1.3.0+abc1234' })).toMatchObject({ release: '1.3.0+abc1234', environment: environmentOf('1.3.0+abc1234') })
    expect(start()).toMatchObject({ release: '1.3.0', environment: environmentOf('1.3.0') })
  })

  it('takes only the integrations listed: no session, console, clicks or wrapped APIs', () => {
    const options = start()
    expect((options.integrations as { name: string }[]).map((integration) => integration.name)).toEqual(['GlobalHandlers', 'LinkedErrors', 'Dedupe', 'HttpContext', 'Breadcrumbs'])
  })

  it('starts the client with what `init` would add: the transport and the stack’s parser', () => {
    expect(start()).toMatchObject({ transport: makeFetchTransport, stackParser: defaultStackParser })
  })

  it('takes breadcrumbs only of pages and calls: no clicks or key presses, which carry the page’s text', () => {
    start()
    expect(breadcrumbsIntegration).toHaveBeenCalledWith({ dom: false, sentry: false, fetch: true, xhr: true, history: true })
  })

  it('collects no user fields, cookies, query parameters, bodies or headers but the User-Agent, and sends no outcome counts', () => {
    expect(start()).toMatchObject({
      dataCollection: { userInfo: false, cookies: false, httpHeaders: { request: { allow: ['User-Agent'] }, response: false }, urlQueryParams: false, httpBodies: [] },
      sendClientReports: false,
      maxBreadcrumbs: MAX_BREADCRUMBS,
    })
  })

  it.each([
    ['while the switch isn’t known', undefined],
    ['with error reports off', { errors: false }],
  ])('sends no event %s', (_, consent) => {
    expect(start({ consent: () => consent }).beforeSend?.(EVENT, {})).toBeNull()
  })

  it('sends the event scrubbed, under the page’s route, with the install ID read for each event', () => {
    let consent: { errors: boolean; installId: string | null } = { errors: true, installId: 'install-1' }
    const options = start({ webui: true, consent: () => consent })
    expect(options.beforeSend?.(EVENT, {})).toMatchObject({
      transaction: '/title/movie/:id',
      tags: { build: 'webui' },
      user: { id: 'install-1' },
      exception: { values: [{ type: 'TypeError', value: 'Failed to fetch' }] },
    })
    expect(options.beforeSend?.(EVENT, {})).not.toHaveProperty('message')
    consent = { errors: true, installId: null }
    expect(options.beforeSend?.(EVENT, {})).not.toHaveProperty('user')
  })

  it('reads the switch for each event, so turning it off stops the next one', () => {
    let consent = { errors: true }
    const options = start({ consent: () => consent })
    expect(options.beforeSend?.(EVENT, {})).not.toBeNull()
    consent = { errors: false }
    expect(options.beforeSend?.(EVENT, {})).toBeNull()
  })

  it('learns the switch when an error comes while it isn’t known, and sends the error if it’s on then', async () => {
    let consent: { errors: boolean } | undefined
    const load = vi.fn(async () => {
      consent = { errors: true }
    })
    const options = start({ consent: () => consent, load })
    await expect(options.beforeSend?.(EVENT, {})).resolves.toMatchObject({ transaction: '/title/movie/:id' })
    expect(load).toHaveBeenCalledOnce()
  })

  it('drops the error when the switch is off, or still unknown, once learned', async () => {
    const off = start({ consent: () => undefined, load: async () => {} })
    await expect(off.beforeSend?.(EVENT, {})).resolves.toBeNull()
    let consent: { errors: boolean } | undefined
    const turnedOff = start({ consent: () => consent, load: async () => void (consent = { errors: false }) })
    await expect(turnedOff.beforeSend?.(EVENT, {})).resolves.toBeNull()
  })

  it(`asks for the switch again only ${LOAD_EVERY_MS / 1000} s after it last asked, so errors in a loop don’t ask with each`, async () => {
    let at = 0
    const load = vi.fn(async () => {})
    const options = start({ consent: () => undefined, load, now: () => at })
    await options.beforeSend?.(EVENT, {})
    at = LOAD_EVERY_MS - 1
    expect(options.beforeSend?.(EVENT, {})).toBeNull()
    expect(load).toHaveBeenCalledOnce()
    at = LOAD_EVERY_MS
    void options.beforeSend?.(EVENT, {})
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('sends each error that comes while the switch is being learned, once it’s on, asking once however long it takes', async () => {
    let at = 0
    let consent: { errors: boolean } | undefined
    let learn = () => {}
    const load = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          learn = () => {
            consent = { errors: true }
            resolve()
          }
        }),
    )
    const options = start({ consent: () => consent, load, now: () => at })
    const first = options.beforeSend?.(EVENT, {})
    at = LOAD_EVERY_MS
    const second = options.beforeSend?.(EVENT, {})
    learn()
    await expect(first).resolves.toMatchObject({ transaction: '/title/movie/:id' })
    await expect(second).resolves.toMatchObject({ transaction: '/title/movie/:id' })
    expect(load).toHaveBeenCalledOnce()
  })

  it('sends an error that waited for the switch under the page it came on', async () => {
    let page = PAGE
    let consent: { errors: boolean } | undefined
    let learn = () => {}
    const load = () =>
      new Promise<void>((resolve) => {
        learn = () => {
          consent = { errors: true }
          resolve()
        }
      })
    const sent = start({ consent: () => consent, load, url: () => page }).beforeSend?.(EVENT, {})
    page = 'http://192.168.1.10:8080/#/settings'
    learn()
    await expect(sent).resolves.toMatchObject({ transaction: '/title/movie/:id' })
  })

  it('asks nothing while the switch is known', () => {
    const load = vi.fn(async () => {})
    expect(start({ consent: () => ({ errors: false }), load }).beforeSend?.(EVENT, {})).toBeNull()
    expect(load).not.toHaveBeenCalled()
  })

  // How a service's calls are read is routeOfUrl's (src/logic/errorReports.test.ts); here, which services the page hands it.
  it('reads the calls to Kinopeer’s own services from their API’s path, TMDB’s and the relay’s', () => {
    const options = start({ webui: true, url: () => 'https://nas.example.org/' })
    const route = (url: string) => (options.beforeBreadcrumb!({ category: 'fetch', data: { method: 'GET', url } }) as { data: { url: string } }).data.url
    // From the constants the builds call them by, so a change of a path can't leave these routes behind.
    expect(route(`${TMDB_API}/movie/603`)).toBe('/:id/movie/:id')
    expect(route(`${TELEMETRY_RELAY}${RELAY_PATHS.posthog}/batch/`)).toBe(`${RELAY_PATHS.posthog}/batch`)
  })

  it('keeps a breadcrumb only scrubbed', () => {
    const options = start()
    expect(options.beforeBreadcrumb?.({ category: 'ui.click', message: 'Download The Matrix' })).toBeNull()
    expect(options.beforeBreadcrumb?.({ category: 'navigation', data: { from: '/search?q=x', to: '/settings' } })).toEqual({ category: 'navigation', data: { from: '/search', to: '/settings' } })
  })
})

describe('the SDK as started', () => {
  afterEach(async () => {
    await close()
  })

  it('sends nothing as it starts, and a scrubbed envelope to the relay for an error', async () => {
    const relay = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', relay)
    startErrorReports({ consent: () => ({ errors: true, installId: 'install-1' }), version: '1.3.0', webui: false, dsn: TELEMETRY_PROJECTS.sentryDsn, url: () => PAGE })
    await flush(1000)
    expect(relay).not.toHaveBeenCalled()
    reportRenderError(new Error('No releases for The Matrix'))
    await flush(1000)
    expect(relay).toHaveBeenCalledOnce()
    const [url, init] = relay.mock.calls[0]
    expect(String(url)).toBe('/relay/sentry')
    // The client resolves a tunnel on the page's origin to the envelope's own type, as `init` would.
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/x-sentry-envelope')
    const [header, , body] = String(init?.body).split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(header).toMatchObject({ dsn: TELEMETRY_PROJECTS.sentryDsn })
    expect(body).toMatchObject({
      sdk: { settings: { infer_ip: 'never' } },
      transaction: '/title/movie/:id',
      user: { id: 'install-1' },
      // The integrations ran (`httpContextIntegration` adds the request): the client was started, not only made.
      request: { headers: { 'User-Agent': navigator.userAgent } },
      exception: { values: [{ type: 'Error', mechanism: { type: 'react', handled: true } }] },
    })
    expect(String(init?.body)).not.toMatch(/Matrix|192\.168/)
    // Settings' example names the SDK as the sent event does: the browser client's, not React's.
    expect(exampleErrorReport('install-1')).toMatchObject({ sdk: body.sdk as Record<string, unknown> })
  })
})

describe('exampleErrorReport', () => {
  it.each<[string, Partial<ErrorReportsDeps>]>([
    ['no DSN', { dsn: '' }],
    ['a build that isn’t official', { silent: true }],
  ])('makes none where the reports don’t start: %s', async (_, deps) => {
    vi.resetModules()
    const fresh = await import('./errorReports')
    fresh.startErrorReports({ consent: () => ({ errors: true }), version: '1.3.0', webui: false, dsn: TELEMETRY_PROJECTS.sentryDsn, start: vi.fn(), ...deps })
    expect(fresh.exampleErrorReport('install-1')).toBeUndefined()
  })

  it('scrubs it against the page, build and version the reports send with, at the page’s address now', () => {
    let address = 'http://192.168.1.10:8080/proxy/#/title/movie/603'
    start({ webui: true, version: '1.3.0+abc1234', url: () => address })
    address = 'http://192.168.1.10:8080/proxy/#/settings?tab=privacy'
    const report = exampleErrorReport('install-2', 1_765_000_000_000)
    expect(report).toMatchObject({
      timestamp: 1_765_000_000,
      release: '1.3.0+abc1234',
      environment: 'edge',
      transaction: '/settings',
      tags: { build: 'webui' },
      user: { id: 'install-2' },
      sdk: { name: 'sentry.javascript.browser', settings: { infer_ip: 'never' } },
      request: { headers: { 'User-Agent': navigator.userAgent } },
      breadcrumbs: [{ data: { from: '/title/movie/:id', to: '/settings' } }, { data: { url: '/api/v2/torrents/properties' } }],
    })
    expect(JSON.stringify(report)).not.toMatch(/proxy|Matrix|hash=/)
    // Its frame is in the file this code came in, the page's own script, as a real report's is since
    // #663 stamps the builds: here the module's own file, in a build an `/assets/` chunk (e2e).
    const own = 'app:///src/telemetry/errorReports.ts'
    expect(report).toMatchObject({ exception: { values: [{ stacktrace: { frames: [{ abs_path: own, filename: own }] } }] }, debug_meta: { images: [{ code_file: own }] } })
    // Random IDs as Sentry has them: 32 hex digits, a span's 16.
    expect(report).toMatchObject({ event_id: expect.stringMatching(/^[\da-f]{32}$/), contexts: { trace: { trace_id: expect.stringMatching(/^[\da-f]{32}$/), span_id: expect.stringMatching(/^[\da-f]{16}$/) } } })
  })

  // `crypto.randomUUID` is only there in a secure context: not on a LAN address over plain HTTP, as Umbrel's.
  it('makes its IDs without crypto.randomUUID, which a page over plain HTTP doesn’t have', () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    start()
    expect(exampleErrorReport(null)).toMatchObject({ event_id: expect.stringMatching(/^[\da-f]{32}$/), contexts: { trace: { span_id: expect.stringMatching(/^[\da-f]{16}$/) } } })
  })

  it('goes without a user when the reports have no install ID, and reads the server build’s own calls as they are', () => {
    start({ webui: false, url: () => 'http://nas.example.org/settings' })
    const report = exampleErrorReport(null)
    expect(report).not.toHaveProperty('user')
    expect(report).toMatchObject({ transaction: '/settings', tags: { build: 'app' }, breadcrumbs: [{ data: { from: '/title/movie/:id' } }, { data: { url: '/qbt/api/v2/torrents/properties' } }] })
  })
})
