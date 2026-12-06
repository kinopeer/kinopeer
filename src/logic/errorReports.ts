// Error reports to Sentry (#643), with the same rules for the server and both browser builds: only
// what can't reveal anything about the person or what they download goes (the Telemetry milestone's
// red line, docs/TELEMETRY_LAW.md). The server makes its events here (`errorEvent`, `errorEnvelope`), sent
// through the relay (server/errorReports.ts); the browser builds' SDK hands its events and
// breadcrumbs to `scrubEvent` and `scrubBreadcrumb` (src/telemetry/errorReports.ts). Whatever isn't
// known to be safe is left out rather than cleaned: a message passes only when one of the engines'
// own messages matches it whole, a path only as a route template, a stack frame only with the app's
// own file. The server's Docker image copies this file by name (Dockerfile), so it imports nothing.

/** Where an error was caught, Sentry's `mechanism.type`. */
export type ErrorMechanism = 'onerror' | 'onunhandledrejection' | 'react' | 'uncaught' | 'route'

/** Which of Kinopeer's builds sent it: the server, the server's app in the browser, or the Alternative WebUI. */
export type ErrorBuild = 'server' | 'app' | 'webui'

export interface ErrorReportContext {
  /** Kinopeer's version, with the commit for an edge build (`1.3.0+abc1234`). */
  version: string
  build: ErrorBuild
  mechanism: ErrorMechanism
  /** Whether the app went on after it (a route's 500, the crash screen) or not (an uncaught exception). */
  handled: boolean
  /** The install ID (#642), read as the event is made; null leaves the event without a user. */
  installId: string | null
  /** The path the error happened at: the app's route in the browser, the request's on the server. */
  path?: string
  /** For source maps: the debug ID of each of the app's files, by its frame's `abs_path` (`app:///assets/…`). */
  debugIds?: Readonly<Record<string, string>>
}

export interface SentryFrame {
  function?: string
  /** The same as `abs_path`: Sentry asks every frame for a `filename`, `function` or address. */
  filename?: string
  abs_path?: string
  lineno?: number
  colno?: number
  in_app: boolean
}

export interface SentryException {
  type: string
  value?: string
  stacktrace?: { frames: SentryFrame[] }
  mechanism: { type: ErrorMechanism; handled: boolean }
}

export interface SentryEvent {
  event_id: string
  timestamp: number
  platform: 'javascript' | 'node'
  level: 'error'
  release: string
  environment: ErrorEnvironment
  exception: { values: SentryException[] }
  transaction?: string
  tags: Record<string, string>
  user?: { id: string }
  sdk: typeof SDK
  debug_meta?: { images: { type: 'sourcemap'; code_file: string; debug_id: string }[] }
}

export type ErrorEnvironment = 'production' | 'edge'

/**
 * The client Sentry is told sent the event. `infer_ip: never` keeps Sentry from taking the IP address
 * of the connection, the relay's or the user's server's, and with it the location it derives from it
 * even with storing IP addresses turned off: so no location is kept, not even the country.
 */
export const SDK = { name: 'kinopeer', version: '1', settings: { infer_ip: 'never' } } as const

/** At most this many frames of a stack, the newest, and this many causes behind an error. */
export const MAX_FRAMES = 50
export const MAX_CAUSES = 3

/** An edge build's version carries its commit after a `+` (vite.config.ts), a release's doesn't. */
export function environmentOf(version: string): ErrorEnvironment {
  return version.includes('+') ? 'edge' : 'production'
}

/**
 * The engines' messages that name nothing but the code: a property, a variable, an expression of the
 * code. Each must match the whole message, and what it names keeps to the characters of code, so a
 * message with anything else in it (an address, a title, a server's answer) isn't sent.
 */
const CODE = String.raw`[\w$.\[\]'"]{1,80}`

/**
 * The engines' messages that name the key a property was read or set with: that key is a value the
 * code had as it ran (`torrents[hash]`, a TMDB id), not its text, so it goes as `…`.
 */
const KEYED_MESSAGES: [RegExp, string][] = [
  [/^Cannot (read|set) properties of (undefined|null) \((reading|setting) '.{0,300}'\)$/s, "Cannot $1 properties of $2 ($3 '…')"],
  [new RegExp(String.raw`^can't access property ".{0,300}", (${CODE}) is (undefined|null)$`, 's'), `can't access property "…", $1 is $2`],
]

const SAFE_MESSAGES: RegExp[] = [
  // V8 (Chrome, Edge, Node)
  new RegExp(String.raw`^${CODE} is not (a function|defined|iterable|a constructor)$`),
  new RegExp(String.raw`^Cannot access '[\w$]{1,60}' before initialization$`),
  new RegExp(String.raw`^Assignment to constant variable\.$`),
  // WebKit (Safari)
  new RegExp(String.raw`^(undefined|null) is not an object \(evaluating '${CODE}'\)$`),
  new RegExp(String.raw`^Can't find variable: [\w$]{1,60}$`),
  // SpiderMonkey (Firefox)
  new RegExp(String.raw`^${CODE} is (undefined|null)$`),
  new RegExp(String.raw`^can't access lexical declaration '[\w$]{1,60}' before initialization$`),
  // Every engine's own words, naming nothing
  /^(Maximum call stack size exceeded|too much recursion)$/,
  /^(Failed to fetch|Load failed|fetch failed|NetworkError when attempting to fetch resource\.)$/,
  /^(The operation was aborted\.?|This operation was aborted|signal is aborted without reason|The user aborted a request\.)$/,
  /^(The operation timed out\.|The operation was aborted due to timeout|signal timed out)$/,
  /^ResizeObserver loop (completed with undelivered notifications\.|limit exceeded)$/,
  /^(Importing a module script failed\.|Unexpected end of JSON input|JSON\.parse: unexpected end of data at line 1 column 1 of the JSON data)$/,
  /^The string did not match the expected pattern\.$/,
  /^The quota has been exceeded\.$/,
]

/**
 * The message if it's one of the engines' own that names nothing but the code, with the key of a
 * property read as `…` (`KEYED_MESSAGES`); otherwise undefined.
 */
export function safeMessage(message: unknown): string | undefined {
  if (typeof message !== 'string') return undefined
  // React's production errors give their number, then its arguments in a link: the number is enough.
  const react = /^Minified React error #(\d{1,4});/.exec(message)
  if (react) return `Minified React error #${react[1]}`
  for (const [keyed, safe] of KEYED_MESSAGES) if (keyed.test(message)) return message.replace(keyed, safe)
  return SAFE_MESSAGES.some((safe) => safe.test(message)) ? message : undefined
}

/**
 * A path as a route template: the query and the fragment dropped, and each segment that isn't a
 * lowercase word (or an API's version, `v2`) put as `:id`, so a torrent's hash, a TMDB id or a file
 * name never goes: `/title/movie/550/releases?q=…` is `/title/movie/:id/releases`.
 */
export function routeTemplate(path: string): string {
  // A request's target in absolute form (`http://nas/api/…`, from a proxy) or a path starting `//`
  // names a host before the path: it goes with the scheme.
  const bare = path.split(/[?#]/, 1)[0].replace(/^(?:[a-z][\w+.-]*:)?\/{2,}[^/]*/i, '')
  const segments = bare.split('/').filter(Boolean).slice(0, 8)
  return '/' + segments.map((segment) => (/^([a-z][a-z-]{0,30}|v\d{1,2})$/.test(segment) ? segment : ':id')).join('/')
}

/**
 * The app's own file a frame's URL or path names, as Sentry's `abs_path`; undefined for anything
 * else (an extension's script, the address a page was opened at), whose frame then goes without it.
 * The browser builds' files are under `/assets/`, wherever the page was opened (qBittorrent's address
 * for the WebUI build, which isn't sent); the server's are its `server/` and the files of `src/` it
 * imports, wherever it was installed; Node's own keep their `node:` name.
 */
export function framePath(location: string): string | undefined {
  if (/^node:[\w/-]{1,80}$/.test(location)) return location
  const bare = location.split(/[?#]/, 1)[0]
  // A page's files come over http(s), the server's from a path or a file URL: an extension's own
  // `/assets/` (`chrome-extension://…`) aren't the app's.
  if (/^[a-z][\w+.-]*:/i.test(bare) && !/^(?:https?|file):/i.test(bare)) return undefined
  const asset = /\/assets\/([\w.-]{1,120}\.m?js)$/.exec(bare)
  if (asset) return `app:///assets/${asset[1]}`
  // The last `server/` or `src/` in the path, so nothing of the folder it was installed in goes.
  const own = /^.*\/((?:server|src)(?:\/[\w-][\w.-]{0,80}){1,6}\.[mc]?[jt]sx?)$/.exec(bare)
  if (own) return `app:///${own[1]}`
  return undefined
}

const V8_FRAME = /^\s*at (?:(?:async )?(.+?) \()?(.+?):(\d+):(\d+)\)?$/
const GECKO_FRAME = /^\s*(?:(.*?)@)(.+?):(\d+):(\d+)$/

/**
 * A function's name as the stack gives it, if it reads as one. Kept only on the app's own frames
 * (`in_app`): another script's, an extension's or one run without a file (`<anonymous>`, `eval`), can
 * name the extension, so no other frame keeps one, not even the engine's or Node's own.
 */
function functionName(name: string | undefined): string | undefined {
  if (!name) return undefined
  const plain = name.replace(/^new /, '')
  return /^[\w$.<>]{1,80}$/.test(plain) ? plain : undefined
}

/**
 * The stack without the header V8 starts it with, the error's `name: message` (or the message alone,
 * without a name) with every line of the message, found by the message's text, so no line of it, however
 * it looks, is read as a frame. SpiderMonkey's and WebKit's stacks have no header: they stay as they are.
 * A message changed after the error was made isn't the one its stack repeats, and isn't found.
 */
function withoutHeader(stack: string, message: unknown): string {
  if (typeof message !== 'string' || !message) return stack
  const at = stack.indexOf(`: ${message}`)
  if (at >= 0 && !stack.slice(0, at).includes('\n')) return stack.slice(at + 2 + message.length)
  return stack.startsWith(`${message}\n`) ? stack.slice(message.length) : stack
}

/**
 * Sentry's frames for a stack in V8's form (Chrome, Edge, Node) or SpiderMonkey's and WebKit's
 * (Firefox, Safari), oldest first, as Sentry has them; lines of neither form are skipped, and so is
 * the error's own message, which V8 repeats at the stack's start (`withoutHeader`).
 */
export function stackFrames(stack: unknown, message?: unknown): SentryFrame[] {
  if (typeof stack !== 'string') return []
  const frames: SentryFrame[] = []
  for (const line of withoutHeader(stack, message).split('\n')) {
    const match = V8_FRAME.exec(line) ?? GECKO_FRAME.exec(line)
    if (!match) continue
    const absPath = framePath(match[2])
    // A frame without a file of the code's is another script's or the engine's own: it says nothing.
    if (!absPath) continue
    const inApp = absPath.startsWith('app:///')
    const frame: SentryFrame = { in_app: inApp, filename: absPath, abs_path: absPath, lineno: Number(match[3]), colno: Number(match[4]) }
    const name = inApp ? functionName(match[1]) : undefined
    if (name) frame.function = name
    frames.push(frame)
    if (frames.length === MAX_FRAMES) break
  }
  return frames.reverse()
}

/** An error's class as Sentry's `type`, when it's a name of the code's. */
function typeOf(error: unknown): string {
  const name = error instanceof Error ? error.name : (error as { constructor?: { name?: unknown } } | null)?.constructor?.name
  return typeof name === 'string' && /^[A-Z][\w$]{0,60}$/.test(name) ? name : 'Error'
}

function exceptionOf(error: unknown, mechanism: SentryException['mechanism']): SentryException {
  const exception: SentryException = { type: typeOf(error), mechanism }
  if (error instanceof Error) {
    const value = safeMessage(error.message)
    if (value) exception.value = value
    const frames = stackFrames(error.stack, error.message)
    if (frames.length) exception.stacktrace = { frames }
  }
  return exception
}

/** The system's error code Node gives (`ECONNREFUSED`), which names no address, unlike its message. */
function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^E[A-Z0-9_]{1,40}$/.test(code) ? code : undefined
}

/** A random event ID, 32 hex digits, as Sentry has it. */
export function eventId(): string {
  return crypto.randomUUID().replaceAll('-', '')
}

/**
 * The Sentry event for `error`: its class, its message only when `safeMessage` lets it through, its
 * stack's frames as `stackFrames` gives them, and those of the errors it was caused by; the route
 * template, the build, the version and the install ID, nothing else. `now` and `id` for tests.
 */
export function errorEvent(error: unknown, context: ErrorReportContext, now = Date.now(), id = eventId()): SentryEvent {
  const mechanism = { type: context.mechanism, handled: context.handled }
  const chain: unknown[] = [error]
  for (let cause = (error as { cause?: unknown } | null)?.cause; cause != null && chain.length <= MAX_CAUSES; cause = (cause as { cause?: unknown } | null)?.cause) {
    chain.push(cause)
  }
  // Sentry lists the error caught last, after what caused it.
  const values = chain.map((one) => exceptionOf(one, mechanism)).reverse()
  const tags: Record<string, string> = { build: context.build }
  const code = chain.map(codeOf).find(Boolean)
  if (code) tags.code = code
  const event: SentryEvent = {
    event_id: id,
    timestamp: now / 1000,
    platform: context.build === 'server' ? 'node' : 'javascript',
    level: 'error',
    release: context.version,
    environment: environmentOf(context.version),
    exception: { values },
    tags,
    sdk: SDK,
  }
  if (context.path !== undefined) event.transaction = routeTemplate(context.path)
  if (context.installId) event.user = { id: context.installId }
  const files = new Set(values.flatMap((value) => value.stacktrace?.frames.map((frame) => frame.abs_path) ?? []))
  const images = [...files].flatMap((file) => {
    const debugId = file && context.debugIds?.[file]
    return debugId ? [{ type: 'sourcemap' as const, code_file: file!, debug_id: debugId }] : []
  })
  if (images.length) event.debug_meta = { images }
  return event
}

/**
 * The envelope that sends `event` to Sentry: its header names the DSN, which the relay checks against
 * Kinopeer's own project and sends it on to (server/telemetryRelay.ts → `sentryTarget`).
 */
export function errorEnvelope(event: SentryEvent, dsn: string, now = Date.now()): string {
  const header = { event_id: event.event_id, sent_at: new Date(now).toISOString(), dsn, sdk: event.sdk }
  return `${JSON.stringify(header)}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}\n`
}

// The browser builds send through Sentry's SDK (@sentry/react, the owner's choice: SPEC's decision log,
// 2026-12-05), whose events pass `scrubEvent` (its `beforeSend`) and breadcrumbs `scrubBreadcrumb`
// (its `beforeBreadcrumb`): each makes a new object of the fields it knows to be safe, so a field a
// later SDK adds isn't sent until it's added here.

/** An event as the SDK hands it to `beforeSend`, as far as `scrubEvent` reads it. */
export interface SdkEvent {
  event_id?: string
  timestamp?: number
  platform?: string
  level?: string
  release?: string
  environment?: string
  exception?: { values?: SdkException[] }
  breadcrumbs?: SdkBreadcrumb[]
  contexts?: { trace?: Record<string, unknown> }
  request?: { headers?: Record<string, string> }
  sdk?: { name?: string; version?: string }
  debug_meta?: { images?: { type?: string; code_file?: string; debug_id?: string }[] }
}

export interface SdkException {
  type?: string
  value?: string
  stacktrace?: { frames?: SdkFrame[] }
  mechanism?: { type?: string; handled?: boolean }
}

export interface SdkFrame {
  filename?: string
  abs_path?: string
  function?: string
  lineno?: number
  colno?: number
  in_app?: boolean
}

export interface SdkBreadcrumb {
  type?: string
  category?: string
  level?: string
  timestamp?: number
  /** Never kept: a click's element or a console line. */
  message?: string
  data?: Record<string, unknown>
}

/** The page the routes are read against: its origin, the path it's served under (ending in `/`), and which build. */
export interface RoutePage {
  origin: string
  base: string
  /**
   * The WebUI build, whose own routes go after its `#`, so every call under its path is another
   * service's (qBittorrent's API, or Prowlarr behind the same proxy), read as one outside the page.
   */
  webui: boolean
  /** Kinopeer's own services the builds call (TMDB's API, the TMDB proxy, the relay): an origin and the path its API is under. */
  services: { origin: string; path: string }[]
}

/**
 * The page `url` is: the server build's routes start at `/`; the WebUI build's page stays where
 * qBittorrent serves it, routing after its `#`, so its own path (without `index.html`, with or without
 * its last `/`) is the path it's served under. README advises against serving qBittorrent under a path,
 * but a proxy may still, and that path is a word of the person's choosing.
 */
export function pageOf(url: string, webui: boolean, services: readonly string[] = []): RoutePage {
  const parsed = new URL(url)
  const base = webui ? `${parsed.pathname.replace(/\/(?:index\.html)?$/, '')}/` : '/'
  // A service's address: none for one this build has none of (an empty TMDB proxy), one that isn't an
  // address, or one without an API's path (at its origin's root), which would claim every path there,
  // the page's own among them: its calls go as `OTHER_ROUTE`.
  const own = services.flatMap((service) => {
    try {
      const address = new URL(service)
      const path = address.pathname.replace(/\/$/, '')
      return path ? [{ origin: address.origin, path }] : []
    } catch {
      return []
    }
  })
  return { origin: parsed.origin, base, webui, services: own }
}

/** Where Prowlarr's and qBittorrent's API starts (`/api/v1/`), the last one in a path. */
const API_PREFIX = /\/api\/v\d+\//g
/**
 * Where the path of a call to one of Kinopeer's own services starts: its API's last segment (`/3`,
 * `/relay`), on its own origin and under its own path only (a service has one: `pageOf` leaves out one at its origin's root).
 */
function serviceStart(url: URL, page: RoutePage): number {
  const service = page.services.find(({ origin, path }) => url.origin === origin && `${url.pathname}/`.startsWith(`${path}/`))
  return service ? service.path.lastIndexOf('/') : -1
}

/**
 * The route of a URL outside the page whose path has no known prefix to start from. Outside the page a
 * path keeps its words only after a known prefix: `/api/vN/` on any origin, a service's API path
 * (`/3/`, `/relay/`) on that service's own origin. Anything else goes as this.
 */
export const OTHER_ROUTE = '/:path'

/**
 * The route a page's address or a call's URL shows: the path, or for the WebUI build, which routes
 * after the `#` (`/#/title/movie/1`), what follows it; as `routeTemplate` gives it. Against `page`, the
 * server build's own routes go as they are; anything else (in the WebUI build every call, qBittorrent's
 * API under the page's path, Prowlarr at the address the person saved, on the page's origin or
 * another; the TMDB proxy; the relay) keeps its path only from its API's prefix (the last `/api/vN/`,
 * else a service of Kinopeer's own from its API's path, `serviceStart`), else goes as `OTHER_ROUTE`, and a `#` route is read only on the page itself: the path before the prefix may be a
 * reverse proxy's or Prowlarr's URL Base, words of the person's choosing.
 */
export function routeOfUrl(url: string, page?: RoutePage): string {
  let parsed: URL
  try {
    parsed = new URL(url, page ? `${page.origin}${page.base}` : 'http://kinopeer.invalid')
  } catch {
    return '/'
  }
  const path = parsed.pathname
  const under = page && parsed.origin === page.origin && `${path}/`.startsWith(page.base) ? path.slice(page.base.length - 1) : undefined
  const onPage = !page || (under !== undefined && (!page.webui || /^\/?(?:index\.html)?$/.test(under)))
  if (onPage && parsed.hash.startsWith('#/')) return routeTemplate(parsed.hash.slice(1))
  if (!page) return routeTemplate(path)
  // The WebUI page by its file, before its router writes the `#`, is its first screen too.
  if (onPage) return page.webui ? '/' : routeTemplate(path)
  const api = [...path.matchAll(API_PREFIX)].at(-1)?.index ?? serviceStart(parsed, page)
  return api >= 0 ? routeTemplate(path.slice(api)) : OTHER_ROUTE
}

/** The frame as `stackFrames` would give it, or nothing when its file isn't one of the code's. */
function scrubFrame(frame: SdkFrame): SentryFrame[] {
  const absPath = framePath(frame.abs_path ?? frame.filename ?? '')
  if (!absPath) return []
  const inApp = absPath.startsWith('app:///')
  const scrubbed: SentryFrame = { in_app: inApp, filename: absPath, abs_path: absPath }
  const name = inApp ? functionName(frame.function) : undefined
  if (name) scrubbed.function = name
  if (Number.isInteger(frame.lineno)) scrubbed.lineno = frame.lineno
  if (Number.isInteger(frame.colno)) scrubbed.colno = frame.colno
  return [scrubbed]
}

// The SDK's longest is `auto.browser.global_handlers.onunhandledrejection`, 49 characters.
const MECHANISMS = /^[\w.]{1,80}$/

/**
 * The exception with only what is safe. Its frames are read from `error`'s own stack when the event is
 * of an error (`scrubEvent`): null when this exception isn't of the error or one of its causes, which
 * then goes without frames; undefined when what was thrown isn't an error, whose frames are the SDK's.
 */
function scrubException(exception: SdkException, error?: Error | null): Omit<SentryException, 'mechanism'> & { mechanism?: { type: string; handled?: boolean } } {
  const scrubbed: ReturnType<typeof scrubException> = { type: typeof exception.type === 'string' && /^[A-Z][\w$]{0,60}$/.test(exception.type) ? exception.type : 'Error' }
  const value = safeMessage(exception.value)
  if (value) scrubbed.value = value
  const frames =
    error === undefined
      ? exception.stacktrace?.frames?.slice(-MAX_FRAMES).flatMap(scrubFrame)
      : error && typeOf(error) === scrubbed.type
        ? stackFrames(error.stack, error.message)
        : undefined
  if (frames?.length) scrubbed.stacktrace = { frames }
  const mechanism = exception.mechanism
  if (mechanism?.type && MECHANISMS.test(mechanism.type)) {
    scrubbed.mechanism = { type: mechanism.type, ...(typeof mechanism.handled === 'boolean' ? { handled: mechanism.handled } : {}) }
  }
  return scrubbed
}

/**
 * A breadcrumb with only what can't name anything of the person's: a navigation's routes and a
 * request's method, route template and status, the app's pages and calls without their queries or
 * the addresses they went to. Any other (a click with the element's text, a console line) is dropped:
 * null.
 */
export function scrubBreadcrumb(breadcrumb: SdkBreadcrumb, page?: RoutePage): SdkBreadcrumb | null {
  const kept: SdkBreadcrumb = { category: breadcrumb.category }
  if (breadcrumb.type) kept.type = breadcrumb.type
  if (breadcrumb.level) kept.level = breadcrumb.level
  if (typeof breadcrumb.timestamp === 'number') kept.timestamp = breadcrumb.timestamp
  const data = breadcrumb.data ?? {}
  if (breadcrumb.category === 'navigation') {
    return { ...kept, data: { from: routeOfUrl(String(data.from ?? ''), page), to: routeOfUrl(String(data.to ?? ''), page) } }
  }
  if (breadcrumb.category === 'fetch' || breadcrumb.category === 'xhr') {
    const scrubbed: Record<string, unknown> = { url: routeOfUrl(String(data.url ?? ''), page) }
    if (typeof data.method === 'string' && /^[A-Z]{1,10}$/.test(data.method)) scrubbed.method = data.method
    if (Number.isInteger(data.status_code)) scrubbed.status_code = data.status_code
    return { ...kept, data: scrubbed }
  }
  return null
}

/**
 * The error and the errors it was caused by, oldest first, as the SDK lists them: its linked errors
 * follow a cause only while it's an error, up to `MAX_CAUSES`.
 */
function errorChain(error: Error): Error[] {
  const chain: Error[] = []
  for (let one: unknown = error; one instanceof Error && chain.length <= MAX_CAUSES; one = one.cause) chain.push(one)
  return chain.reverse()
}

/** What `scrubEvent` keeps beside the event: the page's address, the build and the install ID. */
export interface ScrubContext {
  /** The page's address, which the event goes under as its route's template. */
  url: string
  /** The page the routes are read against (`pageOf`, `routeOfUrl`). */
  page?: RoutePage
  build: ErrorBuild
  installId: string | null
  /**
   * What was thrown, as the SDK hands it with the event (`hint.originalException`). When it's an error,
   * the frames are read from its own stack and its causes' with `stackFrames`, not taken from the SDK's
   * parser, which skips only the first line of the header V8 repeats the message in, so a message's
   * next line that looks like a frame would go as one.
   */
  error?: unknown
}

/**
 * The event the SDK made, with only what `errorEvent` would send and what the SDK adds that is safe:
 * the breadcrumbs `scrubBreadcrumb` keeps, the trace context (which ties an error to its trace, #645)
 * and the browser's `User-Agent`, which names the browser and the system, not the person. The IP
 * address isn't inferred (`SDK`'s settings), the page's address goes as its route's template, and the
 * debug IDs only for the app's own files, under the path their frames carry.
 */
export function scrubEvent(event: SdkEvent, context: ScrubContext): Record<string, unknown> {
  const scrubbed: Record<string, unknown> = {}
  for (const key of ['event_id', 'timestamp', 'platform', 'level', 'release', 'environment'] as const) {
    if (event[key] !== undefined) scrubbed[key] = event[key]
  }
  scrubbed.sdk = { name: event.sdk?.name, version: event.sdk?.version, settings: SDK.settings }
  scrubbed.transaction = routeOfUrl(context.url, context.page)
  scrubbed.tags = { build: context.build }
  if (context.installId) scrubbed.user = { id: context.installId }
  const sdkValues = event.exception?.values?.slice(-(MAX_CAUSES + 1)) ?? []
  // Lined up from the end: the SDK lists the error caught last, after what caused it.
  const errors = context.error instanceof Error ? errorChain(context.error) : undefined
  const values = sdkValues.map((one, index) => scrubException(one, errors && (errors[errors.length - sdkValues.length + index] ?? null)))
  if (values.length) scrubbed.exception = { values }
  const breadcrumbs = event.breadcrumbs?.map((one) => scrubBreadcrumb(one, context.page)).filter((one) => one !== null)
  if (breadcrumbs?.length) scrubbed.breadcrumbs = breadcrumbs
  if (event.contexts?.trace) {
    const { trace_id, span_id, parent_span_id } = event.contexts.trace
    scrubbed.contexts = { trace: { trace_id, span_id, ...(parent_span_id ? { parent_span_id } : {}) } }
  }
  const agent = event.request?.headers?.['User-Agent']
  if (typeof agent === 'string') scrubbed.request = { headers: { 'User-Agent': agent.slice(0, 512) } }
  const images = (event.debug_meta?.images ?? []).flatMap((image) => {
    const file = image.type === 'sourcemap' && image.code_file ? framePath(image.code_file) : undefined
    return file && typeof image.debug_id === 'string' ? [{ type: 'sourcemap' as const, code_file: file, debug_id: image.debug_id }] : []
  })
  if (images.length) scrubbed.debug_meta = { images }
  return scrubbed
}
