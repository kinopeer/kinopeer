import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ConnectionFailure } from '../src/api/connectionFailure.ts'
import type { FailingIndexers, MagnetResponse, ProwlarrErrorBody, ProwlarrStatus, SearchType } from '../src/api/prowlarr/types.ts'
import {
  downloadUrl,
  enabledIndexers,
  FLARESOLVERR_TIMEOUT_MS,
  failedIds,
  flareSolverrFacts,
  indexerNames,
  isTorrentFile,
  searchQuery,
  toReleases,
  type FlareSolverrFacts,
  type ProwlarrIndexer,
  type ProwlarrIndexerStatus,
  type ProwlarrRelease,
} from '../src/releases/prowlarrResults.ts'
import { abandoned } from './abandoned.ts'
import { connectionFailure } from './connectionFailure.ts'
import { textPrefix } from './textPrefix.ts'

/**
 * Same-origin bridge to Prowlarr. Unlike a plain proxy it reshapes responses, because Prowlarr's
 * download links carry its API key and must not reach the browser:
 *
 * GET /prowlarr/search?query=…&type=search|movie|tvsearch&categories=2000 → Release[]
 * GET /prowlarr/download?token=… → the .torrent file, or { magnet } when the release is a magnet link
 * GET /prowlarr/status → { version, indexers }, to check the connection from Settings
 * GET /prowlarr/failing?within=ms → { indexers: names }, the enabled indexers that failed in the last
 *   `within` ms (since a search started) or that Prowlarr has put on hold after failures (its search
 *   skips those and says nothing)
 *
 * Runs as Vite middleware in dev and in the production server.
 */
export interface ProwlarrConfig {
  /**
   * The address, e.g. http://192.168.1.10:9696, without a trailing slash: PROWLARR_URL, else the one
   * saved from the app (server/settings.ts), read on every request, so a saved one applies at once.
   */
  url: () => string | undefined
  /** A function when the key is read on every request, e.g. from Prowlarr's own config.xml. */
  apiKey?: string | (() => Promise<string | undefined>)
  /** How long /prowlarr/failing waits for Prowlarr. Default 5 s. */
  failingTimeoutMs?: number
}

type Next = (error?: unknown) => void
export type Middleware = (request: IncomingMessage, response: ServerResponse, next: Next) => void

const PREFIX = '/prowlarr/'
const SEARCH_TYPES = new Set(['search', 'movie', 'tvsearch'])
const MAX_REDIRECTS = 3

function send(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(JSON.stringify(body))
}

function fail(response: ServerResponse, status: number, error: ProwlarrErrorBody['error'], failure?: ConnectionFailure): void {
  send(response, status, { error, ...(failure && { failure }) } satisfies ProwlarrErrorBody)
}

/** `signal` gives Prowlarr's requests up once the browser's request is gone. */
type Handler = (base: string, apiKey: string, query: URLSearchParams, response: ServerResponse, signal: AbortSignal) => Promise<void>

async function search(base: string, apiKey: string, query: URLSearchParams, response: ServerResponse, signal: AbortSignal): Promise<void> {
  const term = query.get('query')?.trim()
  const type = query.get('type') ?? 'search'
  const categories = query.getAll('categories')
  if (!term || !SEARCH_TYPES.has(type) || categories.some((category) => !/^\d+$/.test(category))) {
    return fail(response, 400, 'bad-request')
  }

  const upstream = await fetch(`${base}/api/v1/search?${searchQuery(term, type as SearchType, categories)}`, {
    headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
    signal,
  })
  if (upstream.status === 401) return fail(response, 502, 'unauthorized')
  if (!upstream.ok) return fail(response, 502, 'upstream')

  send(response, 200, toReleases((await upstream.json()) as ProwlarrRelease[]))
}

async function download(base: string, apiKey: string, query: URLSearchParams, response: ServerResponse, signal: AbortSignal): Promise<void> {
  let url: URL | undefined = downloadUrl(base, query.get('token') ?? '', apiKey)
  if (!url) return fail(response, 400, 'bad-request')

  // Prowlarr answers with the file, or redirects to a magnet link or to the tracker's own link.
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const upstream: Response = await fetch(url, {
      redirect: 'manual',
      headers: hop === 0 ? { 'X-Api-Key': apiKey } : undefined,
      signal,
    }).catch((error: unknown) => {
      // A later hop is the indexer's own host, not Prowlarr: why it didn't answer is no cause of Prowlarr's.
      throw hop === 0 ? error : new Error('The indexer’s link didn’t answer')
    })
    const location = upstream.headers.get('location')
    if (upstream.status >= 300 && upstream.status < 400 && location) {
      if (location.startsWith('magnet:')) return send(response, 200, { magnet: location } satisfies MagnetResponse)
      const next: URL = new URL(location, url)
      if (next.protocol !== 'http:' && next.protocol !== 'https:') return fail(response, 502, 'upstream')
      url = next
      continue
    }
    if (upstream.status === 401) return fail(response, 502, 'unauthorized')
    if (upstream.status === 404) return fail(response, 404, 'not-found')
    if (!upstream.ok) return fail(response, 502, 'upstream')

    const bytes = new Uint8Array(await upstream.arrayBuffer())
    if (!isTorrentFile(bytes)) return fail(response, 502, 'upstream')
    response.statusCode = 200
    response.setHeader('Content-Type', 'application/x-bittorrent')
    response.setHeader('Cache-Control', 'no-store')
    response.end(bytes)
    return
  }
  fail(response, 502, 'upstream')
}

/**
 * Prowlarr's version and how many indexers it has enabled, for Settings' check and the usage
 * heartbeat (server/usage.ts); 'unauthorized' when Prowlarr refuses the key, 'upstream' when it
 * answers anything else. Rejects when nothing answers. With `flaresolverr`, for the heartbeat only
 * (#713), also what it says about FlareSolverr, from the same indexer list and, once that is read,
 * Prowlarr's proxies and indexer statuses, which get `FLARESOLVERR_TIMEOUT_MS` of their own and are
 * left out on their own when either isn't read in time.
 */
export async function readProwlarrStatus(
  base: string,
  apiKey: string,
  signal: AbortSignal,
  options: { flaresolverr?: boolean } = {},
): Promise<(ProwlarrStatus & { flaresolverr?: FlareSolverrFacts }) | 'unauthorized' | 'upstream'> {
  const headers = { 'X-Api-Key': apiKey, Accept: 'application/json' }
  const [system, indexers] = await Promise.all([
    fetch(`${base}/api/v1/system/status`, { headers, signal }),
    fetch(`${base}/api/v1/indexer`, { headers, signal }),
  ])
  if (system.status === 401 || indexers.status === 401) return 'unauthorized'
  if (!system.ok || !indexers.ok) return 'upstream'

  const { version } = (await system.json()) as { version?: string }
  const list = (await indexers.json()) as ProwlarrIndexer[]
  const status = { version: version ?? '', indexers: enabledIndexers(list) }
  if (!options.flaresolverr) return status
  // A timer rather than AbortSignal.timeout, so the tests' fake clock runs it, with the reason
  // `AbortSignal.timeout` gives, which request tracing reads as a timeout rather than as cancelled.
  const timed = new AbortController()
  const timer = setTimeout(() => timed.abort(new DOMException('Prowlarr didn’t answer in time', 'TimeoutError')), FLARESOLVERR_TIMEOUT_MS)
  /** A list from Prowlarr, or undefined for anything else, a request given up on included. */
  const optionalList = (path: string): Promise<unknown[] | undefined> =>
    fetch(`${base}${path}`, { headers, signal: AbortSignal.any([signal, timed.signal]) })
      .then(async (response) => {
        if (!response.ok) {
          await response.body?.cancel()
          return undefined
        }
        const body: unknown = await response.json()
        return Array.isArray(body) ? body : undefined
      })
      .catch(() => undefined)
  const [proxies, statuses] = await Promise.all([optionalList('/api/v1/indexerproxy'), optionalList('/api/v1/indexerstatus')]).finally(() => clearTimeout(timer))
  if (!proxies || !statuses) return status
  return { ...status, flaresolverr: flareSolverrFacts(list, proxies, statuses, Date.now()) }
}

async function status(base: string, apiKey: string, _query: URLSearchParams, response: ServerResponse, signal: AbortSignal): Promise<void> {
  const answer = await readProwlarrStatus(base, apiKey, signal)
  if (typeof answer === 'string') return fail(response, 502, answer)
  send(response, 200, answer)
}

/**
 * The longest `within` accepted, as the client's MAX_FAILING_WITHIN_MS (a value, so not imported:
 * the image carries of src/ only the modules the Dockerfile copies; a test keeps them equal).
 */
export const MAX_WITHIN_MS = 10 * 60 * 1000

/**
 * `within` is how long ago the search started, measured by the browser on its own monotonic clock:
 * a duration, so a phone whose clock is off still asks about the right moment, which the server
 * dates by its own clock (on the same machine as Prowlarr's, on Umbrel).
 */
function failing(timeoutMs: number): Handler {
  return async (base, apiKey, query, response, signal) => {
    const within = query.get('within') ?? ''
    if (!/^\d+$/.test(within) || Number(within) > MAX_WITHIN_MS) return fail(response, 400, 'bad-request')
    const since = Date.now() - Number(within)
    // A note beside the results isn't worth a request that hangs: give up and say unreachable.
    const init = { headers: { 'X-Api-Key': apiKey, Accept: 'application/json' }, signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) }
    /** A list from Prowlarr; anything else (an error, a proxy's login page) is an UpstreamError. */
    const list = async (path: string): Promise<unknown[]> => {
      const upstream = await fetch(`${base}${path}`, init)
      if (!upstream.ok) {
        // Free the connection now rather than when the body is collected.
        await upstream.body?.cancel()
        throw new UpstreamError(upstream.status === 401 ? 'unauthorized' : 'upstream')
      }
      const body: unknown = await upstream.json().catch(() => undefined)
      if (!Array.isArray(body)) throw new UpstreamError('upstream')
      return body
    }
    try {
      const failed = failedIds((await list('/api/v1/indexerstatus')) as ProwlarrIndexerStatus[], since, Date.now())
      // The indexer list carries every indexer's full definition: fetch it only to name a failure.
      const indexers = failed.size ? ((await list('/api/v1/indexer')) as ProwlarrIndexer[]) : []
      send(response, 200, { indexers: indexerNames(indexers, failed) } satisfies FailingIndexers)
    } catch (error) {
      if (error instanceof UpstreamError) return fail(response, 502, error.code)
      throw error
    }
  }
}

class UpstreamError extends Error {
  readonly code: 'unauthorized' | 'upstream'

  constructor(code: 'unauthorized' | 'upstream') {
    super(code)
    this.code = code
  }
}

/**
 * Whether `base` answers as Prowlarr without its key, for Find (#511): its sign-in page, which it
 * serves to anyone, has Prowlarr's name in its title, where Sonarr's and Radarr's have theirs
 * (Prowlarr's frontend/src/login.html). The key never goes to an address that isn't checked yet.
 * Rejects when nothing answers, or `signal` aborts first.
 */
export async function answersAsProwlarr(base: string, signal?: AbortSignal): Promise<boolean> {
  const response = await fetch(`${base}/login`, { redirect: 'manual', signal })
  return (await textPrefix(response)).includes('<title>Login - Prowlarr</title>')
}

/** Prowlarr's API key from its config.xml (<ApiKey>…</ApiKey>), or undefined when it can't be read. */
export async function readProwlarrApiKey(configXmlPath: string): Promise<string | undefined> {
  try {
    const xml = await readFile(configXmlPath, 'utf8')
    return /<ApiKey>\s*([^<\s]+)\s*<\/ApiKey>/.exec(xml)?.[1]
  } catch {
    return undefined
  }
}

export function prowlarrMiddleware(config: ProwlarrConfig): Middleware {
  const getKey = typeof config.apiKey === 'function' ? config.apiKey : async () => config.apiKey as string | undefined
  const handlers: Record<string, Handler> = { search, download, status, failing: failing(config.failingTimeoutMs ?? 5000) }

  return (request, response, next) => {
    const url = new URL(request.url ?? '/', 'http://kinopeer.local')
    if (!url.pathname.startsWith(PREFIX)) return next()
    // Before the key is read, so a browser gone meanwhile is noticed.
    const signal = abandoned(response)
    void (async () => {
      const apiKey = (await getKey())?.trim()
      const base = config.url()
      if (!base || !apiKey) return fail(response, 503, 'not-configured')
      if (request.method !== 'GET') return fail(response, 404, 'not-found')

      const route = url.pathname.slice(PREFIX.length)
      // Own keys only, so /prowlarr/constructor is a 404 like any unknown route.
      const handler = Object.hasOwn(handlers, route) ? handlers[route] : undefined
      if (!handler) return fail(response, 404, 'not-found')
      // Errors never echo upstream URLs: they would contain the API key.
      await handler(base, apiKey, url.searchParams, response, signal)
    })().catch((error: unknown) => {
      if (!response.headersSent) fail(response, 502, 'unreachable', connectionFailure(error))
      else response.end()
    })
  }
}
