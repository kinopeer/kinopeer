import type { IncomingMessage, ServerResponse } from 'node:http'
import { abandoned } from './abandoned.ts'
import { connectionFailure } from './connectionFailure.ts'
import type { Container } from './container.ts'
import type { Middleware } from './prowlarr.ts'
import { textPrefix } from './textPrefix.ts'

/**
 * Same-origin bridge to qBittorrent's Web API: /qbt/api/v2/… → {qBittorrent's address}/api/v2/…, the
 * address QBITTORRENT_URL sets, else the one saved from the app (server/settings.ts).
 *
 * It forwards only the calls Kinopeer's client makes (ENDPOINTS), and only from the client: every
 * request carries the X-Kinopeer header, which a page on another site can't add without a CORS
 * preflight, and the bridge allows none. That stands in for qBittorrent's own CSRF check, which
 * can't see the browser: Origin and Referer are rewritten to the target so it passes. The server
 * logs in itself with the credentials it has (saved from the app, else QBITTORRENT_USERNAME and
 * QBITTORRENT_PASSWORD, only while QBITTORRENT_URL sets the address: `kinopeerServer`), keeps the session and logs in again when it expires, so the browser never
 * sees the password or a qBittorrent cookie. Without credentials, or after qBittorrent rejects
 * them, requests go without a session: that works with qBittorrent's auth bypass, and otherwise
 * answers 403 so the app asks for a login (server/settings.ts saves it). The browser can't reach
 * /auth/* itself, so it can't get the server's IP banned.
 *
 * Runs as Vite middleware in dev and in the production server. The server's own jobs (the matches
 * cleanup, the notifications, the usage heartbeat's reads) go through the same session with `get` and `post`.
 */
export interface QbittorrentCredentials {
  username: string
  password: string
}

export interface QbittorrentConfig {
  /**
   * The address, e.g. http://192.168.1.10:8080, without a trailing slash: read on every request, so
   * an address saved from the app applies at once.
   */
  url: () => string | undefined
  /** Read on every request, so credentials saved from the app apply at once. */
  credentials?: () => QbittorrentCredentials | undefined
  /** The container Kinopeer runs in, for `SOURCE_HEADER`; none outside one. */
  container?: Container
}

export type LoginResult = { status: 'ok'; cookie: string } | { status: 'invalid' } | { status: 'banned' } | { status: 'not-qbittorrent' }

/**
 * Logs in to qBittorrent at `base`. 'banned' is a 403 (the IP is banned after failed logins), and
 * 'not-qbittorrent' a redirect or any other error, which qBittorrent's login doesn't answer with (a
 * wrong address, a proxy in front); rejects when nothing answers, or `signal` aborts first.
 */
export async function qbittorrentLogin(
  base: string,
  username: string,
  password: string,
  signal?: AbortSignal,
): Promise<LoginResult> {
  const response = await fetch(`${base}/api/v2/auth/login`, {
    method: 'POST',
    headers: { Origin: base, Referer: `${base}/` },
    body: new URLSearchParams({ username, password }),
    // Never on to wherever a redirect points: the password goes to qBittorrent's address only, and
    // the bridge doesn't follow redirects either, so an address that redirects isn't qBittorrent's.
    redirect: 'manual',
    signal,
  })
  const text = (await response.text()).trim()
  // Wrong credentials: 401 since qBittorrent 5.3, 200 "Fails." before.
  if (response.status === 401 || (response.ok && text === 'Fails.')) return { status: 'invalid' }
  if (response.status === 403) return { status: 'banned' }
  if (!response.ok) return { status: 'not-qbittorrent' }
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0].trim())
    .filter(Boolean)
    .join('; ')
  return { status: 'ok', cookie }
}

/**
 * Whether `response` is qBittorrent's Host header validation refusing the request (on by default):
 * it answers 401 to every request whose `Host` carries another port than its Web UI's, as when the
 * Web UI is published on another port of the host (`18080:8080`), the login included. Told from
 * another 401 by what qBittorrent 4.6 to 5.3 put on it: the text `Unauthorized`, and the
 * `X-XSS-Protection` it sends on every answer, with no `WWW-Authenticate`, which a proxy's basic
 * auth asks with; an *arr app's API answers 401 with neither.
 */
function isHostRefusal(response: Response, text: string): boolean {
  return hasRefusalHead(response) && text === 'Unauthorized'
}

/**
 * `isHostRefusal` but the text, so a body is read only when the status and headers match. The
 * header's value may come twice, comma-joined, when a proxy in front adds it too.
 */
function hasRefusalHead(response: Response): boolean {
  // `Headers.get` joins values with ", ", as the Fetch standard says.
  const xss = response.headers.get('x-xss-protection')?.split(', ') ?? []
  return response.status === 401 && xss.includes('1; mode=block') && !response.headers.has('www-authenticate')
}

/**
 * Whether qBittorrent refuses requests at `base` before any login (`isHostRefusal`), while one it
 * only wants a login for gets 403. Asked after a login's 401, which qBittorrent 5.3 also gives a
 * wrong password.
 */
async function refusesHost(base: string, signal?: AbortSignal): Promise<boolean> {
  const response = await fetch(`${base}/api/v2/app/version`, { headers: { Origin: base, Referer: `${base}/` }, redirect: 'manual', signal })
  if (hasRefusalHead(response)) return isHostRefusal(response, await response.text())
  await response.body?.cancel()
  return false
}

/** What qBittorrent's version looks like (`v5.2.4`, `v4.6.7`), told from a page that answers every path. */
const VERSION = /^v?\d+\.\d+/

/**
 * Whether qBittorrent at `base` lets the server in: with `credentials`, by logging in, and without,
 * through its auth bypass. Either way it then asks for qBittorrent's version, so an address that
 * answers but isn't qBittorrent (a proxy's sign-in page, another app) says so rather than passing.
 * Rejects when nothing answers, or `signal` aborts first.
 */
export async function checkQbittorrent(
  base: string,
  credentials: QbittorrentCredentials | undefined,
  signal?: AbortSignal,
): Promise<'ok' | 'invalid' | 'banned' | 'not-qbittorrent' | 'host-refused'> {
  let cookie: string | undefined
  if (credentials) {
    const login = await qbittorrentLogin(base, credentials.username, credentials.password, signal)
    if (login.status === 'invalid' && (await refusesHost(base, signal))) return 'host-refused'
    if (login.status !== 'ok') return login.status
    cookie = login.cookie
  }
  const response = await fetch(`${base}/api/v2/app/version`, {
    headers: { Origin: base, Referer: `${base}/`, ...(cookie && { Cookie: cookie }) },
    redirect: 'manual',
    signal,
  })
  const text = await response.text()
  // Without a login, a 403 is qBittorrent asking for one.
  if (!credentials && response.status === 403) return 'invalid'
  if (isHostRefusal(response, text)) return 'host-refused'
  return response.ok && VERSION.test(text) ? 'ok' : 'not-qbittorrent'
}

/**
 * Whether `base` answers as qBittorrent without a login, for Find (#511): its version, through the
 * auth bypass; its 403 asking for a login (the text `Forbidden`), or its Host header validation's
 * 401 (`isHostRefusal`), each with the `X-XSS-Protection` qBittorrent puts on every answer, so
 * another app's 403 isn't taken for it. Rejects when nothing answers, or `signal` aborts first.
 */
export async function answersAsQbittorrent(base: string, signal?: AbortSignal): Promise<boolean> {
  const response = await fetch(`${base}/api/v2/app/version`, { headers: { Origin: base, Referer: `${base}/` }, redirect: 'manual', signal })
  const text = await textPrefix(response)
  if (response.ok) return VERSION.test(text)
  const xss = response.headers.get('x-xss-protection')?.split(', ') ?? []
  return (response.status === 403 && xss.includes('1; mode=block') && text === 'Forbidden') || isHostRefusal(response, text)
}

const PREFIX = '/qbt/'
/** Sent by src/api/qbittorrent/client.ts on every request. */
const CLIENT_HEADER = 'x-kinopeer'
/**
 * On every answer of the bridge, and of the TMDB bridge (server/tmdb.ts), so the client tells a
 * failure of qBittorrent's or TMDB's from one that never reached Kinopeer's server (a proxy in front
 * answering for it): `BRIDGE_HEADER` in src/api/qbittorrent/client.ts, which server code can't
 * import (the image carries none of src/ but src/logic/titleMatches.ts).
 */
export const BRIDGE_HEADER = 'x-kinopeer-bridge'
/**
 * The bridge's mark when it has no address for qBittorrent, from the environment or the app, so the
 * app asks for one: `NO_ADDRESS` in src/api/qbittorrent/client.ts.
 */
export const NO_ADDRESS = 'no-address'
/**
 * Beside a 502 for qBittorrent not answering, why, where the server could tell (`connectionFailure`,
 * #508): `FAILURE_HEADER` in src/api/qbittorrent/client.ts. A header, since the answer is text.
 */
export const FAILURE_HEADER = 'x-kinopeer-failure'

/**
 * Beside qBittorrent's 403 when the server has no login, in a container, qBittorrent asking for a
 * login the server has none for: where it sees Kinopeer come from, the address and its subnet with a
 * space between, for its auth bypass (#509). `SOURCE_HEADER` in src/api/qbittorrent/client.ts.
 */
export const SOURCE_HEADER = 'x-kinopeer-source'
/**
 * What src/api/qbittorrent/client.ts calls, with its method: the only requests the bridge sends on,
 * so nothing reaches qBittorrent's logins or anything else Kinopeer doesn't use, and of its
 * preferences only those it changes (BODY_FILTERS).
 * server/integration/qbittorrent.test.ts checks that every call of the client gets through.
 */
const ENDPOINTS = new Map<string, 'GET' | 'POST'>([
  ['/api/v2/app/version', 'GET'],
  ['/api/v2/app/defaultSavePath', 'GET'],
  ['/api/v2/app/preferences', 'GET'],
  // Only the preferences Kinopeer changes: BODY_FILTERS.
  ['/api/v2/app/setPreferences', 'POST'],
  ['/api/v2/sync/maindata', 'GET'],
  ['/api/v2/torrents/info', 'GET'],
  ['/api/v2/torrents/categories', 'GET'],
  ['/api/v2/torrents/files', 'GET'],
  ['/api/v2/torrents/trackers', 'GET'],
  ['/api/v2/torrents/add', 'POST'],
  ['/api/v2/torrents/delete', 'POST'],
  ['/api/v2/torrents/filePrio', 'POST'],
  // Naming a movie's files for a media server, and the original names back from the torrent's metadata.
  ['/api/v2/torrents/renameFile', 'POST'],
  ['/api/v2/torrents/export', 'GET'],
  // qBittorrent 5's names, then 4.x's.
  ['/api/v2/torrents/start', 'POST'],
  ['/api/v2/torrents/stop', 'POST'],
  ['/api/v2/torrents/resume', 'POST'],
  ['/api/v2/torrents/pause', 'POST'],
  ['/api/v2/torrents/setDownloadLimit', 'POST'],
  ['/api/v2/torrents/setUploadLimit', 'POST'],
  ['/api/v2/torrents/toggleSequentialDownload', 'POST'],
  ['/api/v2/torrents/toggleFirstLastPiecePrio', 'POST'],
  ['/api/v2/torrents/setCategory', 'POST'],
  ['/api/v2/torrents/setAutoManagement', 'POST'],
  ['/api/v2/torrents/editCategory', 'POST'],
  ['/api/v2/torrents/createCategory', 'POST'],
  ['/api/v2/torrents/removeCategories', 'POST'],
  ['/api/v2/torrents/recheck', 'POST'],
  ['/api/v2/torrents/reannounce', 'POST'],
  ['/api/v2/torrents/setForceStart', 'POST'],
  ['/api/v2/torrents/setLocation', 'POST'],
  // The notification switch on a torrent's page; the server's notifier takes the tag off too.
  ['/api/v2/torrents/addTags', 'POST'],
  ['/api/v2/torrents/removeTags', 'POST'],
  ['/api/v2/transfer/toggleSpeedLimitsMode', 'POST'],
])
const MAX_BODY_BYTES = 50 * 1024 * 1024
/** The allowed preferences, with room to spare: what `onlyAllowedPreferences` reads at most. */
const MAX_PREFERENCES_BYTES = 16 * 1024
const FORM = 'application/x-www-form-urlencoded'

/** A body the bridge doesn't send on, as it is or at all: answered 400. */
class RefusedBodyError extends Error {}

/** A speed limit in bytes/s within the int qBittorrent keeps it in, 0 for none. */
function isSpeedLimit(value: unknown): boolean {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 2_147_483_647
}

/** A number of torrents within the int qBittorrent keeps it in, -1 for no limit. */
function isCount(value: unknown): boolean {
  return Number.isInteger(value) && (value as number) >= -1 && (value as number) <= 2_147_483_647
}

/**
 * The preferences src/api/qbittorrent/client.ts changes, each with the check its value passes. A
 * new one goes here with its check: everything else qBittorrent's preferences hold (its login, its
 * web UI's settings, the programs it runs) never gets through.
 */
const PREFERENCES = new Map<string, (value: unknown) => boolean>([
  // The default save path.
  ['save_path', (value) => typeof value === 'string'],
  // New torrents under automatic management, so a category's folder takes effect (#794).
  ['auto_tmm_enabled', (value) => typeof value === 'boolean'],
  // Incomplete torrents in a folder of their own, and that folder (#808).
  ['temp_path_enabled', (value) => typeof value === 'boolean'],
  ['temp_path', (value) => typeof value === 'string'],
  // The global and alternative speed limits, in bytes/s, 0 for none (#796).
  ['dl_limit', isSpeedLimit],
  ['up_limit', isSpeedLimit],
  ['alt_dl_limit', isSpeedLimit],
  ['alt_up_limit', isSpeedLimit],
  // The queue and when seeding stops (#797). Never the action at the limit, which can remove torrents.
  ['queueing_enabled', (value) => typeof value === 'boolean'],
  ['max_active_downloads', isCount],
  ['max_active_uploads', isCount],
  ['max_active_torrents', isCount],
  ['max_ratio_enabled', (value) => typeof value === 'boolean'],
  // qBittorrent's own bounds: a ratio up to 9998, a time up to 525 600 minutes (a year); -1 for
  // none. Not 0, which 5.3 takes as stopping every finished torrent at once.
  ['max_ratio', (value) => value === -1 || (typeof value === 'number' && value > 0 && value <= 9998)],
  ['max_seeding_time_enabled', (value) => typeof value === 'boolean'],
  ['max_seeding_time', (value) => value === -1 || (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 525_600)],
])

/**
 * qBittorrent's preferences hold its own login, its web UI's settings and everything else, so of
 * `app/setPreferences` the bridge sends on only one shape: a form with a single `json`, an object
 * of at least one of `PREFERENCES`' keys and no other, each value passing its key's check. It
 * writes that form anew rather than passing the body on, so nothing it didn't read (a second
 * `json`, which qBittorrent might take instead) gets through.
 */
function onlyAllowedPreferences(body: Buffer, contentType: string | undefined): Buffer {
  if (contentType?.split(';', 1)[0].trim().toLowerCase() !== FORM) throw new RefusedBodyError()
  const fields = [...new URLSearchParams(body.toString())]
  if (fields.length !== 1 || fields[0][0] !== 'json') throw new RefusedBodyError()
  let preferences: unknown
  try {
    preferences = JSON.parse(fields[0][1])
  } catch {
    // Not JSON: refused below, as nothing with a key.
  }
  // Nothing (null, or not JSON) has no key; a number or a boolean has none, and an array's and a
  // string's are their indexes, which no preference is named.
  const entries = Object.entries((preferences ?? {}) as object)
  if (entries.length === 0) throw new RefusedBodyError()
  // A Map, so a key such as `__proto__` or `constructor` is no allowed preference.
  for (const [key, value] of entries) if (!PREFERENCES.get(key)?.(value)) throw new RefusedBodyError()
  return Buffer.from(new URLSearchParams({ json: JSON.stringify(Object.fromEntries(entries)) }).toString())
}

/** Calls whose body the bridge reads and writes anew before sending it on, with the most it reads. */
const BODY_FILTERS = new Map<string, { filter: typeof onlyAllowedPreferences; maxBytes: number }>([
  ['/api/v2/app/setPreferences', { filter: onlyAllowedPreferences, maxBytes: MAX_PREFERENCES_BYTES }],
])
/** After qBittorrent refuses a login (e.g. the IP is banned), wait before trying again. */
const LOGIN_RETRY_MS = 30_000
/** Upstream response headers passed on to the browser. */
const RESPONSE_HEADERS = ['content-type', 'last-modified', 'etag']

class BodyTooLargeError extends Error {}

/** A qBittorrent session the server holds itself, shared by every browser that uses Kinopeer. */
class ServerSession {
  /** "SID=…" for the Cookie header, '' when qBittorrent needs none (auth bypass), undefined when logged out. */
  private cookie: string | undefined
  private pending: Promise<string | undefined> | undefined
  /** qBittorrent rejected the credentials: trying them again would only get the server's IP banned. */
  private rejected = false
  private failedAt = Number.NEGATIVE_INFINITY

  private readonly base: string
  private readonly username: string
  private readonly password: string

  constructor(base: string, username: string, password: string) {
    this.base = base
    this.username = username
    this.password = password
  }

  get usable(): boolean {
    return !this.rejected
  }

  async current(): Promise<string | undefined> {
    return this.cookie ?? this.renew()
  }

  /** Logs in again, unless another request already replaced the `stale` cookie. */
  renew(stale?: string): Promise<string | undefined> {
    if (stale !== undefined && this.cookie !== undefined && this.cookie !== stale) return Promise.resolve(this.cookie)
    this.cookie = undefined
    this.pending ??= this.login().finally(() => {
      this.pending = undefined
    })
    return this.pending
  }

  private async login(): Promise<string | undefined> {
    if (this.rejected || Date.now() - this.failedAt < LOGIN_RETRY_MS) return undefined
    const result = await qbittorrentLogin(this.base, this.username, this.password)
    if (result.status === 'invalid') {
      this.rejected = true
      // Never log the credentials themselves.
      console.warn('[kinopeer] qBittorrent rejected the saved login; the app will ask for a new one')
      return undefined
    }
    if (result.status !== 'ok') {
      // qBittorrent banned this IP after failed logins, or something else answered: try again later.
      this.failedAt = Date.now()
      return undefined
    }
    this.cookie = result.cookie
    return this.cookie
  }
}

async function readBody(request: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > maxBytes) throw new BodyTooLargeError()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

interface UpstreamRequest {
  method: string
  /** From /api/v2/… on. */
  path: string
  headers?: Record<string, string>
  body?: Buffer
  /** Gives the request up, as when the browser it's made for has gone. */
  signal?: AbortSignal
}

/** Sends a request to qBittorrent with the server's session, logging in again once if it expired. */
async function send(base: string, session: ServerSession | undefined, upstream: UpstreamRequest): Promise<Response> {
  const attempt = (cookie: string | undefined) => {
    const headers: Record<string, string> = { ...upstream.headers, Origin: base, Referer: `${base}/` }
    if (cookie) headers.Cookie = cookie
    return fetch(`${base}${upstream.path}`, {
      method: upstream.method,
      headers,
      body: upstream.body,
      redirect: 'manual',
      signal: upstream.signal,
    })
  }

  let cookie = session?.usable ? await session.current() : undefined
  let response = await attempt(cookie)
  if (cookie !== undefined && response.status === 403) {
    // The session expired or qBittorrent restarted: log in again and retry once.
    cookie = await session!.renew(cookie)
    if (cookie !== undefined) response = await attempt(cookie)
  }
  return response
}

async function forward(
  base: string,
  session: ServerSession | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
  container: Container | undefined,
): Promise<void> {
  const method = request.method ?? 'GET'
  // Only the call itself: a login it waits for is the session's, shared with other requests.
  const signal = abandoned(response)
  const headers: Record<string, string> = {}
  if (request.headers['content-type']) headers['Content-Type'] = request.headers['content-type']
  if (request.headers.accept) headers.Accept = request.headers.accept
  let body: Buffer | undefined
  const filtered = BODY_FILTERS.get(path.split('?', 1)[0])
  if (filtered) {
    // Its one shape is the body: a query would go on as sent.
    if (path.includes('?')) throw new RefusedBodyError()
    // Read in full and checked before anything goes to qBittorrent; too long is not the one shape.
    const raw = await readBody(request, filtered.maxBytes).catch((error: unknown) => {
      throw error instanceof BodyTooLargeError ? new RefusedBodyError() : error
    })
    body = filtered.filter(raw, request.headers['content-type'])
    headers['Content-Type'] = FORM
  } else if (method === 'POST') {
    body = await readBody(request)
  }
  const upstream = await send(base, session, { method, path, headers, body, signal })

  response.statusCode = upstream.status
  if (upstream.status === 403 && !session && container) {
    // qBittorrent asks for a login the server has none for: where it sees Kinopeer, for its bypass.
    // A hint that can't be had leaves qBittorrent's 403 as it is.
    const source = await container.sourceFor(new URL(base).hostname).catch(() => undefined)
    if (source) response.setHeader(SOURCE_HEADER, `${source.address} ${source.subnet}`)
  }
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) response.setHeader(name, value)
  }
  response.end(Buffer.from(await upstream.arrayBuffer()))
}

/**
 * The session for the current address and credentials: a new one when either changes, so a login
 * qBittorrent rejected at one address is tried at a new one.
 */
function sessions(credentials: QbittorrentConfig['credentials']) {
  let key: string | undefined
  let session: ServerSession | undefined
  return (base: string) => {
    const current = credentials?.()
    const username = current?.username.trim()
    const next = username ? `${base}\0${username}\0${current!.password}` : undefined
    if (next !== key) {
      key = next
      session = username ? new ServerSession(base, username, current!.password) : undefined
    }
    return session
  }
}

export interface QbittorrentBridge {
  middleware: Middleware
  /**
   * A GET of qBittorrent's Web API for the server itself, e.g. `/api/v2/torrents/info`, with the
   * same session as the browsers'. Rejects when qBittorrent has no address or can't be reached,
   * or `signal` aborts first; a login it waits for is the session's, shared, and isn't given up.
   */
  get(path: string, signal?: AbortSignal): Promise<Response>
  /** A POST of a form, the same way, e.g. `/api/v2/torrents/removeTags`. */
  post(path: string, form: URLSearchParams): Promise<Response>
}

export function qbittorrentBridge(config: QbittorrentConfig): QbittorrentBridge {
  const currentSession = sessions(config.credentials)

  const middleware: Middleware = (request, response, next) => {
    const path = request.url ?? '/'
    if (!path.startsWith(PREFIX)) return next()
    // The torrents and qBittorrent's settings: no cache on the way keeps them, whatever qBittorrent says.
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader(BRIDGE_HEADER, '1')
    const fail = (status: number, message: string) => {
      response.statusCode = status
      response.setHeader('Content-Type', 'text/plain; charset=utf-8')
      response.end(message)
    }
    const base = config.url()
    if (!base) {
      response.setHeader(BRIDGE_HEADER, NO_ADDRESS)
      return fail(503, 'qBittorrent has no address')
    }
    const target = path.slice(PREFIX.length - 1)
    // Matched as written: a path with dots, encoded dots or a backslash, which fetch would resolve
    // to another one, matches none.
    const method = ENDPOINTS.get(target.split('?', 1)[0])
    if (!method) return fail(404, 'Not found')
    if (request.method !== method) {
      response.setHeader('Allow', method)
      return fail(405, 'Method not allowed')
    }
    if (!request.headers[CLIENT_HEADER]) return fail(400, 'Not a request from Kinopeer')

    forward(base, currentSession(base), request, response, target, config.container).catch((error: unknown) => {
      if (response.headersSent) return void response.end()
      if (error instanceof BodyTooLargeError) fail(413, 'Request body too large')
      else if (error instanceof RefusedBodyError) fail(400, 'Kinopeer changes no preference but the ones it uses')
      else {
        const failure = connectionFailure(error)
        if (failure) response.setHeader(FAILURE_HEADER, failure)
        fail(502, 'qBittorrent is unreachable')
      }
    })
  }

  return {
    middleware,
    get: async (path, signal) => {
      const base = config.url()
      if (!base) throw new Error('qBittorrent has no address')
      return send(base, currentSession(base), { method: 'GET', path, signal })
    },
    post: async (path, form) => {
      const base = config.url()
      if (!base) throw new Error('qBittorrent has no address')
      return send(base, currentSession(base), {
        method: 'POST',
        path,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: Buffer.from(form.toString()),
      })
    },
  }
}

export function qbittorrentMiddleware(config: QbittorrentConfig): Middleware {
  return qbittorrentBridge(config).middleware
}
