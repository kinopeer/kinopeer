import type { ErrorBuild, RoutePage } from '../logic/errorReports'
import {
  IDLE_MS,
  MAX_MS,
  TRACES_SAMPLE_RATE,
  browserCall,
  endSpan,
  screenName,
  spanId,
  startSpan,
  traceHeader,
  traceId,
  transactionEnvelopeParts,
  transactionEvent,
  type BrowserServices,
  type SentrySpan,
  type SentryTransaction,
  type TracedTransaction,
} from '../logic/tracing'
import { screenVitals, type MeasurementValues } from '../logic/tracingMeasurements'
import { observeVitals, type Vitals } from './tracingVitals'

/**
 * The browser builds' request tracing (#645): a transaction for each screen the app shows, sampled at
 * `TRACES_SAMPLE_RATE`, with a span for each call the page makes while it's open. Kinopeer's own, not
 * the SDK's `browserTracingIntegration`, whose spans record the page's and each call's URL: a span
 * here gets only what `startSpan` and `endSpan` set (`src/logic/tracing.ts`). In the server build a
 * call to Kinopeer's server carries `sentry-trace`, so the server's spans continue the trace.
 */
export interface TracingDeps {
  build: Exclude<ErrorBuild, 'server'>
  version: string
  dsn: string
  /** Whether error reports may be sent now, and the install ID (`telemetryConsent`), read as each transaction ends. */
  consent: () => { errors: boolean; installId?: string | null } | undefined
  page: RoutePage
  services: BrowserServices
  /** Hands an envelope to the SDK's transport, which sends it through the relay and keeps Sentry's waits. */
  send: (envelope: [ReturnType<typeof transactionEnvelopeParts>[0], [[ReturnType<typeof transactionEnvelopeParts>[1], SentryTransaction]]]) => unknown
  /** The object whose `fetch` is traced: the page's `globalThis`. */
  target?: { fetch: typeof fetch }
  /** The page's performance entries a screen's Web Vitals come from (#646); `observeVitals` by default. */
  vitals?: Vitals
  /** For tests: the sampling, the clock (milliseconds since the epoch) and when the page was opened. */
  random?: () => number
  now?: () => number
  opened?: number
}

interface Screen extends TracedTransaction {
  measurements: MeasurementValues
  open: Set<SentrySpan>
  idle?: ReturnType<typeof setTimeout>
  final?: ReturnType<typeof setTimeout>
}

export interface Tracer {
  /** The app is on `pathname`'s screen: the first starts the page load's transaction, each other path a navigation's. */
  screen: (pathname: string) => void
  /** The poll's first list of torrents came: its time from the page's start goes with the page load's transaction, while it's open (#646). */
  torrentList: () => void
  /**
   * A setter of measurements for the screen open now, for work that ends later (#646): what it's handed
   * goes with that screen only, and only while its transaction is still open, so work that outlives it,
   * or ends on another screen, measures nothing.
   */
  measurer: () => (values: MeasurementValues) => void
}

export function startTracing(deps: TracingDeps): Tracer {
  const now = deps.now ?? (() => performance.timeOrigin + performance.now())
  const random = deps.random ?? Math.random
  const target = deps.target ?? globalThis
  const vitals = deps.vitals ?? observeVitals()
  const opened = deps.opened ?? performance.timeOrigin
  let listed = false
  let pathname: string | undefined
  let current: Screen | undefined

  const finish = () => {
    const screen = current
    if (!screen) return
    current = undefined
    clearTimeout(screen.idle)
    clearTimeout(screen.final)
    // A transaction that can't be built or sent is dropped: tracing mustn't cost the page a screen or a request.
    try {
      // A call still open goes without its span: it didn't end while the screen was traced.
      const spans = screen.spans.filter((span) => !screen.open.has(span))
      // With none open, it ends as its latest call did, as Sentry trims its own idle spans, not when the
      // idle timer or the next screen ended it: the duration is the screen's, without IDLE_MS. With one
      // still open, when it ended (MAX_MS, or the move), so a call that hangs shows in the duration;
      // with no call at all, now too. Either is bounded at MAX_MS after it started, or its latest call's
      // end if later: a page frozen meanwhile (a locked phone) fires its timers late, and the time it was
      // away isn't the screen's. That holds when the overdue timer runs before the open call settles; if
      // the call settles first, its span ends at the late clock and the screen goes with the time away
      // (a known limit, SPEC's #645 row; the idea, #694).
      const latest = Math.max(screen.start, ...spans.map((span) => span.timestamp * 1000))
      const end = spans.length > 0 && screen.open.size === 0 ? latest : Math.min(now(), Math.max(screen.start + MAX_MS, latest))
      // Its Web Vitals are read as it ends, up to now rather than its end: the paint and the shifts of
      // its last answer come after that answer's span ended. At most IDLE_MS past its end, when it goes
      // idle, so a frozen page's late timer adds no time away; what comes after isn't its (SPEC's #646 row).
      const read = Math.max(end, Math.min(now(), end + IDLE_MS))
      const measurements = { ...screen.measurements, ...screenVitals(vitals.read(), { pageload: screen.op === 'pageload', start: screen.start, end: read }) }
      const traced: TracedTransaction = { ...screen, end, status: 'ok', spans, measurements }
      const consent = deps.consent()
      if (consent?.errors !== true) return
      // The event's ID from `traceId`, random bytes: `crypto.randomUUID` is missing from a page on plain HTTP, Kinopeer's usual LAN address.
      const event = transactionEvent(traced, { build: deps.build, version: deps.version, installId: consent.installId ?? null, id: traceId() })
      const [header, item] = transactionEnvelopeParts(event, deps.dsn)
      void Promise.resolve(deps.send([header, [[item, event]]])).catch(() => {})
    } catch {
      // Dropped.
    }
  }
  const idle = (screen: Screen) => {
    clearTimeout(screen.idle)
    // Only the screen's own timers end it: `finish` clears them as the next starts, and a call that
    // ends after its screen did sets none (`ended`).
    screen.idle = setTimeout(() => screen.open.size === 0 && finish(), IDLE_MS)
  }

  const original = target.fetch
  target.fetch = function traced(this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const screen = current
    const request = input instanceof Request ? input : undefined
    let span: SentrySpan
    try {
      const call = screen && browserCall(request ? request.url : String(input), deps.page, deps.services)
      if (!screen || !call) return original.call(this, input, init)
      span = startSpan(screen, { link: call.link, method: (init?.method ?? request?.method ?? 'GET').toUpperCase(), route: call.route }, now())
      if (call.link === 'kinopeer') {
        const headers = new Headers(init?.headers ?? request?.headers)
        headers.set('sentry-trace', traceHeader(screen.traceId, span.span_id))
        init = { ...init, headers }
      }
      screen.spans.push(span)
      screen.open.add(span)
    } catch {
      // A call goes as the page sent it whenever its span can't be made.
      return original.call(this, input, init)
    }
    const ended = (answer: Parameters<typeof endSpan>[2]) => {
      try {
        // A call that outlived its screen leaves it as it was sent, and the screen open now to its own end.
        if (screen !== current || !screen.open.delete(span)) return
        endSpan(span, now(), answer)
        idle(screen)
      } catch {
        // The call is answered as it was; its span stays unended.
      }
    }
    return original.call(this, input, init).then(
      (response) => (ended({ status: response.status }), response),
      (error: unknown) => {
        const name = error instanceof Error || error instanceof DOMException ? error.name : ''
        ended({ failure: name === 'AbortError' ? 'cancelled' : name === 'TimeoutError' ? 'timeout' : 'other' })
        throw error
      },
    )
  }

  return {
    screen: (next) => {
      if (next === pathname) return
      const first = pathname === undefined
      pathname = next
      finish()
      if (random() >= TRACES_SAMPLE_RATE) return
      const start = first ? opened : now()
      const screen: Screen = { traceId: traceId(), spanId: spanId(), op: first ? 'pageload' : 'navigation', name: screenName(next), start, end: start, status: 'ok', spans: [], measurements: {}, open: new Set() }
      current = screen
      idle(screen)
      screen.final = setTimeout(finish, MAX_MS)
    },
    torrentList: () => {
      // The page's first list only, whether its screen is traced or not: a later one isn't the first.
      if (listed) return
      listed = true
      // Only on the page's load: on a later screen it would count the time spent on others before it.
      if (current?.op === 'pageload') current.measurements.torrent_list = now() - opened
    },
    measurer: () => {
      const screen = current
      // A screen that has ended has sent its copy (`finish`), so what's set on it later goes nowhere.
      return (values) => void (screen && Object.assign(screen.measurements, values))
    },
  }
}

let tracer: Tracer | undefined

/** Starts tracing for the page, once: `startErrorReports` calls it once the SDK's client has started. */
export function startPageTracing(deps: TracingDeps): void {
  tracer ??= startTracing(deps)
}

/** The app is on `pathname`'s screen (`ScreenTraces`); nothing while tracing hasn't started. */
export function traceScreen(pathname: string): void {
  tracer?.screen(pathname)
}

/** The poll answered with the page's first list of torrents (`useMainData`); nothing while tracing hasn't started. */
export function traceTorrentList(): void {
  tracer?.torrentList()
}

/** A setter of measurements for the screen traced now (`Tracer.measurer`); one that does nothing while tracing hasn't started. */
export function screenMeasurer(): (values: MeasurementValues) => void {
  return tracer?.measurer() ?? (() => {})
}
