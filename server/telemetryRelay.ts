import type { IncomingMessage } from 'node:http'
import { POSTHOG_HOST, POSTHOG_PROJECT_KEY, RELAY_PATHS, SENTRY_DSN } from '../src/logic/telemetryConfig.ts'
import { abandoned } from './abandoned.ts'
import type { Middleware } from './prowlarr.ts'

/**
 * The telemetry relay: Sentry's envelopes and PostHog's capture calls, sent by the browser to
 * Kinopeer's own origin and forwarded from here to Kinopeer's own projects (#644), so ad blockers
 * don't block the vendors' domains, the Content-Security-Policy needs no new origin, and the vendors
 * see the relay's address rather than the browser's: Cloudflare's for the WebUI build, and for the
 * server build the server's, usually the same home address, which the projects' settings discard
 * (#643, #647). Kinopeer's server runs it as a route
 * (`telemetryRelayMiddleware`), and the relay worker for the WebUI build runs `relay` itself
 * (telemetry-relay/worker.ts), so it uses only what Node and Workers both have: `fetch`, `Request`,
 * `Response`, `AbortSignal`.
 *
 * It isn't an open relay: an envelope passes only for Kinopeer's Sentry DSN and goes only to that
 * DSN's host, and a PostHog call only with Kinopeer's project key, every key in its JSON, to PostHog
 * EU's capture paths. A request over RELAY_MAX_BYTES is refused. What goes on is an envelope as sent,
 * or a PostHog call's JSON written anew from what was checked, so PostHog reads nothing the relay
 * didn't (no query, whose `data` PostHog would read in place of the body, and no `Content-Encoding`),
 * with `Content-Type` and nothing else: no cookie, no `Authorization`, no `X-Forwarded-For` or other
 * header that carries the client's address. The worker alone adds to a PostHog call: the country
 * (`eventProperties`).
 */

/** The projects the relay passes: Kinopeer's own (src/logic/telemetryConfig.ts), apart for tests. */
export interface RelayProjects {
  sentryDsn: string
  posthogKey: string
  posthogHost: string
}

export const RELAY_PROJECTS: RelayProjects = { sentryDsn: SENTRY_DSN, posthogKey: POSTHOG_PROJECT_KEY, posthogHost: POSTHOG_HOST }

/**
 * The largest body passed on, in bytes. An error with its breadcrumbs or a batch of events is a few
 * kilobytes, a transaction with its spans tens; the SDKs drop what doesn't go through.
 */
export const RELAY_MAX_BYTES = 512 * 1024

/** How long the vendor has to start answering before the relay gives the call up with a 504; its body may take longer. */
export const RELAY_TIMEOUT_MS = 15_000

/**
 * PostHog's capture paths, the only ones passed on: `/i/v0/e/` takes an event, `/batch/` a batch
 * (PostHog's capture API), which Kinopeer's own client sends as JSON. Feature flags, remote config
 * and posthog-js's scripts aren't telemetry Kinopeer sends, so they aren't passed.
 */
const POSTHOG_PATHS = new Set(['/i/v0/e', '/batch'])


/** The vendors' response headers passed on: what the answer is, and Sentry's and PostHog's waits. */
const RESPONSE_HEADERS = ['content-type', 'retry-after', 'x-sentry-rate-limits']

export interface RelayDeps {
  fetch?: typeof fetch
  projects?: RelayProjects
  /**
   * Set on every usage event passed to PostHog, in place of the event's own; undefined takes the
   * event's own away. The worker's (telemetry-relay/worker.ts): Kinopeer's server sets none.
   */
  eventProperties?: Record<string, unknown>
  /** Aborts the call to the vendor: the browser's request is gone. */
  signal?: AbortSignal
}

/** Whether `relay` forwards a call to `path`: Sentry's, or one of PostHog's capture paths. */
export function isRelayTarget(path: string): boolean {
  return path === RELAY_PATHS.sentry || (path.startsWith(`${RELAY_PATHS.posthog}/`) && isCapturePath(path.slice(RELAY_PATHS.posthog.length)))
}

/** Whether `path` (after the PostHog prefix) is a capture path, with or without its trailing slash. */
function isCapturePath(path: string): boolean {
  return POSTHOG_PATHS.has(path.replace(/\/$/, ''))
}

/** Whether `path` is the relay's, which `relay` answers whatever it is. */
export function isRelayPath(path: string): boolean {
  return path === RELAY_PATHS.sentry || path.startsWith(`${RELAY_PATHS.posthog}/`)
}

const UNREACHABLE = 'The service could not be reached'

/** The relay's answer when the vendor can't be reached or its answer broke off. */
function unreachable(): Response {
  return fail(502, UNREACHABLE)
}

/** A plain-text answer of the relay's own, never kept; the worker answers with it too. */
export function fail(status: number, message: string, headers: Record<string, string> = {}): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers } })
}

const TARGET_REFUSALS = { 400: 'The body could not be read', 403: "Not Kinopeer's project", 404: 'Not found' } as const

/** The request's answer from the relay; a path that isn't the relay's (`isRelayPath`) gets a 404. */
export async function relay(request: Request, deps: RelayDeps = {}): Promise<Response> {
  const url = new URL(request.url)
  if (!isRelayPath(url.pathname)) return fail(404, 'Not found')
  if (request.method !== 'POST') return fail(405, 'Method not allowed', { Allow: 'POST' })
  const body = await readBody(request, RELAY_MAX_BYTES)
  if (body === 'too-large') return fail(413, 'Too large')
  if (body === 'unreadable') return fail(400, 'The body could not be read')
  const projects = deps.projects ?? RELAY_PROJECTS
  const target =
    url.pathname === RELAY_PATHS.sentry
      ? sentryTarget(body, projects.sentryDsn)
      : posthogTarget(url.pathname.slice(RELAY_PATHS.posthog.length), body, projects, deps.eventProperties)
  if (typeof target === 'number') return fail(target, TARGET_REFUSALS[target])
  const headers = new Headers()
  const type = target.type ?? request.headers.get('content-type')
  if (type) headers.set('Content-Type', type)
  // The time limit covers the wait for the answer to start, not its body, which the caller reads later.
  let timedOut = false
  const timer = new AbortController()
  const timeout = setTimeout(() => {
    timedOut = true
    timer.abort()
  }, RELAY_TIMEOUT_MS)
  let upstream: Response
  try {
    upstream = await (deps.fetch ?? fetch)(target.url, {
      method: 'POST',
      headers,
      body: target.body,
      redirect: 'manual',
      signal: AbortSignal.any([timer.signal, ...(deps.signal ? [deps.signal] : [])]),
    })
  } catch {
    return timedOut ? fail(504, 'No answer from the service') : unreachable()
  } finally {
    clearTimeout(timeout)
  }
  const answer = new Headers({ 'Cache-Control': 'no-store' })
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) answer.set(name, value)
  }
  return new Response(upstream.body, { status: upstream.status, headers: answer })
}

/** The body of `request`, or why it isn't read: over `max` bytes (the rest isn't read), or broken off. */
async function readBody(request: Request, max: number): Promise<Uint8Array | 'too-large' | 'unreadable'> {
  if (Number(request.headers.get('content-length')) > max) {
    await request.body?.cancel()
    return 'too-large'
  }
  if (!request.body) return new Uint8Array()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > max) {
        await reader.cancel()
        return 'too-large'
      }
      chunks.push(value)
    }
  } catch {
    return 'unreadable'
  }
  return concat(chunks, size)
}

/** Where a checked request goes, and the body and type it goes with when they aren't the request's own. */
interface Target {
  url: string
  body: Uint8Array | string
  type?: string
}

/** `chunks` as one array of `size` bytes, without Node's Buffer, which Workers lack. */
function concat(chunks: Uint8Array[], size: number): Uint8Array {
  const all = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    all.set(chunk, offset)
    offset += chunk.byteLength
  }
  return all
}

/** A Sentry DSN's parts the relay compares, or undefined for one that isn't a DSN. */
function dsnParts(dsn: unknown): { key: string; host: string; project: string } | undefined {
  let url: URL
  try {
    // Anything but a string reads as one that isn't a URL, or as a URL that isn't https.
    url = new URL(dsn as string)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:') return undefined
  return { key: url.username, host: url.host, project: url.pathname.split('/').pop() ?? '' }
}

/**
 * Where an envelope goes: its header (the first line, which the SDK gives the DSN when it sends
 * through a tunnel) names Kinopeer's DSN, so it goes to that DSN's envelope endpoint; else 403.
 */
export function sentryTarget(body: Uint8Array, allowedDsn: string): Target | 403 {
  const end = body.indexOf(0x0a)
  // Only the first line is decoded: the items after it may be large and binary (replays, attachments).
  const header = parseJson(new TextDecoder().decode(end === -1 ? body : body.subarray(0, end))) as { dsn?: unknown } | null | undefined
  const allowed = dsnParts(allowedDsn)
  const sent = dsnParts(header?.dsn)
  if (!allowed || !sent || sent.key !== allowed.key || sent.host !== allowed.host || sent.project !== allowed.project) return 403
  return { url: `https://${allowed.host}/api/${allowed.project}/envelope/`, body }
}

/**
 * Where a PostHog call goes: a capture path (else 404) whose JSON carries Kinopeer's project key, and
 * no other key anywhere in it (else 403), to the same path on PostHog EU, as that JSON written anew,
 * so PostHog reads what the relay checked (a key given twice reads as its last, as JSON.parse
 * reads it), with no query. Numbers go as JSON.parse reads them, so an integer past 2^53 loses its
 * last digits, and a client sends such ids as strings. Each event gets `eventProperties`, when given.
 */
function posthogTarget(path: string, body: Uint8Array, projects: RelayProjects, eventProperties?: Record<string, unknown>): Target | 400 | 403 | 404 {
  if (!isCapturePath(path)) return 404
  const payload = parseJson(new TextDecoder().decode(body))
  const keys = keysOf(payload)
  if (!projects.posthogKey || !keys?.length || keys.some((key) => key !== projects.posthogKey)) return 403
  let json: string
  try {
    json = JSON.stringify(eventProperties ? withProperties(payload, eventProperties) : payload)
  } catch {
    // Nesting JSON.parse read but JSON.stringify can't write again, which PostHog refuses too.
    return 400
  }
  return { url: `${projects.posthogHost}${path}`, body: json, type: 'application/json' }
}

/** JSON's value, or undefined for text that isn't JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A payload `keysOf` read (an event, an array of them or a batch) with `added` set on each event's properties. */
function withProperties(payload: unknown, added: Record<string, unknown>): unknown {
  const withAdded = (event: Record<string, unknown>) => ({ ...event, properties: { ...(isRecord(event.properties) ? event.properties : {}), ...added } })
  if (Array.isArray(payload)) return payload.map(withAdded)
  const body = payload as Record<string, unknown>
  return Array.isArray(body.batch) ? { ...body, batch: body.batch.map(withAdded) } : withAdded(body)
}

/**
 * Every project key a PostHog payload carries, wherever PostHog reads one (its capture service reads
 * `api_key` and `$token` as `token`): `api_key`, `token` or `$token` on the body and on each event (of
 * an array, or a body's `batch`), and `token` or `$token` in an event's `properties`. A key that isn't
 * a string is kept as it is, so it never equals Kinopeer's. Undefined when the payload isn't an
 * event, an array of them or a batch.
 */
export function keysOf(payload: unknown): unknown[] | undefined {
  const events = Array.isArray(payload) ? payload : isRecord(payload) ? [payload, ...(Array.isArray(payload.batch) ? payload.batch : [])] : undefined
  if (!events) return undefined
  const keys: unknown[] = []
  for (const event of events) {
    if (!isRecord(event)) return undefined
    const properties = isRecord(event.properties) ? event.properties : {}
    for (const key of [event.api_key, event.token, event.$token, properties.token, properties.$token]) if (key !== undefined) keys.push(key)
  }
  return keys
}

/**
 * The relay as a route of Kinopeer's server, not behind Kinopeer's own login, so errors on the
 * sign-in screen are reported too, which costs nothing, since it passes only to Kinopeer's projects
 * what anyone can send them directly. The body is read here up to RELAY_MAX_BYTES, so a larger one
 * is refused without reading the rest, and the connection is closed.
 */
export function telemetryRelayMiddleware(deps: Omit<RelayDeps, 'signal'> = {}): Middleware {
  return (request, response, next) => {
    const url = new URL(request.url ?? '/', 'http://kinopeer')
    if (!isRelayPath(url.pathname)) return next()
    const signal = abandoned(response)
    void (async () => {
      // Answered here, since a Request can't be made with some methods (TRACE) at all.
      const body = request.method === 'POST' ? await readRequest(request, RELAY_MAX_BYTES) : 'not-post'
      const type = request.headers['content-type']
      const answer =
        body === 'not-post'
          ? fail(405, 'Method not allowed', { Allow: 'POST' })
          : body
            ? await relay(new Request(url, { method: 'POST', headers: type ? { 'Content-Type': type } : {}, body }), { ...deps, signal })
            : fail(413, 'Too large')
      // The body first: a vendor whose body breaks off then leaves no status or header of its own
      // (its waits among them) on the 502 below.
      const sent = new Uint8Array(await answer.arrayBuffer())
      response.statusCode = answer.status
      answer.headers.forEach((value, name) => response.setHeader(name, value))
      if (!body) response.setHeader('Connection', 'close')
      response.end(sent)
    })().catch(() => {
      const failed = unreachable()
      response.statusCode = failed.status
      failed.headers.forEach((value, name) => response.setHeader(name, value))
      response.end(UNREACHABLE)
    })
  }
}

/** A Node request's body, or undefined once it's over `max` bytes (the rest isn't read). */
async function readRequest(request: IncomingMessage, max: number): Promise<Uint8Array | undefined> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > max) return undefined
    chunks.push(chunk)
  }
  return concat(chunks, size)
}
