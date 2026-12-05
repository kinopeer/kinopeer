import type { IncomingMessage } from 'node:http'
import { POSTHOG_HOST, POSTHOG_PROJECT_KEY, RELAY_PATHS, SENTRY_DSN } from '../src/logic/telemetryProjects.ts'
import { abandoned } from './abandoned.ts'
import type { Middleware } from './prowlarr.ts'

/**
 * The telemetry relay: Sentry's envelopes and PostHog's capture calls, sent by the browser to
 * Kinopeer's own origin and forwarded from here to Kinopeer's own projects (#644), so ad blockers
 * don't block the vendors' domains, the Content-Security-Policy needs no new origin, and the vendors
 * see the relay's address rather than each browser's. Kinopeer's server runs it as a route
 * (`telemetryRelayMiddleware`), and the relay worker for the WebUI build runs `relay` itself
 * (telemetry-relay/worker.ts), so it uses only what Node and Workers both have: `fetch`, `Request`,
 * `Response`, `DecompressionStream`, `atob`.
 *
 * It isn't an open relay: an envelope passes only for Kinopeer's Sentry DSN and goes only to that
 * DSN's host, and a PostHog call only with Kinopeer's project key, every key in it, to PostHog EU's
 * capture paths. A request over RELAY_MAX_BYTES is refused. What goes on is the body as sent, the
 * query, and `Content-Type` and `Content-Encoding`, nothing else: no cookie, no `Authorization`, no
 * `X-Forwarded-For` or other header that carries the client's address.
 */

/** The projects the relay passes: Kinopeer's own (src/logic/telemetryProjects.ts), apart for tests. */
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

/** The largest compressed PostHog body read in full, unpacked, so a small gzip can't unpack into a large one. */
export const RELAY_MAX_DECODED_BYTES = 4 * 1024 * 1024

/** How long the vendor has to start answering before the relay gives the call up with a 504. */
export const RELAY_TIMEOUT_MS = 15_000

/**
 * PostHog's capture paths, the only ones passed on: `/e/` and `/i/v0/e/` take events, `/batch/` and
 * `/capture/` batches (PostHog's capture API). Feature flags, remote config and the SDK's own scripts
 * aren't telemetry Kinopeer sends, so they aren't passed.
 */
const POSTHOG_PATHS = new Set(['/e', '/i/v0/e', '/batch', '/capture'])

/** The request headers passed on: what the body is. */
const REQUEST_HEADERS = ['content-type', 'content-encoding']

/** The vendors' response headers passed on: what the answer is, and Sentry's and PostHog's waits. */
const RESPONSE_HEADERS = ['content-type', 'retry-after', 'x-sentry-rate-limits']

export interface RelayDeps {
  fetch?: typeof fetch
  projects?: RelayProjects
  /** Aborts the call to the vendor: the browser's request is gone. */
  signal?: AbortSignal
  timeoutMs?: number
}

/** Whether `path` is the relay's, which `relay` answers whatever it is. */
export function isRelayPath(path: string): boolean {
  return path === RELAY_PATHS.sentry || path === `${RELAY_PATHS.posthog}` || path.startsWith(`${RELAY_PATHS.posthog}/`)
}

function fail(status: number, message: string, headers: Record<string, string> = {}): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers } })
}

/** The request's answer from the relay; a path that isn't the relay's (`isRelayPath`) gets a 404. */
export async function relay(request: Request, deps: RelayDeps = {}): Promise<Response> {
  const url = new URL(request.url)
  if (!isRelayPath(url.pathname)) return fail(404, 'Not found')
  if (request.method !== 'POST') return fail(405, 'Method not allowed', { Allow: 'POST' })
  const body = await readBody(request, RELAY_MAX_BYTES)
  if (!body) return fail(413, 'Too large')
  const projects = deps.projects ?? RELAY_PROJECTS
  const target =
    url.pathname === RELAY_PATHS.sentry
      ? sentryTarget(body, projects.sentryDsn)
      : await posthogTarget(url.pathname.slice(RELAY_PATHS.posthog.length), url.search, body, request.headers, projects)
  if (typeof target === 'number') return fail(target, target === 404 ? 'Not found' : 'Not Kinopeer\'s project')
  const headers = new Headers()
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  const signals = [AbortSignal.timeout(deps.timeoutMs ?? RELAY_TIMEOUT_MS), ...(deps.signal ? [deps.signal] : [])]
  let upstream: Response
  try {
    upstream = await (deps.fetch ?? fetch)(target, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.any(signals) })
  } catch (error) {
    return error instanceof DOMException && error.name === 'TimeoutError' ? fail(504, 'No answer from the service') : fail(502, 'The service could not be reached')
  }
  const answer = new Headers({ 'Cache-Control': 'no-store' })
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) answer.set(name, value)
  }
  return new Response(upstream.body, { status: upstream.status, headers: answer })
}

/** The body of `request`, or undefined once it's over `max` bytes, before reading the rest. */
async function readBody(request: Request, max: number): Promise<Uint8Array | undefined> {
  if (Number(request.headers.get('content-length')) > max) {
    await request.body?.cancel()
    return undefined
  }
  return request.body ? readUpTo(request.body, max) : new Uint8Array()
}

/** All of `stream`, or undefined once it's over `max` bytes (the rest isn't read) or it fails. */
async function readUpTo(stream: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array | undefined> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > max) {
        await reader.cancel()
        return undefined
      }
      chunks.push(value)
    }
  } catch {
    return undefined
  }
  return concat(chunks, size)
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
  if (typeof dsn !== 'string') return undefined
  let url: URL
  try {
    url = new URL(dsn)
  } catch {
    return undefined
  }
  const project = url.pathname.split('/').pop() ?? ''
  if (url.protocol !== 'https:' || !url.username || !/^\d+$/.test(project)) return undefined
  return { key: url.username, host: url.host, project }
}

/**
 * Where an envelope goes: its header (the first line, which the SDK gives the DSN when it sends
 * through a tunnel) names Kinopeer's DSN, so it goes to that DSN's envelope endpoint; else 403.
 */
export function sentryTarget(body: Uint8Array, allowedDsn: string): string | 403 {
  const end = body.indexOf(0x0a)
  let header: unknown
  try {
    header = JSON.parse(new TextDecoder().decode(end < 0 ? body : body.subarray(0, end)))
  } catch {
    return 403
  }
  const allowed = dsnParts(allowedDsn)
  const sent = dsnParts(typeof header === 'object' && header !== null ? (header as { dsn?: unknown }).dsn : undefined)
  if (!allowed || !sent || sent.key !== allowed.key || sent.host !== allowed.host || sent.project !== allowed.project) return 403
  return `https://${allowed.host}/api/${allowed.project}/envelope/`
}

/**
 * Where a PostHog call goes: a capture path (else 404) whose body carries Kinopeer's project key, and
 * no other key anywhere in it (else 403), to the same path on PostHog EU with the query as sent.
 */
async function posthogTarget(path: string, search: string, body: Uint8Array, headers: Headers, projects: RelayProjects): Promise<string | 403 | 404> {
  if (!POSTHOG_PATHS.has(path.replace(/\/$/, ''))) return 404
  const keys = keysOf(await posthogPayload(body, headers.get('content-type')))
  if (!projects.posthogKey || !keys?.length || keys.some((key) => key !== projects.posthogKey)) return 403
  return `${projects.posthogHost}${path}${search}`
}

/**
 * A PostHog body as the data it carries, in every form posthog-js sends one: JSON, gzip (posthog-js's
 * `gzip-js`, told by gzip's own first bytes, whatever the query or the headers say), or a form whose
 * `data` is JSON or base64 (its `base64`), the base64 perhaps of gzip. Undefined for anything else.
 */
export async function posthogPayload(body: Uint8Array, contentType: string | null): Promise<unknown> {
  let bytes: Uint8Array | undefined = isGzip(body) ? await gunzip(body) : body
  if (!bytes) return undefined
  let text = new TextDecoder().decode(bytes)
  if (text.startsWith('data=') || contentType?.startsWith('application/x-www-form-urlencoded')) {
    const data = new URLSearchParams(text).get('data')
    if (data === null) return undefined
    if (/^\s*[[{]/.test(data)) text = data
    else {
      bytes = fromBase64(data)
      if (bytes && isGzip(bytes)) bytes = await gunzip(bytes)
      if (!bytes) return undefined
      text = new TextDecoder().decode(bytes)
    }
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

function isGzip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x1f && bytes[1] === 0x8b
}

/** `bytes` unpacked, or undefined for a gzip that's broken or unpacks past RELAY_MAX_DECODED_BYTES. */
async function gunzip(bytes: Uint8Array): Promise<Uint8Array | undefined> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'))
  return readUpTo(stream, RELAY_MAX_DECODED_BYTES)
}

/** Base64, standard or URL-safe, as bytes; undefined when it isn't. */
function fromBase64(text: string): Uint8Array | undefined {
  try {
    return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0))
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Every project key a PostHog payload carries, wherever PostHog reads one: `api_key` or `token` on
 * the body and on each event (of an array, or a body's `batch`), and `token` in an event's
 * `properties`. A key that isn't a string is kept as it is, so it never equals Kinopeer's. Undefined
 * when the payload isn't an event, an array of them or a batch.
 */
export function keysOf(payload: unknown): unknown[] | undefined {
  const events = Array.isArray(payload) ? payload : isRecord(payload) ? [payload, ...(Array.isArray(payload.batch) ? payload.batch : [])] : undefined
  if (!events) return undefined
  const keys: unknown[] = []
  for (const event of events) {
    if (!isRecord(event)) return undefined
    const properties = isRecord(event.properties) ? event.properties : {}
    for (const key of [event.api_key, event.token, properties.token]) if (key !== undefined) keys.push(key)
  }
  return keys
}

/**
 * The relay as a route of Kinopeer's server: ahead of Kinopeer's own login, so errors on the sign-in
 * screen are reported too, which costs nothing, since it passes only to Kinopeer's projects what
 * anyone can send them directly. The body is read here up to RELAY_MAX_BYTES, so a larger one is
 * refused before it's all read.
 */
export function telemetryRelayMiddleware(deps: Omit<RelayDeps, 'signal'> = {}): Middleware {
  return (request, response, next) => {
    const url = new URL(request.url ?? '/', 'http://kinopeer')
    if (!isRelayPath(url.pathname)) return next()
    const signal = abandoned(response)
    void (async () => {
      const body = request.method === 'POST' ? await readRequest(request, RELAY_MAX_BYTES) : new Uint8Array()
      const headers = new Headers()
      for (const name of REQUEST_HEADERS) {
        const value = request.headers[name]
        if (typeof value === 'string') headers.set(name, value)
      }
      const answer = body
        ? await relay(
            new Request(url, { method: request.method ?? 'GET', headers, body: request.method === 'POST' ? body : undefined }),
            { ...deps, signal },
          )
        : fail(413, 'Too large')
      response.statusCode = answer.status
      answer.headers.forEach((value, name) => response.setHeader(name, value))
      if (!body) response.setHeader('Connection', 'close')
      response.end(new Uint8Array(await answer.arrayBuffer()))
    })().catch(() => {
      if (!response.headersSent) {
        response.statusCode = 502
        response.setHeader('Content-Type', 'text/plain; charset=utf-8')
        response.end('The service could not be reached')
      } else response.destroy()
    })
  }
}

/** A Node request's body, or undefined once it's over `max` bytes (the rest isn't read). */
async function readRequest(request: IncomingMessage, max: number): Promise<Uint8Array | undefined> {
  if (Number(request.headers['content-length']) > max) return undefined
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > max) return undefined
    chunks.push(chunk)
  }
  return concat(chunks, size)
}
