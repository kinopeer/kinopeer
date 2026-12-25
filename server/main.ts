import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { baseOf } from './address.ts'
import { AuthStore, authMode, envPassword, kinopeerAuth } from './auth.ts'
import { container, hidesPeers, type ContainerSystem } from './container.ts'
import { isOfficialBuild } from './officialBuild.ts'
import { serverVersion, startErrorReports, type ErrorReporter } from './errorReports.ts'
import { RefusedHosts, allowedHosts, allowedHostsWarning, hostCheck, mergeAllowed, savedAllowed } from './hostCheck.ts'
import { PACKAGE_INSTALL_METHODS, installMethod, type InstallMethod } from '../src/logic/installMethod.ts'
import { finishedTitle } from './finishedTitle.ts'
import { liveActivityChannel } from './liveActivityChannel.ts'
import { MatchesStore, matchesMiddleware, qbittorrentHashes, startMatchesCleanup } from './matches.ts'
import type { NotifyLanguage, TelemetryConsent } from '../src/api/settings/types.ts'
import { removeNotifyTag, startNotifier, taggedTorrents, type NotifyTorrent } from './notifier.ts'
import { prowlarrMiddleware, type Middleware } from './prowlarr.ts'
import { PushStore, pushMiddleware } from './push.ts'
import { pushChannel } from './pushChannel.ts'
import { LoginThrottle } from './loginThrottle.ts'
import { qbittorrentBridge } from './qbittorrent.ts'
import { contentSecurityPolicy, securityHeaders } from './securityHeaders.ts'
import {
  SettingsStore,
  prowlarrAddress,
  prowlarrKey,
  qbittorrentAddress,
  qbittorrentCredentials,
  serverSettings,
  settingsMiddleware,
  tmdbKey,
  type SettingsConfig,
} from './settings.ts'
import { staticMiddleware } from './static.ts'
import { telegramChannel } from './telegramChannel.ts'
import { telemetryConsent, telemetryEnv, telemetryStatus } from './telemetry.ts'
import { telemetryRelayMiddleware } from './telemetryRelay.ts'
import { API_BASE as TMDB_API_BASE, IMAGE_BASE as TMDB_IMAGE_BASE, tmdbJson, tmdbMiddleware, type TmdbConfig } from './tmdb.ts'
import { requestTracing, type ServerLinks } from './tracing.ts'
import { updateCheck, updateCheckEnv, updateCheckSwitch, updateInstall } from './updateCheck.ts'
import { heartbeatMiddleware, readHeartbeatFacts, serverHeartbeat } from './usage.ts'
import { VERSION } from './version.ts'

/**
 * The production server: the built app plus the same /api/settings, /api/matches, /qbt, /prowlarr,
 * /tmdb, /tmdb-img and /relay routes the dev server has. Configured through environment variables (see .env.example)
 * and the settings saved from the app:
 *
 *   node server/main.ts
 *
 * PORT (default 8080), HOST (default 0.0.0.0) and KINOPEER_DIST (default ../dist) set where it
 * listens and what it serves; KINOPEER_DATA_DIR (default ./data) is where settings saved from the
 * app, torrent-to-title matches and the devices' push subscriptions are kept.
 */
export function createApp(root: string, kinopeer: KinopeerServer, errors?: ErrorReporter, clock = () => performance.now()) {
  // How long the process took to listen (#646): Node's clock starts with the process.
  let listened: number | undefined
  // Request tracing goes with the error reports (#645): only `main()` makes a reporter.
  const tracing = errors ? [requestTracing({ reporter: errors, links: kinopeer.telemetry.links, started: () => listened })] : []
  const server = createServer(chain([...tracing, contentSecurityPolicy, ...kinopeer.routes, staticMiddleware({ root })], errors))
  server.once('listening', () => (listened = clock()))
  return server
}

/** What the server keeps in its data directory. */
export interface DataStores {
  settings: SettingsStore
  matches: MatchesStore
  auth: AuthStore
  push: PushStore
}

export function dataStores(dir: string): DataStores {
  return { settings: new SettingsStore(dir), matches: new MatchesStore(dir), auth: new AuthStore(dir), push: new PushStore(dir) }
}

/**
 * Reads the stores the server reads without waiting: the settings, the matches, and the push
 * devices, which the notifier asks for on every pass. auth.json is read with the first request the
 * login holds back: one it can't read answers 500 then, rather than keeping the server from starting
 * with the login off.
 */
export async function loadStores(stores: DataStores): Promise<void> {
  await Promise.all([stores.settings.load(), stores.matches.load(), stores.push.load()])
}

export interface KinopeerServer {
  /**
   * The server's own routes, shared with the Vite dev and preview servers; the security headers and
   * the host check first, then /healthz and Kinopeer's own login, which holds back every route after it.
   */
  routes: Middleware[]
  /**
   * Starts the background jobs (the hourly matches cleanup, the watcher of finished downloads, the
   * usage heartbeat, the daily update check);
   * returns a function that stops them and ends the Live Activities, resolving once they're ended or
   * STOP_WITHIN_MS has passed, never rejecting.
   */
  startJobs: () => () => Promise<void>
  /**
   * Makes what the server keeps from its first start with a data directory: the install ID (#642).
   * Run where a server serves (the production server, Vite's dev and preview servers), never where only
   * the config is read (a build, Vitest), which would write into a clone's ./data.
   */
  prepare: () => Promise<void>
  /** What the server's own senders of telemetry read (#641). */
  telemetry: ServerTelemetry
}

/**
 * The telemetry switches for senders on the server. `consent` is undefined until settings.json has
 * been read, and while it can't be (a switch saved off would read as on), so nothing is sent before
 * the setting is known; then the switches as they are now, each off until the install was told about
 * telemetry (`telemetryConsent`), in memory, so a sender reads it for every event and stops with the next one once a switch goes off.
 */
export interface ServerTelemetry {
  consent: () => TelemetryConsent | undefined
  /** The addresses of each link a request's calls go to, which request tracing names its spans by (#645). */
  links: () => ServerLinks
}

/**
 * How long a stop waits for Notify! to end the Live Activities: under main's own 5 s and Docker's 10 s
 * before it kills the server. One not ended stays on the Lock Screen until Apple ends it, within 8 hours.
 */
export const STOP_WITHIN_MS = 4000

/** Kinopeer's TMDB proxy for released versions (tmdb-proxy/, docs/DEVELOPMENT.md → The TMDB proxy). */
export const TMDB_PROXY = 'https://tmdb.kinopeer.com/3'

/** Its edge worker, which follows main: edge images bake it in (edge.yml), and the dev server defaults to it. */
export const TMDB_PROXY_EDGE = 'https://tmdb-edge.kinopeer.com/3'

/**
 * Where TMDB calls without a key go: TMDB_PROXY_URL, which an empty value turns off, else the
 * proxy the image was built for (KINOPEER_TMDB_PROXY, the edge worker in edge builds), else the
 * released versions'.
 */
export function tmdbProxy(env: Record<string, string | undefined>): string | undefined {
  const url = env.TMDB_PROXY_URL ?? (env.KINOPEER_TMDB_PROXY?.trim() || TMDB_PROXY)
  return url.trim().replace(/\/+$/, '') || undefined
}

/**
 * What the server warns about at startup: the services it has no address for, from the environment
 * or the app, and the keys it lacks.
 */
export function missingSettings(env: Record<string, string | undefined>, settings: SettingsStore): string[] {
  const missing: string[] = []
  if (!qbittorrentAddress(settings, env.QBITTORRENT_URL)) missing.push('QBITTORRENT_URL')
  if (!prowlarrAddress(settings, env.PROWLARR_URL)) missing.push('PROWLARR_URL')
  // The environment's key counts only with the environment's address (`kinopeerServer`); with an
  // address saved from the app, only a key saved there does.
  const envKey = baseOf(env.PROWLARR_URL) && (env.PROWLARR_API_KEY || env.PROWLARR_CONFIG_XML)
  if (!settings.current.prowlarrApiKey?.trim() && !envKey) {
    missing.push(baseOf(env.PROWLARR_URL) || !baseOf(settings.current.prowlarrUrl) ? 'PROWLARR_API_KEY' : 'Prowlarr key (enter it in the app)')
  }
  // Without a key, Kinopeer's proxy serves TMDB; only with it off is a key missing.
  if (!tmdbKey(settings, env.TMDB_API_KEY) && !tmdbProxy(env)) missing.push('TMDB key (enter it in the app)')
  return missing
}

/**
 * The environment's logins and keys the server ignores at startup, each set without its service's
 * address in the environment (`kinopeerServer`), so an operator who set one learns it isn't used.
 */
export function ignoredSettings(env: Record<string, string | undefined>): string[] {
  const ignored = (url: string, names: string[]) => (baseOf(env[url]) ? [] : names.filter((name) => env[name]).map((name) => `${name} (only with ${url})`))
  return [
    ...ignored('QBITTORRENT_URL', ['QBITTORRENT_USERNAME', 'QBITTORRENT_PASSWORD']),
    ...ignored('PROWLARR_URL', ['PROWLARR_API_KEY', 'PROWLARR_CONFIG_XML']),
  ]
}

/**
 * What the server warns about at startup when Kinopeer's own login is off, the operator's one sign
 * that nothing of Kinopeer's asks for a password; undefined with it on.
 */
export function loginWarning(env: Record<string, string | undefined>): string | undefined {
  return authMode(env.KINOPEER_AUTH) === 'off' ? 'own login off (KINOPEER_AUTH=off): keep a login in front of Kinopeer' : undefined
}

/**
 * What the server warns about at startup when `KINOPEER_INSTALL`, the install method a package sets
 * for the usage heartbeat (`src/logic/installMethod.ts`), is none it knows, which the heartbeat
 * reports as `other`; undefined when it's unset or known.
 */
export function installWarning(env: Record<string, string | undefined>): string | undefined {
  if (installMethod(env.KINOPEER_INSTALL) !== 'other') return undefined
  return `KINOPEER_INSTALL is none of ${PACKAGE_INSTALL_METHODS.join(', ')}; leave it unset for the image on its own`
}

/**
 * The port for peers each package publishes from qBittorrent's container (#799), so the steps for a
 * closed one leave the container out while qBittorrent listens at it: docker-compose.yml's, and what
 * Umbrel's qBittorrent app sets as its `QBT_TORRENTING_PORT`.
 */
const PUBLISHED_PORTS: Partial<Record<InstallMethod, number>> = { compose: 6881, umbrel: 53187 }

/**
 * The server's routes and jobs. Besides the variables in .env.example, PROWLARR_CONFIG_XML points
 * at Prowlarr's config.xml to read its API key from (the Umbrel package mounts it), used when
 * neither a key saved from the app nor PROWLARR_API_KEY is set. Both, like QBITTORRENT_USERNAME and
 * QBITTORRENT_PASSWORD, apply only while the environment sets that service's address
 * (PROWLARR_URL, QBITTORRENT_URL): a browser chose an address saved from the app. TMDB_API_URL and
 * TMDB_IMAGE_URL replace TMDB's API and image addresses (the integration and smoke tests point them
 * at a fake), TMDB_PROXY_URL replaces Kinopeer's TMDB proxy (`tmdbProxy`), and TELEGRAM_API_URL
 * Telegram's Bot API and NOTIFY_APP_URL Notify!'s (the integration tests point them at fakes), and PUSH_TEST_ORIGIN adds a push service
 * besides the known ones (the integration tests' fake). KINOPEER_ALLOWED_HOSTS adds the host names it answers at
 * (`allowedHosts`). KINOPEER_AUTH=off turns Kinopeer's own login off (server/auth.ts), and throws
 * for a value it doesn't know, so the server doesn't start, as it does for KINOPEER_ERROR_REPORTS and
 * KINOPEER_USAGE_STATISTICS other than on or off (server/telemetry.ts), for KINOPEER_UPDATE_CHECK
 * other than on or off (server/updateCheck.ts) and for a KINOPEER_PASSWORD
 * shorter than 8 characters or longer than 256 (`envPassword`). `options` are what the container's
 * hints read (`container`, a `ContainerSystem`) and what Find reads and the ports it tries (`find`),
 * the real ones unless a test fakes them, how often the notifier's pass runs (`notifyIntervalMs`,
 * NOTIFY_INTERVAL_MS unless a test shortens it), how long the jobs' stop waits (`stopWithinMs`,
 * STOP_WITHIN_MS) and what counts the sign-in's wrong passwords (`signInThrottle`, one on the real
 * clock unless a test stills it).
 */
export function kinopeerServer(
  env: Record<string, string | undefined>,
  stores: DataStores,
  options: {
    container?: ContainerSystem
    find?: SettingsConfig['find']
    notifyIntervalMs?: number
    stopWithinMs?: number
    signInThrottle?: LoginThrottle
    /**
     * The build served is an official one (`isOfficialBuild`), a release's or an edge build's: only then
     * a usage heartbeat and the telemetry relay, so nothing else sends to Kinopeer's Sentry and PostHog
     * projects (#838).
     */
    official?: boolean
    /** A checkout's servers (Vite's dev and preview servers, the tests'), which are no install: no update check (Settings still shows its switch). */
    checkout?: boolean
  } = {},
): KinopeerServer {
  const store = stores.settings
  const auth = kinopeerAuth({ store: stores.auth, mode: authMode(env.KINOPEER_AUTH), envPassword: envPassword(env.KINOPEER_PASSWORD), throttle: options.signInThrottle })
  const envTelemetry = telemetryEnv(env)
  const envUpdateCheck = updateCheckEnv(env)
  // The environment's login and key go only to the environment's address: where an address comes
  // from the app, a browser chose where they'd be sent, so only a login or key saved from the app is.
  const envQbittorrent = baseOf(env.QBITTORRENT_URL) ? { username: env.QBITTORRENT_USERNAME, password: env.QBITTORRENT_PASSWORD } : {}
  const envProwlarrKey = baseOf(env.PROWLARR_URL) ? env.PROWLARR_API_KEY : undefined
  const prowlarrConfig = baseOf(env.PROWLARR_URL) ? env.PROWLARR_CONFIG_XML : undefined
  const proxy = tmdbProxy(env)
  // The setup hints of a container (#509), read once: whether there is one doesn't change.
  const inside = container(env, options.container)
  const qbittorrent = qbittorrentBridge({
    url: () => qbittorrentAddress(store, env.QBITTORRENT_URL),
    credentials: () => qbittorrentCredentials(store, envQbittorrent),
    container: inside,
  })
  const tmdb: TmdbConfig = {
    apiKey: () => tmdbKey(store, env.TMDB_API_KEY),
    proxyBase: proxy,
    apiBase: env.TMDB_API_URL,
    imageBase: env.TMDB_IMAGE_URL,
  }
  // TELEGRAM_API_URL replaces Telegram's Bot API address: the integration tests point it at a fake.
  const telegram = env.TELEGRAM_API_URL ? { base: env.TELEGRAM_API_URL } : undefined
  const title = (torrent: NotifyTorrent, language: NotifyLanguage) =>
    finishedTitle(torrent, language, { matches: () => stores.matches.current, tmdb: (rest) => tmdbJson(tmdb, rest) })
  // NOTIFY_APP_URL replaces Notify!'s API address: the integration tests point it at a fake.
  const notifyApp = env.NOTIFY_APP_URL ? { base: env.NOTIFY_APP_URL } : undefined
  const liveActivities = liveActivityChannel({ store, title, notifyApp })
  const channels = [telegramChannel({ store, telegram, title }), pushChannel({ store: stores.push, title }), liveActivities]
  // The update check (#715), only where nothing else offers the update: the image on its own and Compose.
  const install = updateInstall(env, VERSION)
  const updates = install && {
    install,
    check: updateCheck({
      current: VERSION,
      // Not before settings.json is read, nor while it can't be: a switch saved off would read as on.
      allowed: () => store.loaded && !store.unreadable && updateCheckSwitch(store.current.updateCheck, envUpdateCheck).on,
    }),
  }
  // KINOPEER_ALLOWED_HOSTS with the addresses saved from Settings (#745), read on every request; a
  // settings.json not read yet, or one that can't be, adds none, since `current` is empty then.
  const envHosts = allowedHosts(env.KINOPEER_ALLOWED_HOSTS).allowed
  const refusedHosts = new RefusedHosts()
  const hostsAllowed = () => mergeAllowed(envHosts, savedAllowed(store.current.allowedHosts))
  const settings: SettingsConfig = {
    store,
    hosts: { env: envHosts, refused: refusedHosts },
    auth: auth.status,
    envTmdbApiKey: env.TMDB_API_KEY,
    tmdbProxy: proxy,
    tmdbApiBase: env.TMDB_API_URL,
    envQbittorrentUrl: env.QBITTORRENT_URL,
    envQbittorrent,
    // Its own throttle, apart from Kinopeer's sign-in: a wrong qBittorrent password locks no one out of Kinopeer.
    qbittorrentPassword: { post: qbittorrent.post, throttle: new LoginThrottle() },
    envProwlarrUrl: env.PROWLARR_URL,
    envProwlarrApiKey: envProwlarrKey,
    prowlarrConfigXml: prowlarrConfig,
    notifications: () => channels.some((channel) => channel.ready()),
    pushDevices: () => stores.push.subscriptions.length,
    telegram,
    liveActivities,
    notifyApp,
    container: inside,
    incoming: {
      hidden: hidesPeers(env, options.container),
      publishedPort: PUBLISHED_PORTS[installMethod(env.KINOPEER_INSTALL)] ?? null,
    },
    find: options.find,
    envTelemetry,
    updates: updates && { install: updates.install, env: envUpdateCheck, available: updates.check.available },
  }
  const consent = () => (store.loaded && !store.unreadable ? telemetryConsent(telemetryStatus(store.current.telemetry, envTelemetry, store.current.installId, store.current.telemetryNoticed)) : undefined)
  // What the usage heartbeat says (server/usage.ts).
  const heartbeatFacts = () =>
    readHeartbeatFacts({
      installMethod: installMethod(env.KINOPEER_INSTALL),
      settings: () => serverSettings(settings),
      qbittorrent: qbittorrent.get,
      prowlarr: async () => {
        const base = prowlarrAddress(store, env.PROWLARR_URL)
        const apiKey = await prowlarrKey(store, envProwlarrKey, prowlarrConfig)
        return base && apiKey ? { base, apiKey } : undefined
      },
    })
  // Its checks run with the jobs; what it sent, Settings reads (#652).
  const heartbeat = serverHeartbeat({ consent, facts: heartbeatFacts, silent: !options.official })
  return {
    routes: [
      // First, so every answer has them, a 404 included.
      securityHeaders,
      // Before every route, the health check included: a page rebound to Kinopeer's address gets nothing.
      hostCheck(hostsAllowed, refusedHosts),
      health,
      // Not behind the login, so the sign-in screen's errors are reported too: it passes only to
      // Kinopeer's own Sentry and PostHog projects, which anyone can send to directly.
      ...(options.official ? [telemetryRelayMiddleware()] : []),
      auth.middleware,
      settingsMiddleware(settings),
      heartbeatMiddleware(heartbeat),
      // PUSH_TEST_ORIGIN adds a push service besides the known ones: the integration tests' fake.
      pushMiddleware({ store: stores.push, settings: () => serverSettings(settings), testOrigin: env.PUSH_TEST_ORIGIN }),
      matchesMiddleware(stores.matches),
      qbittorrent.middleware,
      prowlarrMiddleware({
        url: () => prowlarrAddress(store, env.PROWLARR_URL),
        apiKey: () => prowlarrKey(store, envProwlarrKey, prowlarrConfig),
      }),
      tmdbMiddleware(tmdb),
    ],
    telemetry: {
      consent,
      links: () => ({
        qbittorrent: [qbittorrentAddress(store, env.QBITTORRENT_URL)],
        prowlarr: [prowlarrAddress(store, env.PROWLARR_URL)],
        tmdb: [tmdb.apiBase ?? TMDB_API_BASE, tmdb.imageBase ?? TMDB_IMAGE_BASE],
        'tmdb-proxy': [proxy],
      }),
    },
    prepare: () => stores.settings.ensureInstallId(),
    // Run whether or not qBittorrent has an address yet: one saved from the app later applies, and a
    // check without one finds nothing to forget or to notify about.
    startJobs: () => {
      const stopCleanup = startMatchesCleanup(stores.matches, () => qbittorrentHashes(qbittorrent.get))
      const stopNotifier = startNotifier(
        {
          channels,
          tagged: () => taggedTorrents(qbittorrent.get),
          untag: (hashes) => removeNotifyTag(qbittorrent.post, hashes),
        },
        options.notifyIntervalMs,
      )
      const stopHeartbeat = heartbeat.start()
      const stopUpdateCheck = updates && !options.checkout ? updates.check.start() : () => {}
      return async () => {
        stopCleanup()
        stopHeartbeat()
        stopUpdateCheck()
        // As the server stops, so its tiles don't stay up for hours showing a download that no longer
        // moves; after the pass that's running, so it starts none after them.
        // Neither rejects: a pass catches its own failures, and an end Notify! didn't answer is only logged.
        await Promise.race([
          stopNotifier().then(() => liveActivities.endAll()),
          // Unref'd, so a stop that ended sooner doesn't keep a process alive for it.
          new Promise<void>((resolve) => setTimeout(resolve, options.stopWithinMs ?? STOP_WITHIN_MS).unref()),
        ])
      }
    },
  }
}

/** The routes in order, each passing to the next; one that throws answers 500, and the error is reported. */
export function chain(middlewares: Middleware[], errors?: ErrorReporter) {
  return (request: IncomingMessage, response: ServerResponse) => {
    const run = (index: number) => {
      const middleware = middlewares[index]
      if (!middleware) return notFound(response)
      try {
        middleware(request, response, () => run(index + 1))
      } catch (error) {
        if (!response.headersSent) internalError(response)
        void errors?.report(error, { mechanism: 'route', handled: true, path: request.url })
      }
    }
    run(0)
  }
}

/** For Docker's HEALTHCHECK and uptime monitors: the server is up (not whether qBittorrent is). */
function health(request: IncomingMessage, response: ServerResponse, next: () => void) {
  if (request.url !== '/healthz') return next()
  response.setHeader('Content-Type', 'text/plain; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end('ok')
}

function notFound(response: ServerResponse) {
  response.statusCode = 404
  response.setHeader('Content-Type', 'text/plain; charset=utf-8')
  response.end('Not found')
}

function internalError(response: ServerResponse) {
  response.statusCode = 500
  response.setHeader('Content-Type', 'text/plain; charset=utf-8')
  response.end('Internal error')
}

async function main() {
  const env = process.env
  const port = Number(env.PORT || 8080)
  const host = env.HOST || '0.0.0.0'
  const root = resolve(env.KINOPEER_DIST || resolve(dirname(fileURLToPath(import.meta.url)), '../dist'))
  const stores = dataStores(resolve(env.KINOPEER_DATA_DIR || 'data'))
  await loadStores(stores)
  // A build from a checkout sends no telemetry, `npm start`'s included (#838).
  const official = await isOfficialBuild(root)
  const kinopeer = kinopeerServer(env, stores, { official })
  await kinopeer.prepare()
  const errors = startErrorReports(
    {
      official,
      consent: kinopeer.telemetry.consent,
      version: serverVersion(VERSION, env.KINOPEER_COMMIT),
    },
    process,
  )
  const server = createApp(root, kinopeer, errors)
  const stopJobs = kinopeer.startJobs()

  server.listen(port, host, () => {
    console.log(`[kinopeer] ${VERSION} listening on http://${host}:${port}`)
    const missing = missingSettings(env, stores.settings)
    if (missing.length) console.warn(`[kinopeer] not set: ${missing.join(', ')}`)
    const ignored = ignoredSettings(env)
    if (ignored.length) console.warn(`[kinopeer] ignored: ${ignored.join(', ')}`)
    const login = loginWarning(env)
    if (login) console.warn(`[kinopeer] ${login}`)
    const install = installWarning(env)
    if (install) console.warn(`[kinopeer] ${install}`)
    const hostsWarning = allowedHostsWarning(env.KINOPEER_ALLOWED_HOSTS)
    if (hostsWarning) console.warn(`[kinopeer] ${hostsWarning}`)
  })

  // Docker sends SIGTERM on stop: finish open requests instead of waiting to be killed.
  const stop = () => {
    const ending = stopJobs()
    server.close(() => void ending.then(() => process.exit(0)))
    server.closeIdleConnections()
    setTimeout(() => process.exit(0), 5000).unref()
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main()
