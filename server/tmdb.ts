import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { abandoned } from './abandoned.ts'
import type { Middleware } from './prowlarr.ts'
import { BRIDGE_HEADER } from './qbittorrent.ts'
import { VERSION } from './version.ts'

/**
 * Same-origin bridge to TMDB that adds the key server-side, so it never reaches the browser:
 *
 * /tmdb/search/multi?query=… → https://api.themoviedb.org/3/search/multi?query=…&api_key=$TMDB_API_KEY
 * /tmdb-img/w342/abc.jpg → https://image.tmdb.org/t/p/w342/abc.jpg
 *
 * Accepts either a v3 API key or a v4 read access token (a JWT, sent as a bearer token). The key
 * is the one saved from the app (server/settings.ts) or TMDB_API_KEY. Without one, API calls go to
 * Kinopeer's TMDB proxy (`proxyBase`, tmdb-proxy/), which adds Kinopeer's key. Browser cookies are
 * never passed on. Runs as Vite middleware in dev and in the production server.
 */
export interface TmdbConfig {
  /** A function when the key can change while the server runs (saved from the app). */
  apiKey?: string | (() => string | undefined)
  /**
   * Kinopeer's TMDB proxy, `https://<worker>/3`, for calls without a key; none answers 401, so the
   * app asks for a key.
   */
  proxyBase?: string
  /** Overridable for tests. */
  apiBase?: string
  imageBase?: string
  /** How long a call or an image may take to start answering; TMDB_TIMEOUT_MS by default. */
  timeoutMs?: number
}

export const API_BASE = 'https://api.themoviedb.org/3'
export const IMAGE_BASE = 'https://image.tmdb.org/t/p'
/**
 * How long a call or an image may take to start answering before it's given up with a 504 (its
 * body may then take longer): as long as the client's
 * title lookups wait (LOOKUP_TIMEOUT_MS), so a hung TMDB or proxy holds no connection for longer.
 */
export const TMDB_TIMEOUT_MS = 15_000
/**
 * Sent on every call to TMDB and Kinopeer's proxy, in place of Node's own `node`: the proxy's zone
 * can tell which released versions still call it, since a path stays while one does (tmdb-proxy/).
 * The version alone, nothing about the install.
 */
export const USER_AGENT = `Kinopeer/${VERSION}`
const API_PREFIX = '/tmdb/'
const IMAGE_PREFIX = '/tmdb-img/'
/** Upstream response headers passed on to the browser; the content type goes through `contentType`. */
// retry-after: how long a 429 (TMDB's, or the proxy's over its limit per IP) asks the client to wait.
const RESPONSE_HEADERS = ['cache-control', 'last-modified', 'etag', 'expires', 'retry-after']

/**
 * The content types passed on: JSON from the API, raster images from the images. Anything else is
 * sent as bytes to download, since a page in another type opened at its address would be Kinopeer's
 * own: HTML, or an SVG (TMDB's logos, which its users upload), which can carry a script.
 */
const API_TYPE = /^application\/json\b/i
const IMAGE_TYPE = /^image\/(jpeg|png|webp|gif|avif)\b/i

/** An encoded slash or backslash: fetch keeps it, but a server on the way that decodes it first would resolve the dots around it. */
const ENCODED_SEPARATOR = /%2f|%5c/i

/**
 * Whether fetch keeps `path` (what follows the bridge's prefix) as written, so the call stays under
 * /3/ or /t/p/: it resolves dot segments, encoded ones too, reads a backslash as a slash and drops
 * tabs and newlines, which would reach other paths with the user's key or on the proxy's host (#305).
 * The client sends no encoded separator in a path either. The query keeps its dots, which fetch
 * leaves alone.
 */
function keptAsWritten(path: string): boolean {
  const written = `/prefix/${path.split('?', 1)[0]}`
  return !ENCODED_SEPARATOR.test(written) && new URL(written, 'http://bridge.test').pathname === written
}

function contentType(sent: string | null, isApi: boolean): string {
  return sent && (isApi ? API_TYPE : IMAGE_TYPE).test(sent) ? sent : 'application/octet-stream'
}

/** The URL and headers for a TMDB API call with `key`, which is a v3 key or a v4 token. */
function authorize(key: string, url: string): { url: string; headers: Record<string, string> } {
  if (key.startsWith('eyJ')) return { url, headers: { Authorization: `Bearer ${key}` } }
  return { url: `${url}${url.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}`, headers: {} }
}

/** Whether TMDB accepts `key`. Rejects when TMDB can't be reached, or `signal` aborts first. */
export async function checkTmdbKey(key: string, apiBase = API_BASE, signal?: AbortSignal): Promise<boolean> {
  const { url, headers } = authorize(key, `${apiBase}/authentication`)
  const response = await fetch(url, { headers: { ...headers, Accept: 'application/json', 'User-Agent': USER_AGENT }, signal })
  if (response.status === 401) return false
  if (!response.ok) throw new Error(`TMDB responded ${response.status}`)
  return true
}

async function forward(
  url: string,
  headers: Record<string, string>,
  isApi: boolean,
  request: IncomingMessage,
  response: ServerResponse,
  signal: AbortSignal,
  answered: () => void,
) {
  if (request.headers.accept) headers.Accept = request.headers.accept
  // Never the browser's own: the proxy's zone reads which versions call it.
  headers['User-Agent'] = USER_AGENT
  const upstream = await fetch(url, { method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers, signal })
  answered()
  response.statusCode = upstream.status
  response.setHeader('Content-Type', contentType(upstream.headers.get('content-type'), isApi))
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) response.setHeader(name, value)
  }
  if (!upstream.body) return void response.end()
  Readable.fromWeb(upstream.body as ReadableStream<Uint8Array>)
    .on('error', () => response.destroy())
    .pipe(response)
}

function keyOf(config: TmdbConfig): string | undefined {
  return (typeof config.apiKey === 'function' ? config.apiKey() : config.apiKey)?.trim() || undefined
}

/**
 * Where an API call to `rest` (a path under /3/ with its query) goes: TMDB with the key, else
 * Kinopeer's proxy without any, else nowhere.
 */
function apiTarget(config: TmdbConfig, rest: string): { url: string; headers: Record<string, string> } | undefined {
  const key = keyOf(config)
  if (key) return authorize(key, `${config.apiBase ?? API_BASE}/${rest}`)
  // No Authorization or key of any kind: the proxy adds its own, and Workers Cache in front of it
  // bypasses a request that carries Authorization.
  return config.proxyBase ? { url: `${config.proxyBase}/${rest}`, headers: {} } : undefined
}

/**
 * A TMDB API call the server makes itself, such as a finished download's title, the way the
 * bridge sends the browser's (with the key, else through Kinopeer's proxy) and with its time
 * limit. Resolves to the answer's JSON; rejects without a key or a proxy, when TMDB refuses or
 * doesn't answer in time, never with the URL, which may hold the key.
 */
export async function tmdbJson(config: TmdbConfig, rest: string): Promise<unknown> {
  const target = apiTarget(config, rest)
  if (!target) throw new Error('No TMDB key')
  let response: Response
  try {
    response = await fetch(target.url, {
      headers: { ...target.headers, Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(config.timeoutMs ?? TMDB_TIMEOUT_MS),
    })
    if (response.ok) return await response.json()
  } catch {
    throw new Error('TMDB did not answer')
  }
  throw new Error(`TMDB responded ${response.status}`)
}

export function tmdbMiddleware(config: TmdbConfig): Middleware {
  const imageBase = config.imageBase ?? IMAGE_BASE
  const timeoutMs = config.timeoutMs ?? TMDB_TIMEOUT_MS

  return (request, response, next) => {
    const path = request.url ?? '/'
    const isApi = path.startsWith(API_PREFIX)
    if (!isApi && !path.startsWith(IMAGE_PREFIX)) return next()
    // On every answer, so the client tells TMDB's failure from one that never reached this server.
    response.setHeader(BRIDGE_HEADER, '1')
    const fail = (status: number, message: string) => {
      response.statusCode = status
      response.setHeader('Content-Type', 'application/json; charset=utf-8')
      response.end(JSON.stringify({ status_message: message }))
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'Method not allowed')
    const rest = path.slice(isApi ? API_PREFIX.length : IMAGE_PREFIX.length)
    if (!keptAsWritten(rest)) return fail(404, 'Not found')

    let target = { url: `${imageBase}/${rest}`, headers: {} as Record<string, string> }
    if (isApi) {
      const api = apiTarget(config, rest)
      // The app treats 401 as a missing or invalid key and asks for one.
      if (!api) return fail(401, 'The TMDB API key is not set')
      target = api
    }

    // The time limit is for the answer to start: a body that streams longer, such as an image to a
    // slow phone, isn't cut off.
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(new DOMException('TMDB didn’t answer in time', 'TimeoutError')), timeoutMs)
    const signal = AbortSignal.any([abandoned(response), timeout.signal])
    // Errors never echo the upstream URL: it may contain the key.
    forward(target.url, target.headers, isApi, request, response, signal, () => clearTimeout(timer)).catch(() => {
      // A request that failed before its headers leaves no timer behind.
      clearTimeout(timer)
      if (response.headersSent) response.destroy()
      else if (timeout.signal.aborted) fail(504, 'TMDB didn’t answer in time')
      else fail(502, 'TMDB is unreachable')
    })
  }
}
