/**
 * The stand for the integration tests (server/integration/, docs/TESTING.md → Integration tests):
 * the real `kinopeerServer()` in front of the fakes of ./fakes.ts, with a data directory of its own, and the browser's `fetch` stood in for, so the real clients in
 * src/api reach it the way they reach the dev server.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import { systemOnDisk, type ContainerSystem } from '../container.ts'
import { systemOnDisk as findOnDisk, type FindSystem } from '../find.ts'
import { dataStores, kinopeerServer, type DataStores } from '../main.ts'
import { LoginThrottle } from '../loginThrottle.ts'
import type { SettingsConfig } from '../settings.ts'
import { closeServers, fakeNotifyApp, fakeProwlarr, fakePushService, fakeQbittorrent, fakeTelegram, fakeTmdb, listen, serveTmdbProxy } from './fakes.ts'

/** What the Kinopeer server saw of a request from the browser. */
export interface ReceivedRequest {
  method?: string
  url?: string
  cookie?: string
}

/**
 * The browser's cookies for Kinopeer's origin: what the server (or a proxy in front of it, like
 * Umbrel's) set, sent back with every request, the way `credentials: 'same-origin'` does.
 */
export class CookieJar {
  private readonly cookies = new Map<string, string>()

  set(name: string, value: string): void {
    this.cookies.set(name, value)
  }

  all(): Record<string, string> {
    return Object.fromEntries(this.cookies)
  }

  /** The Cookie header for the next request, or undefined without any. */
  header(): string | undefined {
    return this.cookies.size ? [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ') : undefined
  }

  absorb(setCookies: string[]): void {
    for (const header of setCookies) {
      const [pair] = header.split(';')
      const index = pair.indexOf('=')
      if (index > 0) this.cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim())
    }
  }
}

export interface StandOptions {
  /**
   * The server's environment on top of the defaults, which point every service at its fake and
   * log in to qBittorrent as admin: a variable set to undefined is unset.
   */
  env?: Record<string, string | undefined>
  /** The fakes' options. */
  qbittorrent?: Parameters<typeof fakeQbittorrent>[0]
  prowlarr?: Parameters<typeof fakeProwlarr>[0]
  /** false puts the data directory where it can't be created, so every write fails. */
  writableData?: boolean
  /** settings.json as the server finds it as it starts, written as is: one it can't parse, say. */
  settingsFile?: string
  /**
   * Kinopeer's TMDB proxy, the real worker in front of the fake TMDB with `good-key` (or the key
   * given), at TMDB_PROXY_URL; without it the proxy is off, so no test reaches the real one.
   * `overLimit` has its rate limiter refuse every call.
   */
  tmdbProxy?: true | { key?: string; overLimit?: boolean }
  /**
   * What the container's hints read (#509), faked; without it, a system outside a container, so
   * the stand run in one (a devcontainer) gives no hints and looks nothing up.
   */
  container?: ContainerSystem
  /**
   * What Find reads and the ports it tries (#511); without it, the real system with no networks to
   * scan and no names to look up, so no test sweeps the network it runs on or waits for its resolver.
   */
  find?: SettingsConfig['find']
  /** How often the notifier's pass runs once a test starts the jobs; NOTIFY_INTERVAL_MS without it. */
  notifyIntervalMs?: number
  /** How long the jobs' stop waits for the Live Activities to end; STOP_WITHIN_MS without it. */
  stopWithinMs?: number
}

/** The real system, but no container's marks. */
const OUTSIDE_A_CONTAINER: ContainerSystem = { ...systemOnDisk, exists: () => false }

/**
 * Find's real system, but no networks of its own to scan and no name to look up: how long the
 * machine's resolver takes to say a usual name doesn't exist, up to 2 s for each service, isn't
 * the tests' (#820). This machine is tried by its address, so it's found through the real system.
 */
export const NO_NETWORKS: FindSystem = {
  ...findOnDisk,
  interfaces: () => ({}),
  opens: (host, port, ms, signal) => (isIP(host) ? findOnDisk.opens(host, port, ms, signal) : Promise.resolve(false)),
}
const NOWHERE_TO_FIND: SettingsConfig['find'] = { system: NO_NETWORKS }

export interface Stand {
  /** The Kinopeer server's origin; the clients reach it through the stubbed `fetch`. */
  origin: string
  qbittorrent: Awaited<ReturnType<typeof fakeQbittorrent>>
  tmdb: Awaited<ReturnType<typeof fakeTmdb>>
  prowlarr: Awaited<ReturnType<typeof fakeProwlarr>>
  telegram: Awaited<ReturnType<typeof fakeTelegram>>
  push: Awaited<ReturnType<typeof fakePushService>>
  notifyApp: Awaited<ReturnType<typeof fakeNotifyApp>>
  /** The server's jobs (the matches cleanup, the notifier), which a test starts itself; answers their stop. */
  startJobs: () => () => Promise<void>
  /** With `tmdbProxy`. */
  proxy?: Awaited<ReturnType<typeof serveTmdbProxy>>
  stores: DataStores
  dataDir: string
  cookies: CookieJar
  /** Every request the server got from the browser, in order. */
  received: ReceivedRequest[]
  /** A copy of every answer the browser got, to check what must never be in one. */
  responses: Response[]
}

const realFetch = globalThis.fetch
const dirs: string[] = []
let current: Stand | undefined

/**
 * Stands in for the browser's `fetch`: a request for a path (`/qbt/api/…`, as the clients send
 * them) goes to the stand's origin with the jar's cookies, and what it sets is kept; a request for
 * a full URL (the server's own, to the fakes) goes out as is. An adapter for Node, not a mock: it
 * answers nothing itself.
 */
const browserFetch: typeof fetch = async (input, init) => {
  if (typeof input !== 'string' || !input.startsWith('/')) return realFetch(input, init)
  const stand = current
  if (!stand) throw new Error('No Kinopeer stand is running')
  const headers = new Headers(init?.headers)
  const cookie = stand.cookies.header()
  if (cookie) headers.set('Cookie', cookie)
  const response = await realFetch(`${stand.origin}${input}`, { ...init, headers })
  stand.cookies.absorb(response.headers.getSetCookie())
  stand.responses.push(response.clone())
  return response
}

/**
 * Starts the fakes and the real server in front of them, and points the clients at it. A test may
 * start several stands (with different environments); the clients reach the last one. Every
 * stand is torn down by `stopKinopeer()`, which the tests call in afterEach.
 */
export async function startKinopeer(options: StandOptions = {}): Promise<Stand> {
  const [qbittorrent, tmdb, prowlarr, telegram, push, notifyApp] = await Promise.all([
    fakeQbittorrent(options.qbittorrent),
    fakeTmdb(),
    fakeProwlarr(options.prowlarr),
    fakeTelegram(),
    fakePushService(),
    fakeNotifyApp(),
  ])
  const proxyOptions = options.tmdbProxy === true ? {} : options.tmdbProxy
  const proxy = proxyOptions && (await serveTmdbProxy(tmdb.apiBase, proxyOptions.key ?? 'good-key', proxyOptions))
  let dataDir = await mkdtemp(join(tmpdir(), 'kinopeer-integration-'))
  dirs.push(dataDir)
  if (options.writableData === false) {
    await writeFile(join(dataDir, 'file'), '')
    dataDir = join(dataDir, 'file', 'data')
  }
  if (options.settingsFile !== undefined) await writeFile(join(dataDir, 'settings.json'), options.settingsFile)
  const env: Record<string, string | undefined> = {
    QBITTORRENT_URL: qbittorrent.base,
    QBITTORRENT_USERNAME: 'admin',
    QBITTORRENT_PASSWORD: 'pass word',
    PROWLARR_URL: prowlarr.base,
    PROWLARR_API_KEY: prowlarr.apiKey,
    TMDB_API_KEY: 'good-key',
    TMDB_API_URL: tmdb.apiBase,
    TMDB_PROXY_URL: proxy?.apiBase ?? '',
    TELEGRAM_API_URL: telegram.base,
    PUSH_TEST_ORIGIN: push.origin,
    NOTIFY_APP_URL: notifyApp.base,
    KINOPEER_DATA_DIR: dataDir,
    // As on Umbrel, where a login in front is the only one; the login's own tests turn it on.
    KINOPEER_AUTH: 'off',
    ...options.env,
  }
  const stores = dataStores(env.KINOPEER_DATA_DIR!)
  // The sign-in lock's clock stands still, so the wait it answers with is the whole lock, however
  // long the machine takes to answer (#816).
  const signInThrottle = new LoginThrottle(() => 0)
  // As server/main.ts does: auth.json is read by the login itself.
  await Promise.all([stores.settings.load(), stores.matches.load(), stores.push.load()])
  const { routes, startJobs } = kinopeerServer(env, stores, { container: options.container ?? OUTSIDE_A_CONTAINER, find: options.find ?? NOWHERE_TO_FIND, notifyIntervalMs: options.notifyIntervalMs, stopWithinMs: options.stopWithinMs, signInThrottle, checkout: true })
  const received: ReceivedRequest[] = []
  // The production server's chain (server/main.ts) without the static files: the routes in order,
  // then 404, as the dev server's own fallback would answer an unknown API path.
  const origin = await listen((request, response) => {
    received.push({ method: request.method, url: request.url, cookie: request.headers.cookie })
    const run = (index: number) => {
      const route = routes[index]
      if (!route) {
        response.statusCode = 404
        response.setHeader('Content-Type', 'text/plain; charset=utf-8')
        return response.end('Not found')
      }
      route(request, response, () => run(index + 1))
    }
    run(0)
  })
  current = { origin, qbittorrent, tmdb, prowlarr, telegram, push, notifyApp, startJobs, proxy, stores, dataDir, cookies: new CookieJar(), received, responses: [] }
  vi.stubGlobal('fetch', browserFetch)
  return current
}

/** Closes every stand's servers and removes the data directories; for afterEach. Vitest puts `fetch` back before the next test. */
export async function stopKinopeer(): Promise<void> {
  current = undefined
  await closeServers()
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
}
