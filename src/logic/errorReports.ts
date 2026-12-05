// Error reports to Sentry (#643), built the same way for the server and both browser builds: an
// error becomes a Sentry event that carries only what can't reveal anything about the person or
// what they download (the Telemetry milestone's red line, docs/PRIVACY.md), then an envelope the
// relay passes on (server/telemetryRelay.ts). Whatever isn't known to be safe is left out rather
// than cleaned: a message passes only when one of the engines' own messages matches it whole, a
// path only as a route template, a stack frame only with the app's own file. The server's Docker
// image copies this file by name (Dockerfile), so it imports nothing.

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
const SAFE_MESSAGES: RegExp[] = [
  // V8 (Chrome, Edge, Node)
  new RegExp(String.raw`^Cannot read properties of (undefined|null) \(reading '[\w$]{1,60}'\)$`),
  new RegExp(String.raw`^Cannot set properties of (undefined|null) \(setting '[\w$]{1,60}'\)$`),
  new RegExp(String.raw`^${CODE} is not (a function|defined|iterable|a constructor)$`),
  new RegExp(String.raw`^Cannot access '[\w$]{1,60}' before initialization$`),
  new RegExp(String.raw`^Assignment to constant variable\.$`),
  // WebKit (Safari)
  new RegExp(String.raw`^(undefined|null) is not an object \(evaluating '${CODE}'\)$`),
  new RegExp(String.raw`^Can't find variable: [\w$]{1,60}$`),
  // SpiderMonkey (Firefox)
  new RegExp(String.raw`^${CODE} is (undefined|null)$`),
  new RegExp(String.raw`^can't access property "[\w$]{1,60}", ${CODE} is (undefined|null)$`),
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

/** The message if it's one of the engines' own that names nothing but the code; otherwise undefined. */
export function safeMessage(message: unknown): string | undefined {
  if (typeof message !== 'string') return undefined
  // React's production errors give their number, then its arguments in a link: the number is enough.
  const react = /^Minified React error #(\d{1,4});/.exec(message)
  if (react) return `Minified React error #${react[1]}`
  return SAFE_MESSAGES.some((safe) => safe.test(message)) ? message : undefined
}

/**
 * A path as a route template: the query and the fragment dropped, and each segment that isn't a
 * lowercase word (or an API's version, `v2`) put as `:id`, so a torrent's hash, a TMDB id or a file
 * name never goes: `/title/movie/550/releases?q=…` is `/title/movie/:id/releases`.
 */
export function routeTemplate(path: string): string {
  const bare = path.split(/[?#]/, 1)[0]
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
  const asset = /\/assets\/([\w.-]{1,120}\.m?js)$/.exec(bare)
  if (asset) return `app:///assets/${asset[1]}`
  // The last `server/` or `src/` in the path, so nothing of the folder it was installed in goes.
  const own = /^.*\/((?:server|src)(?:\/[\w-][\w.-]{0,80}){1,6}\.[mc]?[jt]sx?)$/.exec(bare)
  if (own) return `app:///${own[1]}`
  return undefined
}

const V8_FRAME = /^\s*at (?:(?:async )?(.+?) \()?(.+?):(\d+):(\d+)\)?$/
const GECKO_FRAME = /^\s*(?:(.*?)@)(.+?):(\d+):(\d+)$/

/** A function's name as the stack gives it, if it's one of the code's. */
function functionName(name: string | undefined): string | undefined {
  if (!name) return undefined
  const plain = name.replace(/^new /, '')
  return /^[\w$.<>]{1,80}$/.test(plain) ? plain : undefined
}

/**
 * Sentry's frames for a stack in V8's form (Chrome, Edge, Node) or SpiderMonkey's and WebKit's
 * (Firefox, Safari), oldest first, as Sentry has them; lines of neither form are skipped.
 */
export function stackFrames(stack: unknown): SentryFrame[] {
  if (typeof stack !== 'string') return []
  const frames: SentryFrame[] = []
  for (const line of stack.split('\n')) {
    const match = V8_FRAME.exec(line) ?? GECKO_FRAME.exec(line)
    if (!match) continue
    const absPath = framePath(match[2])
    const frame: SentryFrame = { in_app: absPath?.startsWith('app:///') ?? false }
    const name = functionName(match[1])
    if (name) frame.function = name
    if (absPath) Object.assign(frame, { filename: absPath, abs_path: absPath, lineno: Number(match[3]), colno: Number(match[4]) })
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
    const frames = stackFrames(error.stack)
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
  for (let cause = (error as { cause?: unknown } | null)?.cause; cause !== undefined && chain.length <= MAX_CAUSES; cause = (cause as { cause?: unknown } | null)?.cause) {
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
