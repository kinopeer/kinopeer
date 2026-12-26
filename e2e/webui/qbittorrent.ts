/**
 * The test side of the WebUI stand (scripts/test-smoke-webui.sh, docs/TESTING.md → The WebUI's
 * smoke journeys): a real qBittorrent in Docker serving `npm run build:webui` as its Alternative
 * WebUI, with the login of qBittorrent.conf beside this file. The journeys drive the page in
 * Chromium and read and reset qBittorrent through its own Web API from Node, as another client.
 */

import { lookup } from 'node:dns/promises'

/**
 * Where the journeys reach qBittorrent: its name on the stand's Docker network, at the port it
 * listens on inside its container, since qBittorrent's Host header validation refuses another port.
 * An origin of a name with one label is private, as a LAN address is.
 */
export const QBITTORRENT_URL = 'http://qbittorrent:8080'

/** The stand's second qBittorrent, with the same login: it seeds to the first (`seedFromPeer`). */
export const PEER_URL = 'http://peer:8080'

/** The login qBittorrent.conf sets (its hash is of this password). */
export const LOGIN = { username: 'admin', password: 'pass word' }

/** The torrent the stand adds, stopped, so Downloads has something to show. */
export const SEEDED_NAME = 'Shogun.S01.2160p'
/** Its info hash, made up: qBittorrent never fetches its metadata. */
export const SEEDED_HASH = '5'.repeat(40)

/** Signs in to qBittorrent from Node and returns its session cookie. */
async function signIn(password = LOGIN.password, url = QBITTORRENT_URL): Promise<string> {
  const response = await fetch(`${url}/api/v2/auth/login`, {
    method: 'POST',
    body: new URLSearchParams({ username: LOGIN.username, password }),
  })
  const cookie = response.headers.get('set-cookie')?.split(';')[0]
  // 5.2 answers a login it takes with 204 and its cookie, one it refuses with 401.
  if (!response.ok || !cookie) throw new Error(`qBittorrent refused the stand's login: ${response.status}`)
  return cookie
}

async function call(cookie: string, path: string, init: RequestInit = {}, url = QBITTORRENT_URL): Promise<Response> {
  const response = await fetch(`${url}/api/v2${path}`, { ...init, headers: { Cookie: cookie } })
  if (!response.ok) throw new Error(`qBittorrent answered ${path} with ${response.status}: ${await response.text()}`)
  return response
}

/** Waits for qBittorrent to answer (a 403 without a session counts), up to a minute. */
export async function waitForQbittorrent(url = QBITTORRENT_URL): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      await fetch(`${url}/api/v2/app/version`)
      return
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`qBittorrent did not answer at ${url}`)
}

/**
 * Adds a magnet link named as a release, stopped, to the stand's fresh qBittorrent: qBittorrent
 * lists it by the link's name while it has no metadata, which it never fetches, stopped.
 */
export async function seedTorrent(): Promise<void> {
  const cookie = await signIn()
  const magnet = `magnet:?xt=urn:btih:${SEEDED_HASH}&dn=${SEEDED_NAME}`
  await call(cookie, '/torrents/add', { method: 'POST', body: new URLSearchParams({ urls: magnet, stopped: 'true' }) })
}

/** Everything qBittorrent keeps in `clientdata`, every interface's keys. */
export async function clientData(): Promise<Record<string, unknown>> {
  const cookie = await signIn()
  return (await (await call(cookie, '/clientdata/load')).json()) as Record<string, unknown>
}

const kinopeerKeys = (data: Record<string, unknown>) => Object.keys(data).filter((key) => key.startsWith('kinopeer.'))

/**
 * Removes Kinopeer's keys from `clientdata`, a null each, so each journey starts as a first visit,
 * and reads the store back to see them gone.
 */
export async function resetClientData(): Promise<void> {
  const cookie = await signIn()
  const load = async () => (await (await call(cookie, '/clientdata/load')).json()) as Record<string, unknown>
  const keys = kinopeerKeys(await load())
  if (keys.length === 0) return
  const removed = Object.fromEntries(keys.map((key) => [key, null]))
  await call(cookie, '/clientdata/store', { method: 'POST', body: new URLSearchParams({ data: JSON.stringify(removed) }) })
  const left = kinopeerKeys(await load())
  if (left.length > 0) throw new Error(`qBittorrent kept ${left.join(', ')} after a null`)
}

/**
 * Turns both telemetry switches off in `clientdata`, as Settings would, so no journey sends to
 * Kinopeer's projects through the relay worker (#668), whether or not the journeys' route, which
 * refuses what leaves qBittorrent and TMDB, would see a batch a page sends as it's replaced.
 */
export async function turnTelemetryOff(): Promise<void> {
  const cookie = await signIn()
  const off = { 'kinopeer.telemetry.errors': false, 'kinopeer.telemetry.usage': false }
  await call(cookie, '/clientdata/store', { method: 'POST', body: new URLSearchParams({ data: JSON.stringify(off) }) })
}

/** qBittorrent's Alternative WebUI as its preferences say: on or off, and the folder it names. */
export async function alternativeWebui(): Promise<{ enabled: unknown; path: unknown }> {
  const cookie = await signIn()
  const preferences = (await (await call(cookie, '/app/preferences')).json()) as Record<string, unknown>
  return { enabled: preferences.alternative_webui_enabled, path: preferences.alternative_webui_path }
}

/**
 * Puts qBittorrent.conf's password back after a journey changed it to `changed`, for the journeys
 * after it, which share this qBittorrent, and signs in with it to see it back: a put-back that
 * failed fails the journey that changed it, not the next one. Nothing to put back when the change
 * didn't go through.
 */
export async function putPasswordBack(changed: string): Promise<void> {
  const cookie = await signIn(changed).catch(() => undefined)
  if (cookie) await call(cookie, '/app/setPreferences', { method: 'POST', body: new URLSearchParams({ json: JSON.stringify({ web_ui_password: LOGIN.password }) }) })
  await signIn().catch((error: unknown) => {
    throw new Error(`qBittorrent.conf's password isn't back after the journey changed it: ${String(error)}`)
  })
}

/** Turns qBittorrent's Alternative WebUI back on, as qBittorrent.conf has it, for the journeys after one that turned it off. */
export async function enableAlternativeWebui(): Promise<void> {
  const cookie = await signIn()
  await call(cookie, '/app/setPreferences', { method: 'POST', body: new URLSearchParams({ json: JSON.stringify({ alternative_webui_enabled: true }) }) })
}

/** What the journeys read of a torrent. */
export interface ListedTorrent {
  hash: string
  name: string
  state: string
  tags: string
  /** Bytes downloaded from peers since it was added. */
  downloaded: number
}

/** Every torrent qBittorrent has, those Kinopeer adds for a moment included. */
export async function listTorrents(url?: string): Promise<ListedTorrent[]> {
  const cookie = await signIn(undefined, url)
  return (await (await call(cookie, '/torrents/info', {}, url)).json()) as ListedTorrent[]
}

/** How much of each of the torrent's files qBittorrent counts as downloaded, 0 to 1, by its path. */
export async function fileProgress(hash: string): Promise<Record<string, number>> {
  const cookie = await signIn()
  const files = (await (await call(cookie, `/torrents/files?hash=${hash}`)).json()) as { name: string; progress: number }[]
  return Object.fromEntries(files.map((file) => [file.name, file.progress]))
}

/** Adds a torrent whose files are in `savePath` already, stopped, and has qBittorrent read them, which it doesn't do for a stopped one by itself. */
export async function addTorrentFile(hash: string, torrent: Uint8Array<ArrayBuffer>, savePath: string, url?: string): Promise<void> {
  const cookie = await signIn(undefined, url)
  const body = new FormData()
  body.set('torrents', new Blob([torrent]), 'journey.torrent')
  body.set('savepath', savePath)
  body.set('stopped', 'true')
  await call(cookie, '/torrents/add', { method: 'POST', body }, url)
  // Listed a moment after the answer.
  while (!(await listTorrents(url)).some((item) => item.hash === hash)) await new Promise((resolve) => setTimeout(resolve, 200))
  await call(cookie, '/torrents/recheck', { method: 'POST', body: new URLSearchParams({ hashes: hash }) }, url)
}

/** Has the stand's second qBittorrent seed a torrent, whose files are in `savePath` whole. */
export async function seedFromPeer(hash: string, torrent: Uint8Array<ArrayBuffer>, savePath: string): Promise<void> {
  await addTorrentFile(hash, torrent, savePath, PEER_URL)
  // Started before it's stopped again at the check's end, it would stay stopped.
  while (!(await listTorrents(PEER_URL)).some((item) => item.hash === hash && item.state === 'stoppedUP')) await new Promise((resolve) => setTimeout(resolve, 200))
  await call(await signIn(undefined, PEER_URL), '/torrents/start', { method: 'POST', body: new URLSearchParams({ hashes: hash }) }, PEER_URL)
}

/** Starts a torrent, stopped so far, and tells it of the second qBittorrent, which it has no other way to find. */
export async function startWithPeer(hash: string): Promise<void> {
  const { listen_port } = (await (await call(await signIn(undefined, PEER_URL), '/app/preferences', {}, PEER_URL)).json()) as { listen_port: number }
  const cookie = await signIn()
  await call(cookie, '/torrents/start', { method: 'POST', body: new URLSearchParams({ hashes: hash }) })
  await call(cookie, '/torrents/addPeers', { method: 'POST', body: new URLSearchParams({ hashes: hash, peers: `${(await lookup('peer', 4)).address}:${listen_port}` }) })
}

/** Removes a torrent from both, leaving its files. */
export async function removeTorrent(hash: string): Promise<void> {
  for (const url of [QBITTORRENT_URL, PEER_URL]) {
    await call(await signIn(undefined, url), '/torrents/delete', { method: 'POST', body: new URLSearchParams({ hashes: hash, deleteFiles: 'false' }) }, url)
  }
}

/** Has qBittorrent keep files that aren't selected in a `.unwanted` folder beside the others, or not. */
export async function setUnwantedFolder(on: boolean): Promise<void> {
  const cookie = await signIn()
  await call(cookie, '/app/setPreferences', { method: 'POST', body: new URLSearchParams({ json: JSON.stringify({ use_unwanted_folder: on }) }) })
}
