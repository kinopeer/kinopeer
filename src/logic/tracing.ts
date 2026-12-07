import { OTHER_ROUTE, SDK, environmentOf, routeOfUrl, type ErrorBuild, type RoutePage } from './errorReports.ts'
import { routeTemplate as screenRoute } from './usageEvents.ts'
import { sentryMeasurements, type MeasurementValues, type SentryMeasurements } from './tracingMeasurements.ts'

/**
 * Request tracing (#645): how long each link of a request takes and where it fails, from the browser
 * through Kinopeer's server to qBittorrent, Prowlarr and TMDB. Pure logic the server and the browser
 * builds share. A transaction is built here by allow-list, of fields its callers set from known
 * values only: a span's link, method and route template, its times, its status and its answer's HTTP
 * status, the failure `connectionFailure` named; the transaction's own name, a route template; the
 * build, the version and the install ID. Neither build hands Sentry's SDK a span to fill in, so no
 * address, query, title or id can reach one.
 */

/**
 * The share of screens traced in the browser, which the server's spans follow. Sentry's free plan
 * takes 5M spans a month: at about 15 spans a traced screen (its calls and the server's calls behind
 * them) and 20 screens a day an install, 0.1 leaves room for some 5,000 installs.
 */
export const TRACES_SAMPLE_RATE = 0.1

/** A browser's screen's transaction ends once no call has been open for this long, which the requests budget's tests run the clock past. */
export const IDLE_MS = 1000
/** And at most this long after it started, for a screen whose calls never leave `IDLE_MS` with none open. */
export const MAX_MS = 10_000

/** At most this many spans go with a transaction, the first. */
export const MAX_SPANS = 100

/** The links a call goes to, which its span is tagged with. */
export type TraceLink = 'kinopeer' | 'qbittorrent' | 'prowlarr' | 'tmdb' | 'tmdb-proxy'

/** Sentry's span statuses, as its SDKs list them. */
const STATUSES = ['ok', 'deadline_exceeded', 'unauthenticated', 'permission_denied', 'not_found', 'resource_exhausted', 'invalid_argument', 'unimplemented', 'unavailable', 'internal_error', 'unknown_error', 'cancelled', 'already_exists', 'failed_precondition', 'aborted', 'out_of_range', 'data_loss'] as const
export type SpanStatus = (typeof STATUSES)[number]

/** A method as it may go: the HTTP methods are short words in capitals; anything else goes as `GET`. */
export function spanMethod(method: unknown): string {
  return typeof method === 'string' && /^[A-Z]{1,10}$/.test(method) ? method : 'GET'
}

export interface SentrySpan {
  trace_id: string
  span_id: string
  parent_span_id: string
  op: 'http.client'
  /** The method and the route template the call went to (`GET /api/v2/torrents/info`). */
  description: string
  start_timestamp: number
  timestamp: number
  status: SpanStatus
  data?: { 'http.response.status_code': number }
  tags: { link: TraceLink; failure?: string }
}

/** The page's transactions in a browser build, and a request's on the server. */
export type TransactionOp = 'pageload' | 'navigation' | 'http.server'

export interface SentryTransaction {
  type: 'transaction'
  event_id: string
  timestamp: number
  start_timestamp: number
  platform: 'javascript' | 'node'
  release: string
  environment: string
  transaction: string
  transaction_info: { source: 'route' }
  contexts: { trace: { trace_id: string; span_id: string; parent_span_id?: string; op: TransactionOp; status: SpanStatus; data?: { 'http.request.method': string } } }
  spans: SentrySpan[]
  /** Speed metrics (#646), by name: numbers only (`sentryMeasurements`). */
  measurements?: SentryMeasurements
  tags: { build: ErrorBuild }
  user?: { id: string }
  sdk: typeof SDK
}

/**
 * Whether `status` is an HTTP status: a whole number from 100. An opaque answer's is 0, as is one a
 * service worker or an extension made up, which says nothing of how the call went.
 */
function httpStatus(status: number | undefined): status is number {
  return Number.isInteger(status) && status! >= 100
}

/**
 * A span's status from the answer's HTTP status, as Sentry's SDKs map it, or from why there was no
 * answer (`connectionFailure`'s classes, or `cancelled`): a time limit is `deadline_exceeded`, a call
 * given up `cancelled`, the rest `unavailable`. A status that isn't an HTTP status is `unknown_error`.
 */
export function spanStatus(status: number | undefined, failure?: string): SpanStatus {
  if (failure) return failure === 'timeout' ? 'deadline_exceeded' : failure === 'cancelled' ? 'cancelled' : 'unavailable'
  if (!httpStatus(status)) return 'unknown_error'
  if (status < 400) return 'ok'
  const known: Record<number, SpanStatus> = { 401: 'unauthenticated', 403: 'permission_denied', 404: 'not_found', 409: 'already_exists', 413: 'failed_precondition', 429: 'resource_exhausted', 499: 'cancelled', 501: 'unimplemented', 503: 'unavailable', 504: 'deadline_exceeded' }
  return known[status] ?? (status < 500 ? 'invalid_argument' : 'internal_error')
}

/**
 * The trace a request continues, from its `sentry-trace` header (`<trace id>-<span id>-<sampled>`),
 * only when the browser traced it: the server traces nothing the browser didn't sample.
 */
export function sampledTrace(header: unknown): { traceId: string; parentSpanId: string } | undefined {
  const match = typeof header === 'string' ? /^([0-9a-f]{32})-([0-9a-f]{16})-1$/.exec(header.trim()) : null
  return match ? { traceId: match[1], parentSpanId: match[2] } : undefined
}

/** The `sentry-trace` header a traced call carries to Kinopeer's server, its span the server's parent. */
export function traceHeader(traceId: string, spanId: string): string {
  return `${traceId}-${spanId}-1`
}

function hex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** A random span ID, 16 hex digits, as Sentry has it. */
export function spanId(): string {
  return hex(8)
}

/** A random trace ID, 32 hex digits. */
export function traceId(): string {
  return hex(16)
}

/**
 * A call's span, as its tracer starts it: named by its method and the route template its caller made,
 * tagged with its link; its end, status and answer's status are set by `endSpan`.
 */
export function startSpan(trace: { traceId: string; spanId: string }, call: { link: TraceLink; method: unknown; route: string }, at: number): SentrySpan {
  return {
    trace_id: trace.traceId,
    span_id: spanId(),
    parent_span_id: trace.spanId,
    op: 'http.client',
    description: `${spanMethod(call.method)} ${call.route}`,
    start_timestamp: at / 1000,
    timestamp: at / 1000,
    status: 'unknown_error',
    tags: { link: call.link },
  }
}

/** Ends a call's span with its answer's HTTP status, or with why there was none (`spanStatus`); a status that isn't an HTTP status goes as none. */
export function endSpan(span: SentrySpan, at: number, answer: { status?: number; failure?: string }): void {
  span.timestamp = at / 1000
  span.status = spanStatus(answer.status, answer.failure)
  if (answer.failure) span.tags = { link: span.tags.link, failure: answer.failure }
  else if (httpStatus(answer.status)) span.data = { 'http.response.status_code': answer.status }
}

/** What a tracer knows of a transaction: its trace, name (a route template), times, status and calls. */
export interface TracedTransaction {
  traceId: string
  spanId: string
  /** The span of the browser's call a request on the server continues. */
  parentSpanId?: string
  op: TransactionOp
  /** A route template: the screen's (`/title/:type/:id`), or the method and route of a request (`GET /qbt/api/v2/torrents/info`). */
  name: string
  /** A request's HTTP method, on the server's transactions (`http.server`) only. */
  method?: string
  /** In milliseconds since the epoch. */
  start: number
  end: number
  status: SpanStatus
  spans: SentrySpan[]
  /** Speed metrics the tracer read for it (#646). */
  measurements?: MeasurementValues
}

/** The transaction Sentry gets for `traced`: each field set here, from what the tracer set. */
export function transactionEvent(traced: TracedTransaction, context: { build: ErrorBuild; version: string; installId: string | null; id: string }): SentryTransaction {
  const trace: SentryTransaction['contexts']['trace'] = { trace_id: traced.traceId, span_id: traced.spanId, op: traced.op, status: traced.status }
  if (traced.parentSpanId) trace.parent_span_id = traced.parentSpanId
  // Sentry reads the root span's attributes from the trace context's `data` (Relay's segment span), where
  // its SDKs put a request's method, which its Backend Overview dashboard shows: only `spanMethod`'s.
  if (traced.op === 'http.server' && traced.method !== undefined) trace.data = { 'http.request.method': spanMethod(traced.method) }
  const event: SentryTransaction = {
    type: 'transaction',
    event_id: context.id,
    timestamp: traced.end / 1000,
    start_timestamp: traced.start / 1000,
    platform: context.build === 'server' ? 'node' : 'javascript',
    release: context.version,
    environment: environmentOf(context.version),
    transaction: traced.name,
    transaction_info: { source: 'route' },
    contexts: { trace },
    spans: traced.spans.slice(0, MAX_SPANS),
    tags: { build: context.build },
    sdk: SDK,
  }
  const measurements = sentryMeasurements(traced.measurements)
  if (measurements) event.measurements = measurements
  if (context.installId) event.user = { id: context.installId }
  return event
}

/** A screen's transaction name: the template of the app's route it's on (`USAGE_ROUTES`), else `OTHER_ROUTE`. */
export function screenName(pathname: string): string {
  return screenRoute(pathname) ?? OTHER_ROUTE
}

/** The addresses of the services a browser build calls besides its own origin, which a call's link is told by. */
export interface BrowserServices {
  tmdb?: string
  tmdbProxy?: string
  /** The relay's address, whose calls (the transactions themselves among them) get no span. */
  relay: string
}

/** `url` read against `base`, or null: `new URL` in a try, since `URL.parse` is missing from browsers before 2024 (Safari 17). */
function parse(url: string, base: string): URL | null {
  try {
    return new URL(url, base)
  } catch {
    return null
  }
}

function under(url: URL, address: string | undefined): boolean {
  const parsed = address ? parse(address, url.origin) : null
  return !!parsed && parsed.origin === url.origin && `${url.pathname}/`.startsWith(parsed.pathname.replace(/\/*$/, '/'))
}

/**
 * The link and route a browser's call goes to, or none for one that gets no span. The server build
 * calls only Kinopeer's server, on its own origin (`kinopeer`). The WebUI build calls TMDB's API or the
 * TMDB proxy at their addresses, Prowlarr's API (`/api/v1/`) at the address the person saved, on the
 * page's origin behind the same proxy or another, and qBittorrent's on its own origin. The relay's
 * calls get none. The route is `routeOfUrl`'s, read against the page, so a path of the person's
 * choosing isn't sent.
 */
export function browserCall(input: string, page: RoutePage, services: BrowserServices): { link: TraceLink; route: string } | undefined {
  const url = parse(input, `${page.origin}${page.base}`)
  if (!url || !/^https?:$/.test(url.protocol) || under(url, services.relay)) return undefined
  const own = url.origin === page.origin
  const route = routeOfUrl(url.href, page)
  if (!page.webui) return own ? { link: 'kinopeer', route } : undefined
  const link: TraceLink = under(url, services.tmdbProxy) ? 'tmdb-proxy' : under(url, services.tmdb) ? 'tmdb' : own && !route.startsWith('/api/v1/') ? 'qbittorrent' : 'prowlarr'
  return { link, route }
}

/** The envelope's header and its item's, as Sentry takes a transaction, which the relay checks as it does an error's. */
export function transactionEnvelopeParts(event: SentryTransaction, dsn: string, now = Date.now()) {
  return [{ event_id: event.event_id, sent_at: new Date(now).toISOString(), dsn, sdk: { name: event.sdk.name, version: event.sdk.version } }, { type: 'transaction' as const }] as const
}

/** The envelope as text, which the server sends through the relay. */
export function transactionEnvelope(event: SentryTransaction, dsn: string, now = Date.now()): string {
  const [header, item] = transactionEnvelopeParts(event, dsn, now)
  return `${JSON.stringify(header)}\n${JSON.stringify(item)}\n${JSON.stringify(event)}\n`
}
