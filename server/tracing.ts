import { AsyncLocalStorage } from 'node:async_hooks'
import { subscribe } from 'node:diagnostics_channel'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { routeTemplate } from '../src/logic/errorReports.ts'
import { endSpan, sampledTrace, spanId, spanMethod, spanStatus, startSpan, type SentrySpan, type TracedTransaction, type TraceLink } from '../src/logic/tracing.ts'
import { connectionFailure } from './connectionFailure.ts'
import type { ErrorReporter } from './errorReports.ts'

/**
 * The server's part of request tracing (#645): a request whose `sentry-trace` header says the browser
 * traced it becomes a transaction that continues the browser's trace, with a span for each call the
 * server made for it to qBittorrent, Prowlarr, TMDB or Kinopeer's TMDB proxy. The calls are seen
 * through the `diagnostics_channel` messages Node's `fetch` (undici) publishes and through the global
 * `fetch`, which it wraps, so no call site changes; the request each belongs to is carried by
 * `AsyncLocalStorage`. A span gets only what
 * `startSpan` and `endSpan` set: its link, method, the route template of its path under the link's
 * address, its times and status; a call to any other host gets none.
 */

/** The links the server calls, by their addresses, which a call's span is named by. */
export type ServerLinks = Partial<Record<Exclude<TraceLink, 'kinopeer'>, (string | undefined)[]>>

export interface TracingDeps {
  reporter: Pick<ErrorReporter, 'trace'>
  /** Each link's addresses, read as a call starts: a call that goes to none of them gets no span. */
  links: () => ServerLinks
  /** From the process's start to the server's listening, in milliseconds, once it listens (#646). */
  started?: () => number | undefined
  /** The process's memory as a request ends; Node's own by default. */
  memory?: () => { rss: number; heapUsed: number }
  now?: () => number
}

/** What undici's `undici:request:*` messages carry, as far as the spans read it. */
interface UndiciMessage {
  request: { method?: string; origin?: string | URL; path?: string }
  response?: { statusCode?: number }
  error?: unknown
}

interface Trace {
  traceId: string
  spanId: string
  spans: SentrySpan[]
  /** The calls not yet answered or failed, which the request's end leaves cancelled. */
  open: Set<SentrySpan>
}

/**
 * The status a request the browser left before its answer goes with: 499, as nginx logs it, which
 * `spanStatus` reads as `cancelled`, as Sentry's SDKs do.
 */
export const CLIENT_CLOSED = 499

/**
 * The link a call goes to and its path under the link's address: of the addresses on its origin, the
 * one whose path it's under, the longest, so a path a reverse proxy puts a service under isn't sent.
 */
function linkOf(links: ServerLinks, url: URL): { link: TraceLink; path: string } | undefined {
  let found: { link: TraceLink; prefix: string } | undefined
  for (const [link, addresses] of Object.entries(links) as [TraceLink, (string | undefined)[]][]) {
    for (const address of addresses) {
      const parsed = URL.parse(address ?? '')
      const prefix = parsed?.pathname.replace(/\/*$/, '/') ?? ''
      if (parsed?.origin === url.origin && `${url.pathname}/`.startsWith(prefix) && prefix.length > (found?.prefix.length ?? 0)) found = { link, prefix }
    }
  }
  return found && { link: found.link, path: url.pathname.slice(found.prefix.length - 1) || '/' }
}

/**
 * Why a call got no answer, from what `fetch` rejected with: `cancelled` when the server gave it up
 * (`abandoned`: the browser left), else as `connectionFailure` reads it.
 */
function failureOf(rejection: unknown): string {
  if (rejection instanceof Error && rejection.name === 'AbortError') return 'cancelled'
  return connectionFailure(rejection) ?? 'other'
}

/** The same from undici's own error, which `fetch` rejects with as it is for an abort, else as the cause of its `fetch failed`. */
function undiciFailureOf(error: unknown): string {
  const aborted = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
  return failureOf(aborted ? error : new TypeError('fetch failed', { cause: error }))
}

/** A message's handler that never throws: Node would raise its throw as an uncaught exception, and a span mustn't cost the server. */
function safely(handle: (message: UndiciMessage) => void) {
  return (message: unknown) => {
    try {
      handle(message as UndiciMessage)
    } catch {
      // The call goes on without its span.
    }
  }
}

/** The middleware that traces the requests the browser traced; first in the chain, so every route's calls are seen. */
export function requestTracing(deps: TracingDeps) {
  const now = deps.now ?? Date.now
  const memory = deps.memory ?? (() => process.memoryUsage())
  // The start time goes with one transaction after the server listened, once a process: held while a
  // send carrying it is on its way, so no other carries it meanwhile, and let go when that one is dropped.
  let startState: 'free' | 'held' | 'sent' = 'free'
  // A read Node can't make (out of file descriptors, `/proc` unreadable) throws: the transaction goes without it.
  const readMemory = () => {
    try {
      const { rss, heapUsed } = memory()
      return { 'memory.rss': rss, 'memory.heap_used': heapUsed }
    } catch {
      return {}
    }
  }
  const current = new AsyncLocalStorage<Trace>()
  // The undici requests a traced `fetch` call has made so far, while it's on its way.
  const fetching = new AsyncLocalStorage<Set<object>>()
  // The span of each call and the request it's in, from its start to its answer's headers or its failure.
  const calls = new WeakMap<object, { span: SentrySpan; trace: Trace }>()
  // The call's span, once: none after its answer, its failure or its request's end.
  const ended = (request: object) => {
    const call = calls.get(request)
    calls.delete(request)
    return call?.trace.open.delete(call.span) ? call.span : undefined
  }

  subscribe('undici:request:create', safely(({ request }) => {
    const trace = current.getStore()
    const call = trace && linkOf(deps.links(), new URL(request.path ?? '/', request.origin))
    if (!call) return
    const span = startSpan(trace, { link: call.link, method: request.method, route: routeTemplate(call.path) }, now())
    calls.set(request, { span, trace })
    fetching.getStore()?.add(request)
    trace.spans.push(span)
    trace.open.add(span)
  }))
  subscribe('undici:request:headers', safely(({ request, response }) => {
    const span = ended(request)
    if (span) endSpan(span, now(), { status: response?.statusCode })
  }))
  subscribe('undici:request:error', safely(({ request, error }) => {
    const span = ended(request)
    if (span) endSpan(span, now(), { failure: undiciFailureOf(error) })
  }))

  // `fetch` rejects as a call's limit runs out, with the limit's reason, while undici publishes nothing
  // for a call whose connection isn't open yet until its connect settles, and then its own `AbortError`
  // in place of the reason, or its connect's failure (#751): so a call's span also ends as its `fetch`
  // rejects, whichever comes first, and the later one finds it ended. Wrapped here, where the server's
  // tracing is made, once a server: `fetch` is the global one, so no call site changes. Outside a traced
  // request a call gets `fetch`'s own promise; in one, a promise that settles as `fetch`'s does, with the
  // same answer or the same rejection, so a rejection no caller handles is still raised as unhandled.
  const untraced = globalThis.fetch
  globalThis.fetch = function traced(this: unknown, ...args: Parameters<typeof fetch>) {
    if (!current.getStore()) return untraced.apply(this, args)
    const requests = new Set<object>()
    return fetching.run(requests, () => untraced.apply(this, args)).then(undefined, (rejection: unknown) => {
      try {
        for (const request of requests) {
          const span = ended(request)
          if (span) endSpan(span, now(), { failure: failureOf(rejection) })
        }
      } catch {
        // The call goes on without its span.
      }
      throw rejection
    })
  }

  return (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const parent = sampledTrace(request.headers['sentry-trace'])
    if (!parent) return next()
    const trace: Trace = { traceId: parent.traceId, spanId: spanId(), spans: [], open: new Set() }
    const start = now()
    const method = spanMethod(request.method)
    const name = `${method} ${routeTemplate(request.url ?? '/')}`
    // Sent once the answer has gone or the browser left before it, outside the request's trace, so the
    // send's own call gets no span; a call still open then ends there, cancelled.
    response.once('close', () => {
      const end = now()
      // A call still open once the answer has gone is the server's own work beyond the request, which
      // goes without its span; one still open as the browser left was cut off with it.
      const finished = response.writableFinished
      if (finished) trace.spans = trace.spans.filter((span) => !trace.open.has(span))
      else for (const span of trace.open) endSpan(span, end, { failure: 'cancelled' })
      trace.open.clear()
      const status = finished ? response.statusCode : CLIENT_CLOSED
      // Speed metrics (#646): the memory now, and how long the process took to listen, on one
      // transaction Sentry takes: one dropped (the switch off, the minute's limit, Sentry's wait)
      // leaves it to the next.
      const started = startState === 'free' ? deps.started?.() : undefined
      if (started !== undefined) startState = 'held'
      const measurements = { ...readMemory(), 'server.start': started }
      const traced: TracedTransaction = { traceId: trace.traceId, spanId: trace.spanId, parentSpanId: parent.parentSpanId, op: 'http.server', name, method, start, end, status: spanStatus(status), spans: trace.spans, measurements }
      current.exit(() =>
        void deps.reporter.trace(traced).then((taken) => {
          if (started !== undefined) startState = taken ? 'sent' : 'free'
        }),
      )
    })
    current.run(trace, next)
  }
}
