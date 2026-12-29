import type { Locator, Page, Route } from '@playwright/test'
import {
  NOW,
  RELEASES,
  TITLES,
  TORRENTS,
  details,
  mainData,
  page as titlePage,
  posterSvg,
  shogunTorrent,
  DUNE,
  duneFiles,
  duneTorrent,
  torrentFiles,
} from './fixtures.ts'
import { asOfficialBuild } from './officialBuild.ts'
import { sampleTracing } from './tracing.ts'
import { expect } from './test.ts'
import { LAST_START_KEY } from '../src/session/lastStart.ts'
import type { AuthStatus } from '../src/api/auth/types.ts'
import type { Release } from '../src/api/prowlarr/types.ts'
import type { AllowedHostsStatus, LiveActivityStatus, TelegramFoundChat, TelegramStatus, UpdateStatus } from '../src/api/settings/types.ts'
import type { Torrent } from '../src/api/qbittorrent/types.ts'

/** Categories with names longer than a phone is wide: one of ordinary words, its subcategory and one that's a single word. */
export const LONG_CATEGORIES = {
  'Documentaries and concert recordings from festivals': '/downloads/Documentaries and concert recordings from festivals',
  'Documentaries and concert recordings from festivals/2024': '/downloads/Documentaries and concert recordings from festivals/2024',
  documentaries_and_concert_recordings_from_festivals: '/downloads/documentaries_and_concert_recordings_from_festivals',
}

export interface AppOptions {
  /** The browser's last visit ended connected and set up, so the app opens on its screen at once (src/session/lastStart.ts). */
  connectedBefore?: boolean
  theme?: 'dark' | 'light'
  /** Interface language; Intl formatting follows the context's `locale`. */
  lang?: 'ru' | 'en'
  /** The Downloads view; on a phone the list by default, on desktop the grid. */
  downloadsView?: 'list' | 'grid'
  torrents?: Torrent[]
  /** qBittorrent answers the first poll, then stops answering. */
  goesOffline?: boolean
  /**
   * Nothing answers the poll at all, as with a certificate the browser no longer trusts or Umbrel
   * down: from the first poll, or after it.
   */
  unreached?: 'from-start' | 'after-first-poll'
  /** Nothing answers the session check either, so the connect screen says so in place of its form. */
  sessionUnreached?: boolean
  /** The version qBittorrent answers the session check with, instead of 5.3.0. */
  qbittorrentVersion?: string
  /**
   * A service worker answers the page, as over HTTPS, where Open again shows (#311). The tests
   * block service workers, so this only says one does.
   */
  serviceWorkerAnswers?: boolean
  /** qBittorrent's alternative speed limits apply. */
  altSpeedLimits?: boolean
  /** qBittorrent's automatic management is off for new torrents, its own default, so categories' folders aren't used. */
  autoTmmOff?: boolean
  /** qBittorrent keeps incomplete downloads in a folder of their own, `/downloads/temp`; off is its own default. */
  incompleteApart?: boolean
  /** qBittorrent has no categories, as on a fresh install. */
  noCategories?: boolean
  /** qBittorrent's categories, each with its folder, instead of Movies and TV Shows. */
  categories?: Record<string, string>
  /** The server rejects the login sent from the connect screen as a wrong login or password. */
  wrongLogin?: boolean
  /**
   * Kinopeer's own login holds every server route back (server/auth.ts): it has no password yet,
   * or asks to sign in. `throttled` refuses a sign-in for 15 minutes, as after too many wrong ones.
   */
  signIn?: 'set-up' | 'sign-in' | 'throttled'
  /** Kinopeer's own login as /api/settings says it, instead of off, as on Umbrel (KINOPEER_AUTH=off). */
  auth?: AuthStatus
  /** The sheet about telemetry over Downloads not yet dismissed (closed, #679, #723); dismissed by default. */
  telemetryNotice?: boolean
  /** The usage statistics switch saved off, rather than on as on a fresh install. */
  usageOff?: boolean
  /**
   * Every screen is traced (#645), its transaction sent to `/relay/sentry` once it settles; by default
   * none is (`sampleTracing`), so no count or screenshot rests on the draw.
   */
  traced?: boolean
  /**
   * The Telegram bot as /api/settings says it, which notifies with a chat, and the chat that sent it
   * /start; without it the server says nothing of notifications, as one before 1.1.
   */
  telegram?: TelegramStatus & { found?: TelegramFoundChat }
  /**
   * The server sends push (1.1 and later), and this device gets it (`on`) or doesn't yet (`off`).
   * The tests block service workers, so a stand-in registration answers for this device; without
   * `device` the card says push needs HTTPS, as with no worker.
   */
  push?: { device?: 'on' | 'off' }
  /** Notify!'s device as /api/settings says it (1.4 and later), which notifies once set up; without it, no card. */
  liveActivity?: LiveActivityStatus
  /**
   * The update check as /api/settings says it, on the image on its own or Docker Compose (#715);
   * without it the server says nothing of updates, as on Umbrel.
   */
  updates?: UpdateStatus
  /**
   * qBittorrent says no peer has connected since it started, for longer than this browser waits
   * before it warns (#799). `port` is the one it listens at, 0 for a new one at every start, else
   * 6881, and `publishedPort` the one the package publishes, as the Compose file does 6881.
   */
  noIncoming?: { port?: number; publishedPort?: number }
  /** The allowed addresses as /api/settings says them (#745); without them, no section, as a server before 1.5. */
  allowedHosts?: AllowedHostsStatus
  /** qBittorrent's and Prowlarr's addresses were saved from the app, not set in the server's environment. */
  addressesFromApp?: boolean
  /** TMDB works through Kinopeer's own key, as on an install where nobody entered one. */
  sharedTmdbKey?: boolean
  /** Prowlarr doesn't answer the server's connection check, `refused` where nothing listens at its port. */
  prowlarrDown?: boolean | 'refused'
  /** How many indexers Prowlarr has set up, instead of 2. */
  prowlarrIndexers?: number
  /** Indexers Prowlarr says failed during the release search. */
  failingIndexers?: string[]
  /** Prowlarr finds nothing for the release search. */
  noReleases?: boolean
  /** Prowlarr's release downloads as the Dune movie's .torrent, instead of the Shōgun series'. */
  movieTorrent?: boolean
  /** What Prowlarr finds for the release search, instead of the fixtures' releases. */
  releases?: Release[]
  /** qBittorrent's free space in bytes, instead of the fixtures' 1.82 TB. */
  freeSpace?: number
  /** The release filters remembered from earlier searches. */
  releaseFilters?: unknown
  /** Leaves /tmdb and /tmdb-img to the server, for real titles and posters (the README screenshots). */
  realTmdb?: boolean
  /**
   * Every poster is this one plain color, instead of the dark generated ones: the worst that text
   * over one can lie on, white in the dark theme and black in the light one, or a pure color.
   */
  posters?: 'white' | 'black' | 'red' | 'lime' | 'magenta'
  /** The original name of the title whose page is open, instead of its own. */
  originalName?: string
  /** A torrent qBittorrent lists only once the app has added one (`torrents/add`): the README demo's. */
  addsTorrent?: Torrent
  /** TMDB fails the search's second page, which it otherwise answers with nothing new. */
  searchMoreFails?: boolean
  /**
   * The install card isn't closed, as it is otherwise: the browser offers no way to install, so it
   * doesn't show (an installed app, Firefox), or Chromium's own prompt, so it does.
   */
  installCard?: 'unavailable' | 'prompt'
}

/** The desktop layout at the canvas's width: `test.use(DESKTOP)` in a describe block. */
export const DESKTOP = { viewport: { width: 1440, height: 900 } }
/** The narrowest desktop width, where the sidebar is an icon rail without labels. */
export const DESKTOP_RAIL = { viewport: { width: 1024, height: 768 } }

/**
 * The qBittorrent and TMDB bridges' mark on their answers (server/qbittorrent.ts, server/tmdb.ts): a
 * failure of /qbt or /tmdb without it reads as Kinopeer's server not answering, so a mocked failure
 * of qBittorrent or TMDB carries it. Written
 * out rather than imported from src/api/qbittorrent/client.ts, whose extensionless imports this
 * tsconfig's Node resolution doesn't take; the screenshots of a failing qBittorrent go wrong if
 * the two drift.
 */
export const BRIDGE_HEADERS = { 'x-kinopeer-bridge': '1' }

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

/**
 * Answers the server routes the app calls (/qbt, /tmdb, /tmdb-img, /prowlarr, /api/settings,
 * /api/matches) from fixtures. Matched by pathname, so Vite's own module paths such as
 * /src/api/tmdb/ are left alone.
 */
async function mockServer(page: Page, options: AppOptions): Promise<void> {
  let torrents = options.torrents ?? TORRENTS
  /** The categories the test creates, by name, each with its folder. */
  const created: Record<string, string> = {}
  let polls = 0
  // The Dune movie's files as qBittorrent has them now: its renames go into them.
  let duneNow = duneFiles()

  await page.route(
    (url) => url.pathname.startsWith('/qbt/'),
    (route) => {
      const { pathname } = new URL(route.request().url())
      if (pathname === '/qbt/api/v2/app/version') return options.sessionUnreached ? route.abort('connectionrefused') : route.fulfill({ body: `v${options.qbittorrentVersion ?? '5.3.0'}` })
      if (pathname === '/qbt/api/v2/sync/maindata') {
        polls += 1
        // The bridge's own failure: qBittorrent stopped answering, not Kinopeer's server.
        if (options.goesOffline && polls > 1) return route.fulfill({ status: 502, headers: BRIDGE_HEADERS, body: 'qBittorrent is unreachable' })
        if (options.unreached === 'from-start' || (options.unreached === 'after-first-poll' && polls > 1)) return route.abort('connectionrefused')
        return json(
          route,
          mainData(torrents, {
            use_alt_speed_limits: options.altSpeedLimits ?? false,
            ...(options.noIncoming && { connection_status: 'firewalled', dl_info_data: 48 * 1024 ** 3, up_info_data: 6 * 1024 ** 3 }),
            ...(options.freeSpace === undefined ? {} : { free_space_on_disk: options.freeSpace }),
          }),
        )
      }
      // Asked once by a screen that shows what's in downloads before the poll has run (#460), and by
      // the add sheet for the one torrent it's adding (#375), with qBittorrent's `hashes` filter.
      if (pathname === '/qbt/api/v2/torrents/info') {
        const hashes = new URL(route.request().url()).searchParams.get('hashes')?.split('|')
        return json(route, hashes ? torrents.filter((torrent) => hashes.includes(torrent.hash)) : torrents)
      }
      if (pathname === '/qbt/api/v2/torrents/add' && options.addsTorrent) torrents = [options.addsTorrent, ...torrents]
      if (pathname === '/qbt/api/v2/app/defaultSavePath') return route.fulfill({ body: '/downloads' })
      // Automatic management on unless asked, so new torrents go to their category's folder, as the add sheet shows;
      // a download limit, and qBittorrent's default alternative ones.
      if (pathname === '/qbt/api/v2/app/preferences') return json(route, { auto_tmm_enabled: !options.autoTmmOff, save_path: '/downloads', temp_path_enabled: !!options.incompleteApart, temp_path: '/downloads/temp', dl_limit: 25_000_000, up_limit: 0, alt_dl_limit: 10_240, alt_up_limit: 10_240, queueing_enabled: true, max_active_downloads: 3, max_active_uploads: 3, max_active_torrents: 5, listen_port: options.noIncoming?.port ?? 6881 })
      if (pathname === '/qbt/api/v2/torrents/categories') {
        const there = options.noCategories ? {} : (options.categories ?? { Movies: '/downloads/movies', 'TV Shows': '/downloads/tv' })
        const categories = { ...there, ...created }
        return json(route, Object.fromEntries(Object.entries(categories).map(([name, savePath]) => [name, { name, savePath }])))
      }
      // A name qBittorrent doesn't allow is refused, as qBittorrent refuses it.
      if (pathname === '/qbt/api/v2/torrents/createCategory') {
        const form = new URLSearchParams(route.request().postData() ?? '')
        const name = form.get('category') ?? ''
        if (name.includes('//')) return route.fulfill({ status: 409, headers: BRIDGE_HEADERS, body: 'Unable to create category' })
        created[name] = form.get('savePath') ?? ''
      }
      if (pathname === '/qbt/api/v2/torrents/files') {
        // The Dune movie's files for its torrent, which naming for a media server renames; the Shōgun series' for the rest.
        return json(route, new URL(route.request().url()).searchParams.get('hash') === DUNE.hash ? duneNow : torrentFiles())
      }
      if (pathname === '/qbt/api/v2/torrents/renameFile') {
        const form = new URLSearchParams(route.request().postData() ?? '')
        duneNow = duneNow.map((file) => (file.name === form.get('oldPath') ? { ...file, name: form.get('newPath') ?? file.name } : file))
        return route.fulfill({ headers: BRIDGE_HEADERS, body: '' })
      }
      // The Dune movie's .torrent, as it came: the original names. qBittorrent answers 409 for a torrent without metadata.
      if (pathname === '/qbt/api/v2/torrents/export') {
        if (new URL(route.request().url()).searchParams.get('hash') !== DUNE.hash) return route.fulfill({ status: 409, headers: BRIDGE_HEADERS, body: 'Missing metadata' })
        return route.fulfill({ contentType: 'application/x-bittorrent', headers: BRIDGE_HEADERS, body: duneTorrent() })
      }
      if (pathname === '/qbt/api/v2/torrents/trackers') {
        return json(route, [{ url: 'http://bt.example.org/announce', status: 2, msg: '' }])
      }
      return route.fulfill({ body: 'Ok.' })
    },
  )

  if (!options.realTmdb) await mockTmdb(page, options)

  const telegram = options.telegram && { bot: options.telegram.bot, chat: options.telegram.chat, refused: options.telegram.refused }
  let noticed = !options.telemetryNotice
  let dismissed = !options.telemetryNotice
  await page.route(
    // Downloads' sheet shown keeps the install told, and its closing or a first-run screen keeps it
    // dismissed too (#641, #679), answered with the settings.
    (url) => ['/api/settings', '/api/settings/telemetry/noticed', '/api/settings/telemetry/dismissed'].includes(url.pathname),
    (route) => {
      if (route.request().method() === 'PUT') noticed = true
      if (route.request().method() === 'PUT' && new URL(route.request().url()).pathname.endsWith('/dismissed')) dismissed = true
      return json(route, {
        tmdb: { configured: true, source: options.sharedTmdbKey ? 'shared' : 'saved', fallback: null },
        prowlarr: {
          configured: true,
          source: options.addressesFromApp ? 'saved' : 'env',
          serverKey: !options.addressesFromApp,
          address: options.addressesFromApp ? { source: 'saved', url: 'http://192.168.1.10:9696' } : { source: 'env' },
        },
        qbittorrent: {
          configured: true,
          source: 'saved',
          address: options.addressesFromApp ? { source: 'saved', url: 'http://192.168.1.10:8080' } : { source: 'env' },
        },
        downloads: null,
        auth: options.auth ?? { enabled: false },
        // Both telemetry switches on, as on a fresh install (#641), with its install ID (#642) and
        // the sheet about it over Downloads dismissed, so only the screenshots of that sheet show it.
        telemetry: {
          errors: { on: true, source: null },
          usage: options.usageOff ? { on: false, source: 'saved' } : { on: true, source: null },
          installId: '6f1c2a9e-3b7d-4e85-a0c4-9d2f8b1e7a36',
          noticed,
          dismissed,
        },
        ...(telegram && { telegram }),
        ...(options.push && { push: { devices: options.push.device === 'on' ? 1 : 0 } }),
        ...(options.liveActivity && { liveActivity: options.liveActivity }),
        ...(options.updates && { updates: options.updates }),
        ...(options.noIncoming && { incoming: { hidden: false, publishedPort: options.noIncoming.publishedPort ?? null } }),
        ...(options.allowedHosts && { allowedHosts: options.allowedHosts }),
        ...((telegram || options.liveActivity) && { notifications: Boolean(telegram?.chat) || Boolean(options.liveActivity?.device) }),
      })
    },
  )
  if (telegram) {
    await page.route(
      (url) => url.pathname === '/api/settings/telegram/check',
      (route) => json(route, { bot: telegram.bot }),
    )
    await page.route(
      (url) => url.pathname === '/api/settings/telegram/chat',
      (route) => (options.telegram?.found ? json(route, options.telegram.found) : json(route, { error: 'no-chat' }, 404)),
    )
  }
  if (options.wrongLogin) {
    await page.route(
      (url) => url.pathname === '/api/settings/qbittorrent',
      (route) => json(route, { error: 'invalid-credentials' }, 422),
    )
  }

  // Starts with no matches, so the app guesses titles from the release names and saves them.
  let matches = {}
  await page.route(
    (url) => url.pathname === '/api/matches',
    (route) => {
      const request = route.request()
      if (request.method() === 'PATCH') matches = { ...matches, ...(request.postDataJSON() as object) }
      if (request.method() === 'DELETE') matches = {}
      return json(route, matches)
    },
  )

  await page.route(
    (url) => url.pathname.startsWith('/prowlarr/'),
    (route) => {
      const { pathname } = new URL(route.request().url())
      if (pathname === '/prowlarr/status') {
        if (options.prowlarrDown) return json(route, { error: 'unreachable', failure: options.prowlarrDown === 'refused' ? 'refused' : undefined }, 502)
        return json(route, { version: '2.0.5.5160', indexers: options.prowlarrIndexers ?? 2 })
      }
      if (pathname === '/prowlarr/search') return json(route, options.noReleases ? [] : (options.releases ?? RELEASES))
      if (pathname === '/prowlarr/failing') return json(route, { indexers: options.failingIndexers ?? [] })
      if (pathname === '/prowlarr/download') {
        return route.fulfill({ contentType: 'application/x-bittorrent', body: options.movieTorrent ? duneTorrent() : shogunTorrent() })
      }
      return json(route, { error: 'not-found' }, 404)
    },
  )
}

/** An answer of the TMDB bridge, which marks every one as the qBittorrent bridge does (server/tmdb.ts, #537). */
const tmdbJson = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', headers: BRIDGE_HEADERS, body: JSON.stringify(body) })

const plainPoster = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="342" height="513" fill="${color}"/></svg>`

/** Answers /tmdb and /tmdb-img from the fixtures, with generated posters. */
async function mockTmdb(page: Page, options: AppOptions): Promise<void> {
  await page.route(
    (url) => url.pathname.startsWith('/tmdb/'),
    (route) => {
      const url = new URL(route.request().url())
      const language = url.searchParams.get('language') ?? 'en-US'
      const path = url.pathname.slice('/tmdb'.length)
      const query = url.searchParams.get('query')?.toLocaleLowerCase()
      if (path === '/configuration') return tmdbJson(route, {})
      if (path === '/search/multi') {
        const found = TITLES.filter((title) => [title.en, title.ru].some((name) => name.toLocaleLowerCase().includes(query ?? '')))
        if (found.length === 0) return tmdbJson(route, titlePage(found, language))
        // Two pages, with people counted as TMDB does, so the results show an estimate and Show more.
        const pages = { total_pages: 2, total_results: 1296 }
        if (url.searchParams.get('page') !== '2') return tmdbJson(route, { ...titlePage(found, language), ...pages })
        if (options.searchMoreFails) return tmdbJson(route, { status_message: 'Internal error' }, 500)
        return tmdbJson(route, { ...titlePage([], language), page: 2, ...pages })
      }
      // A search for one type, by year if one is given.
      if (path === '/search/movie' || path === '/search/tv') {
        const type = path === '/search/movie' ? 'movie' : 'tv'
        const year = url.searchParams.get(type === 'movie' ? 'primary_release_year' : 'first_air_date_year')
        const found = TITLES.filter(
          (title) =>
            title.type === type &&
            (year === null || title.date.startsWith(`${year}-`)) &&
            [title.en, title.ru].some((name) => name.toLocaleLowerCase().includes(query ?? '')),
        )
        return tmdbJson(route, titlePage(found, language))
      }
      if (path === '/discover/movie') return tmdbJson(route, titlePage(TITLES.filter((title) => title.type === 'movie'), language))
      if (path === '/discover/tv') return tmdbJson(route, titlePage(TITLES.filter((title) => title.type === 'tv'), language))
      const [, type, id, list] = path.split('/')
      // A movie's recommendations are the other movies; a series has none, so it shows similar ones.
      if (list === 'recommendations' || list === 'similar') {
        const related = list === 'recommendations' ? type === 'movie' : type === 'tv'
        const others = TITLES.filter((title) => related && title.type === type && title.id !== Number(id))
        return tmdbJson(route, titlePage(others, language))
      }
      const found = details(type, Number(id), language)
      const renamed = options.originalName && { original_title: options.originalName, original_name: options.originalName }
      return found ? tmdbJson(route, { ...found, ...renamed }) : tmdbJson(route, { status_message: 'Not found' }, 404)
    },
  )

  await page.route(
    (url) => url.pathname.startsWith('/tmdb-img/'),
    (route) => route.fulfill({ contentType: 'image/svg+xml', body: options.posters ? plainPoster(options.posters) : posterSvg(new URL(route.request().url()).pathname) }),
  )

  if (options.signIn) {
    const need = options.signIn === 'set-up' ? 'set-up' : 'sign-in'
    // Added last, so it takes precedence over the routes above, as the login goes before them.
    await page.route(
      (url) => /^\/(qbt|prowlarr|tmdb|tmdb-img|api)(\/|$)/.test(url.pathname) && !url.pathname.startsWith('/api/auth/'),
      (route) => route.fulfill({ status: 401, headers: { 'x-kinopeer-auth': need }, contentType: 'application/json', body: JSON.stringify({ error: need }) }),
    )
    await page.route(
      (url) => url.pathname.startsWith('/api/auth/'),
      (route) =>
        options.signIn === 'throttled'
          ? json(route, { error: 'throttled', retryAfterMs: 15 * 60_000 }, 429)
          : json(route, { error: 'invalid-password' }, 422),
    )
  }
}

/** Opens the app at `path` with mocked servers, a frozen clock and the given preferences. */
export async function openApp(page: Page, path: string, options: AppOptions = {}): Promise<void> {
  await page.clock.setFixedTime(NOW)
  await prepareApp(page, options)
  await page.goto(path)
}

/**
 * What `openApp` does before it loads the page, without the clock: the preferences and the mocked
 * servers. For a test that runs the clock itself (e2e/performance/).
 */
export async function prepareApp(page: Page, options: AppOptions = {}): Promise<void> {
  await asOfficialBuild(page)
  await page.addInitScript(
    ({ theme, lang, downloadsView, releaseFilters, installCard, connectedBefore }) => {
      localStorage.setItem('kinopeer.theme', theme)
      localStorage.setItem('kinopeer.language', lang)
      if (connectedBefore) localStorage.setItem(connectedBefore, '1')
      localStorage.setItem(
        'kinopeer.settings',
        JSON.stringify({ downloadsView: downloadsView ?? 'list', downloadsDesktopView: downloadsView, releaseFilters }),
      )
      if (!installCard) {
        localStorage.setItem('kinopeer.installDismissed', '1')
        return
      }
      // Whether Chromium sends its own prompt to the built app isn't up to the test: a listener on
      // the capture phase stops any before the app's, and the prompt case sends one of its own.
      window.addEventListener('beforeinstallprompt', (event) => event.isTrusted && event.stopImmediatePropagation(), true)
      if (installCard === 'prompt') window.addEventListener('load', () => window.dispatchEvent(new Event('beforeinstallprompt')))
    },
    {
      theme: options.theme ?? 'dark',
      lang: options.lang ?? 'ru',
      downloadsView: options.downloadsView,
      releaseFilters: options.releaseFilters,
      installCard: options.installCard,
      connectedBefore: options.connectedBefore && LAST_START_KEY,
    },
  )
  if (options.noIncoming) {
    // Two hours into the wait, with nothing moved at its start: past both of the warning's limits.
    await page.addInitScript(() => {
      if (localStorage.getItem('kinopeer.incoming')) return
      localStorage.setItem('kinopeer.incoming', JSON.stringify({ wait: { since: Date.now() - 2 * 3_600_000, moved: 0 }, seen: false }))
    })
  }
  await sampleTracing(page, options.traced ?? false)
  if (options.serviceWorkerAnswers) {
    await page.addInitScript(() => Object.defineProperty(navigator.serviceWorker, 'controller', { get: () => ({}) }))
  }
  if (options.push?.device) {
    await page.addInitScript((on) => {
      const subscription = on ? { endpoint: 'https://fcm.googleapis.com/fcm/send/device' } : null
      const registration = { pushManager: { getSubscription: async () => subscription } }
      navigator.serviceWorker.getRegistration = async () => registration as unknown as ServiceWorkerRegistration
      Object.defineProperty(Notification, 'permission', { get: () => (on ? 'granted' : 'default') })
    }, options.push.device === 'on')
  }
  await mockServer(page, options)
}

/** A notched iPhone's env(safe-area-inset-top), which `emulateNotch` gives the page. */
export const NOTCH_TOP = 59

/** Chromium's own safe area is empty: this gives env(safe-area-inset-top) a notched iPhone's. */
export async function emulateNotch(page: Page): Promise<void> {
  const devTools = await page.context().newCDPSession(page)
  await devTools.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: NOTCH_TOP } })
}

/**
 * Waits until the fonts and every image have loaded, so the screenshot doesn't catch them midway.
 * Lazy posters below the fold are loaded too, for full-page screenshots.
 */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const image of document.images) image.loading = 'eager'
    return document.fonts.ready
  })
  await expect
    .poll(() => page.evaluate(() => [...document.images].every((image) => image.complete && image.naturalWidth > 0)))
    .toBe(true)
}

/**
 * Keeps the toasts shown from now on, which go after 4 s (`TOAST_DURATION`), for a screenshot of one
 * on a machine however slow. After `openApp`, whose clock puts its own `setTimeout` in the page.
 */
export async function keepToasts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const { setTimeout } = window
    window.setTimeout = ((run: () => void, ms?: number) => (ms === 4000 ? 0 : setTimeout(run, ms))) as typeof window.setTimeout
  })
}

/**
 * Waits until the open sheet is where it opens, for a test that puts a pointer on it or reads where it
 * is. `toBeVisible` holds already for a sheet still below the screen, where its opening slide starts,
 * with reduced motion for the frame before its first: a finger put down then lands on the backdrop,
 * which keeps it (#839).
 */
export async function atRest(sheet: Locator): Promise<void> {
  await sheet.evaluate((dialog) => Promise.all(dialog.getAnimations().map((animation) => animation.finished)))
}

/**
 * Waits until every fixture torrent TMDB knows has its title and poster, so Downloads looks the same
 * every run behind a drawer or a dialog over it (#458): Downloads looks its titles up a few at a time,
 * and a drawer or dialog shows before they're all in. Only Unknown.Nature (a9), which TMDB finds
 * nothing for, keeps the placeholder. For the fixtures' `TORRENTS`; call it before `settle`, which
 * waits only for the images already in the page.
 */
export async function everyTitleShown(page: Page): Promise<void> {
  await expect(page.locator('.ks-poster-none')).toHaveCount(1)
}

/**
 * Makes the viewport as tall as the page, so a screenshot shows the whole list with the tab bar at
 * the bottom. A full-page screenshot would leave the fixed tab bar over the middle of the list.
 *
 * The page is only its final height once the fonts and images have loaded (the fallback font wraps
 * text differently), and a taller viewport can lay it out again, so it is measured after settling,
 * and again after each resize, until the height stops changing.
 */
export async function showWholePage(page: Page): Promise<void> {
  const width = page.viewportSize()!.width
  let height = 0
  for (let round = 0; round < 5; round++) {
    await settle(page)
    const measured = await page.evaluate(() => document.documentElement.scrollHeight)
    if (measured === height) return
    height = measured
    await page.setViewportSize({ width, height })
  }
  throw new Error(`The page's height kept changing after five measurements (last ${height}px)`)
}
