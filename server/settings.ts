import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { isInstallId } from '../src/logic/installId.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AuthStatus } from '../src/api/auth/types.ts'
import type {
  AddressStatus,
  AllowedHostsBody,
  AllowedHostsStatus,
  DownloadDefaults,
  DownloadDefaultsBody,
  FoundAddresses,
  ProwlarrKeyBody,
  QbittorrentLoginBody,
  QbittorrentPasswordBody,
  NotifyLanguage,
  SecretStatus,
  ServerSettings,
  SettingsErrorBody,
  TelemetryBody,
  TelegramChatBody,
  TelegramChatInfo,
  TelegramCheck,
  TelegramFoundChat,
  TelegramTestBody,
  TelegramTokenBody,
  LiveActivityBody,
  LiveActivityTestBody,
  TmdbFallback,
  TmdbKeyBody,
  UpdateCheckBody,
} from '../src/api/settings/types.ts'
import { abandoned } from './abandoned.ts'
import { baseOf, parseAddress } from './address.ts'
import { connectionFailure } from './connectionFailure.ts'
import { atHost, isLoopback, type Container } from './container.ts'
import { findService, type FindService, type FindSystem } from './find.ts'
import { hostEntry, mergeAllowed, refusedHost, savedAllowed, savedHosts, type AllowedHosts, type RefusedHosts } from './hostCheck.ts'
import { isJsonRequest, readJson, sendJson } from './json.ts'
import { JsonFile } from './jsonFile.ts'
import { checkProwlarrKey } from '../src/releases/prowlarrResults.ts'
import { readProwlarrApiKey, type Middleware } from './prowlarr.ts'
import { clientKey, type LoginThrottle } from './loginThrottle.ts'
import { checkQbittorrent, type QbittorrentBridge, type QbittorrentCredentials } from './qbittorrent.ts'
import { isNotifyLanguage, notifyText } from './notifyText.ts'
import { ACTIVITY_TINT } from './liveActivityChannel.ts'
import { NotifyAppUnavailable, checkDevice, endActivity, isNotifyAppCredential, startActivity, type NotifyAppOptions } from './notifyApp.ts'
import { botName, isBotToken, sendMessage, startedChats, type TelegramOptions } from './telegram.ts'
import { TMDB_TIMEOUT_MS, checkTmdbKey } from './tmdb.ts'
import { TELEMETRY_KINDS, telemetryChanges, telemetryStatus, type TelemetryEnv } from './telemetry.ts'
import { updateStatus, type UpdatesConfig } from './updateCheck.ts'

/**
 * Settings the user enters in the app and the server keeps: the TMDB key, Prowlarr's key and address,
 * qBittorrent's login and address, the download defaults and the telemetry switches. They live in settings.json in the data directory ($KINOPEER_DATA_DIR,
 * /data in the Docker image), readable only by the server. A saved secret wins over the matching
 * environment variables, which stay as the defaults (the Umbrel package sets qBittorrent's) and for
 * development. An address is the other way round: QBITTORRENT_URL and PROWLARR_URL win, and one is
 * saved from the app only where the environment sets none and behind Kinopeer's own login, since
 * the server then calls whatever address it was sent.
 *
 * GET /api/settings → ServerSettings (only whether each secret is set, never its value)
 * PUT /api/settings/tmdb { apiKey } → checks the key with TMDB, saves it, answers ServerSettings
 * PUT /api/settings/prowlarr { apiKey, url? } → checks the key with Prowlarr (at `url`, when given),
 *   saves both, answers ServerSettings
 * DELETE /api/settings/tmdb → forgets the saved key, so TMDB_API_KEY or Kinopeer's key applies again;
 *   refused (409) when neither would
 * DELETE /api/settings/prowlarr → forgets the saved key, so the environment's or config.xml's applies
 *   again; refused (409) when the server has no key of its own
 * PUT /api/settings/qbittorrent { username, password, url? } → logs in to qBittorrent (at `url`, when
 *   given; an empty username is no login, through qBittorrent's auth bypass), saves both
 * A `url` is refused while the environment sets that address (409 env-address) and with Kinopeer's
 * own login off (409 auth-off).
 * PUT /api/settings/qbittorrent/password { current, password } → sets qBittorrent's own Web UI password
 *   (#800) through the bridge's session, then saves it as the login's, answers ServerSettings; only
 *   behind Kinopeer's own login (409 auth-off) and with a login saved from the app (409 no-saved-login),
 *   `current` the saved password (422 invalid-password, 429 throttled, counted per address),
 *   `password` at least MIN_QBITTORRENT_PASSWORD_LENGTH long (400 too-short); 409 login-rejected when
 *   qBittorrent refuses the saved login, 500 not-kept when it took the password but Kinopeer didn't
 *   save it (settings.json couldn't be written, or another login was saved meanwhile). Neither password is logged or sent back.
 * PATCH /api/settings/downloads { …some DownloadDefaults } → merges them in, answers ServerSettings
 * PATCH /api/settings/telemetry { errors?, usage? } → merges in the telemetry switches sent (#641),
 *   answers ServerSettings; refused (409 env-telemetry) for a switch the environment sets
 * DELETE /api/settings/telemetry/install-id → a new random install ID in place of the one kept
 *   (#642), answers ServerSettings
 * PUT /api/settings/telemetry/noticed → keeps that the install was told about telemetry, which
 *   nothing is sent before, answers ServerSettings
 * PUT /api/settings/telemetry/dismissed → keeps that too, and that Downloads' sheet about it was
 *   dismissed (#679), answers ServerSettings
 * PATCH /api/settings/updates { check } → turns the update check on or off (#715), answers
 *   ServerSettings; refused (409 env-update-check) while KINOPEER_UPDATE_CHECK sets it, (409
 *   unreadable) while settings.json can't be read, and (404) where the server checks for no updates
 *   (`SettingsConfig.updates`)
 * PATCH /api/settings/allowed-hosts { add } or { remove } → adds an entry to the addresses Kinopeer
 *   answers at, or removes one, saved from Settings (#745), answers ServerSettings; refused (400
 *   invalid-host) for what isn't one host name or domain, (422 too-broad) for a domain of fewer than three labels,
 *   (422 always-allowed) for a name the check answers at by default, (409 in-use) for a removal that
 *   would refuse the request's own address, and (409 unreadable) while settings.json can't be read
 *
 * The Telegram bot that sends notifications (server/notifier.ts), set up in three steps:
 * PUT /api/settings/telegram { token } → checks the token with Telegram, saves it, answers ServerSettings
 * GET /api/settings/telegram/chat → TelegramFoundChat, the chat that last sent the bot /start, not saved
 * PUT /api/settings/telegram/chat { id, language } → saves that chat, if it did, answers ServerSettings
 * POST /api/settings/telegram/test { language } → sends a test message, answers ServerSettings
 * GET /api/settings/telegram/check → TelegramCheck, for Settings' connection check
 * DELETE /api/settings/telegram → forgets the bot, answers ServerSettings
 *
 * The iPhone that shows downloads as Live Activities through Notify! (server/liveActivityChannel.ts):
 * PUT /api/settings/live-activity { device, token, language } → checks them with Notify!, saves them,
 *   answers ServerSettings
 * POST /api/settings/live-activity/test { language } → starts a test Live Activity and ends it, answers
 *   ServerSettings
 * DELETE /api/settings/live-activity → ends the activities and forgets the device, answers ServerSettings
 */
export interface StoredSettings {
  tmdbApiKey?: string
  prowlarrApiKey?: string
  qbittorrentUsername?: string
  qbittorrentPassword?: string
  /** qBittorrent's address saved from the app; QBITTORRENT_URL wins. */
  qbittorrentUrl?: string
  /** Prowlarr's address saved from the app; PROWLARR_URL wins. */
  prowlarrUrl?: string
  downloads?: Partial<DownloadDefaults>
  telegram?: StoredTelegram
  liveActivity?: StoredLiveActivity
  /** The telemetry switches saved from the app (server/telemetry.ts); the environment's win. */
  telemetry?: TelemetryBody
  /** The install's random ID for telemetry (#642), made as the server first starts with this file. */
  installId?: string
  /** Whether the install was told about telemetry (`TelemetryStatus.noticed`). */
  telemetryNoticed?: boolean
  /** Whether Downloads' sheet about telemetry was dismissed (`TelemetryStatus.dismissed`). */
  telemetryDismissed?: boolean
  /** The update check's switch saved from the app (#715); `KINOPEER_UPDATE_CHECK` wins. */
  updateCheck?: boolean
  /**
   * The addresses Kinopeer answers at saved from Settings (#745), beside KINOPEER_ALLOWED_HOSTS's:
   * names and domains as `hostEntry` writes them, read again by `savedHosts`.
   */
  allowedHosts?: string[]
}

/** Notify!'s device and its token (a secret), and the language its Live Activities are written in. */
export interface StoredLiveActivity {
  device: string
  token: string
  /** The language of the device that saved it. */
  language: NotifyLanguage
  /** What Notify! refused last (LiveActivityStatus.refused). */
  refused?: 'token' | 'device'
}

/** The Telegram bot: its token (a secret), and the chat and language its messages go in. */
export interface StoredTelegram {
  token: string
  /** The bot's @username, without the @, as Telegram answered for the token. */
  bot: string
  chat?: TelegramChatInfo & { id: number }
  /** The language of the device that chose the chat. */
  language?: NotifyLanguage
  /** What Telegram refused last (TelegramStatus.refused). */
  refused?: 'token' | 'chat'
}

export class SettingsStore extends JsonFile<StoredSettings> {
  constructor(dir: string) {
    super(dir, 'settings.json')
  }

  /** Merges `changes` in and saves them. */
  update(changes: StoredSettings): Promise<StoredSettings> {
    return this.change((current) => ({ ...current, ...changes }))
  }

  /** Saves what `change` makes of the Telegram bot; undefined forgets it. */
  updateTelegram(change: (current: StoredTelegram | undefined) => StoredTelegram | undefined): Promise<StoredSettings> {
    return this.change((current) => {
      const telegram = change(current.telegram)
      return telegram === current.telegram ? current : { ...current, telegram }
    })
  }

  /** Saves what `change` makes of the Live Activities' device; undefined forgets it. */
  updateLiveActivity(change: (current: StoredLiveActivity | undefined) => StoredLiveActivity | undefined): Promise<StoredSettings> {
    return this.change((current) => {
      const liveActivity = change(current.liveActivity)
      return liveActivity === current.liveActivity ? current : { ...current, liveActivity }
    })
  }

  /**
   * Saves `password` as the saved login's, only while the login is still `login`, the one the change
   * was checked against (its username, password and address): another device, or another change, may
   * have saved another one meanwhile, which stands. Says whether it was written.
   */
  async updateQbittorrentPassword(login: SavedQbittorrentLogin, password: string): Promise<boolean> {
    let written = false
    await this.change((current) => {
      written =
        current.qbittorrentUsername === login.qbittorrentUsername &&
        current.qbittorrentPassword === login.qbittorrentPassword &&
        current.qbittorrentUrl === login.qbittorrentUrl
      return written ? { ...current, qbittorrentPassword: password } : current
    })
    return written
  }

  /** Merges in only the telemetry switches given, so two devices changing different ones keep both. */
  updateTelemetry(changes: TelemetryBody): Promise<StoredSettings> {
    return this.change((current) => ({ ...current, telemetry: { ...current.telemetry, ...changes } }))
  }

  /**
   * Makes the install ID if there's none yet, unless the file couldn't be read, which a write would
   * replace. A failed write is logged and leaves it unset, so the server still starts and the
   * senders send without one.
   */
  async ensureInstallId(): Promise<void> {
    await this.load()
    // As `telemetryStatus` reads it: a hand-edited value it wouldn't send is replaced.
    if (isInstallId(this.current.installId) || this.unreadable) return
    await this.newInstallId().catch(() => console.warn('[kinopeer] could not write settings.json; is the data directory writable?'))
  }

  /** Saves a new random install ID in place of the one kept. */
  newInstallId(): Promise<StoredSettings> {
    return this.change((current) => ({ ...current, installId: randomUUID() }))
  }

  /** Keeps that the install was told about telemetry. */
  noticeTelemetry(): Promise<StoredSettings> {
    return this.change((current) => (current.telemetryNoticed === true ? current : { ...current, telemetryNoticed: true }))
  }

  /** Keeps that Downloads' sheet about telemetry was dismissed, and so that the install was told. */
  dismissTelemetry(): Promise<StoredSettings> {
    return this.change((current) =>
      current.telemetryNoticed === true && current.telemetryDismissed === true ? current : { ...current, telemetryNoticed: true, telemetryDismissed: true },
    )
  }

  /**
   * Adds an entry to the allowed addresses, or removes one, leaving the others as they are, so two
   * devices changing different ones keep both. `keeps` may refuse the entries it would leave, read
   * from the file as it is when the change is written, so a change sent at the same time counts;
   * then nothing is written and the answer is undefined.
   */
  async updateAllowedHosts(change: { add: string } | { remove: string }, keeps: (next: string[]) => boolean): Promise<StoredSettings | undefined> {
    let kept = true
    const stored = await this.change((current) => {
      const saved = savedHosts(current.allowedHosts)
      const next = 'add' in change ? [...new Set([...saved, change.add])] : saved.filter((entry) => entry !== change.remove)
      // Nothing to write when the entries stay as they are: one there already, or one removed that wasn't.
      if (JSON.stringify(next) === JSON.stringify(saved)) return current
      kept = keeps(next)
      return kept ? { ...current, allowedHosts: next } : current
    })
    return kept ? stored : undefined
  }

  /** Merges in only the download defaults given, so two devices changing different ones keep both. */
  updateDownloads(changes: DownloadDefaultsBody): Promise<StoredSettings> {
    return this.change((current) => ({ ...current, downloads: { ...current.downloads, ...changes } }))
  }
}

export interface SettingsConfig {
  store: SettingsStore
  /** Kinopeer's own login (server/auth.ts); off without it. */
  auth?: () => AuthStatus
  /** TMDB_API_KEY from the environment, the fallback. */
  envTmdbApiKey?: string
  /** Kinopeer's TMDB proxy, which serves calls without a key (server/tmdb.ts); none to turn it off. */
  tmdbProxy?: string
  /** PROWLARR_URL, which wins over an address saved from the app. */
  envProwlarrUrl?: string
  /** PROWLARR_API_KEY, the fallback, already gated by the caller (`kinopeerServer`): only with PROWLARR_URL. */
  envProwlarrApiKey?: string
  /**
   * PROWLARR_CONFIG_XML, Prowlarr's config.xml to read its key from, the last fallback, already gated
   * by the caller (`kinopeerServer`): only with PROWLARR_URL.
   */
  prowlarrConfigXml?: string
  /** QBITTORRENT_URL, which wins over an address saved from the app. */
  envQbittorrentUrl?: string
  /**
   * What sets qBittorrent's own password (#800): the bridge's POST with its session, and the
   * throttle on the current password it asks for; without it, the route answers 503 not-configured.
   */
  qbittorrentPassword?: { post: QbittorrentBridge['post']; throttle: LoginThrottle }
  /**
   * QBITTORRENT_USERNAME and QBITTORRENT_PASSWORD, the fallback, already gated by the caller
   * (`kinopeerServer`): only with QBITTORRENT_URL.
   */
  envQbittorrent?: Partial<QbittorrentCredentials>
  /** Overridable for tests. */
  tmdbApiBase?: string
  /** How long TMDB may take to answer a key check; TMDB_TIMEOUT_MS by default. */
  tmdbTimeoutMs?: number
  /** How long qBittorrent or Prowlarr may take to answer a check; ADDRESS_CHECK_TIMEOUT_MS by default. */
  checkTimeoutMs?: number
  /** What `ServerSettings.incoming` says, fixed while the server runs (#799). */
  incoming?: ServerSettings['incoming']
  /** The container Kinopeer runs in, for the hints of a failed check (#509); none outside one. */
  container?: Container
  /** What Find reads and the ports it tries (#511): the real system and the usual ports by default (tests). */
  find?: { system?: FindSystem; ports?: Partial<Record<FindService, number[]>> }
  /** Whether some channel sends notifications (server/notifier.ts); none without it. */
  notifications?: () => boolean
  /** How many devices get push notifications (server/push.ts); none without it. */
  pushDevices?: () => number
  /** Telegram's Bot API and how long it may take; TELEGRAM_API and its timeout by default (tests). */
  telegram?: Omit<TelegramOptions, 'signal'>
  /**
   * The Live Activities (server/liveActivityChannel.ts), ended when the device is turned off or replaced,
   * and let start at once when a test went through.
   */
  liveActivities?: { endAll: () => Promise<void>; liftWait: () => void }
  /** Notify!'s API and how long it may take; NOTIFY_APP_API and its timeout by default (tests). */
  notifyApp?: Omit<NotifyAppOptions, 'signal'>
  /** The telemetry switches the environment sets (`telemetryEnv`); none by default. */
  envTelemetry?: TelemetryEnv
  /** The update check (server/updateCheck.ts), only where the server checks for updates; none by default. */
  updates?: UpdatesConfig
  /**
   * The host check's (#356, #745): KINOPEER_ALLOWED_HOSTS as read, and the names it refused lately;
   * none for a server without the check (the tests'), which then shows no allowed addresses.
   */
  hosts?: { env: AllowedHosts; refused: RefusedHosts }
}

/** Whether the Telegram bot has a token and a chat, so it can send. */
export function telegramReady(stored: StoredSettings): stored is StoredSettings & { telegram: Required<Pick<StoredTelegram, 'chat'>> & StoredTelegram } {
  return Boolean(stored.telegram?.token && stored.telegram.chat)
}

/** The TMDB key the bridge uses: the saved one, else the environment's. */
export function tmdbKey(store: SettingsStore, envKey: string | undefined): string | undefined {
  return store.current.tmdbApiKey?.trim() || envKey?.trim() || undefined
}

/**
 * The Prowlarr key the bridge uses: the saved one, else PROWLARR_API_KEY, else the one in Prowlarr's
 * config.xml (read on every call, so a key changed in Prowlarr is picked up). The caller passes the
 * environment's two only while PROWLARR_URL sets the address (`kinopeerServer`).
 */
export async function prowlarrKey(
  store: SettingsStore,
  envKey: string | undefined,
  configXml: string | undefined,
): Promise<string | undefined> {
  return (
    store.current.prowlarrApiKey?.trim() ||
    envKey?.trim() ||
    (configXml ? (await readProwlarrApiKey(configXml))?.trim() : undefined) ||
    undefined
  )
}

/** qBittorrent's address the bridge calls: QBITTORRENT_URL, else the one saved from the app. */
export function qbittorrentAddress(store: SettingsStore, envUrl: string | undefined): string | undefined {
  return baseOf(envUrl) ?? baseOf(store.current.qbittorrentUrl)
}

/** Prowlarr's address the bridge calls: PROWLARR_URL, else the one saved from the app. */
export function prowlarrAddress(store: SettingsStore, envUrl: string | undefined): string | undefined {
  return baseOf(envUrl) ?? baseOf(store.current.prowlarrUrl)
}

/**
 * The qBittorrent login the bridge uses: the saved one, else the environment's, which the caller
 * passes only while QBITTORRENT_URL sets the address (`kinopeerServer`).
 */
export function qbittorrentCredentials(
  store: SettingsStore,
  env: Partial<QbittorrentCredentials> | undefined,
): QbittorrentCredentials | undefined {
  const saved = store.current
  if (saved.qbittorrentUsername?.trim()) {
    return { username: saved.qbittorrentUsername.trim(), password: saved.qbittorrentPassword ?? '' }
  }
  if (env?.username?.trim()) return { username: env.username.trim(), password: env.password ?? '' }
  return undefined
}

const PREFIX = '/api/settings'
const MAX_BODY_BYTES = 16 * 1024

/** A refusal; what `more` leaves undefined isn't sent. */
function fail(response: ServerResponse, status: number, error: SettingsErrorBody['error'], more: Omit<SettingsErrorBody, 'error'> = {}): void {
  sendJson(response, status, { error, ...more } satisfies SettingsErrorBody)
}

/**
 * For an address on localhost that didn't answer as the service while Kinopeer runs in a
 * container: that localhost leads into the container, and the host's address may be the one (#509).
 */
async function localhostHint(config: SettingsConfig, base: string): Promise<SettingsErrorBody['container']> {
  if (!config.container || !isLoopback(new URL(base).hostname)) return undefined
  // A hint that can't be had is no reason to answer otherwise.
  const host = await config.container.hostAddress().catch(() => undefined)
  return host ? { hostAddress: atHost(base, host) } : {}
}

/**
 * How long qBittorrent or Prowlarr may take to answer the check of an address, a login or a key: past
 * undici's 10 seconds to connect, for a service that takes the connection and never answers, which
 * would otherwise hold the form for undici's 5 minutes.
 */
export const ADDRESS_CHECK_TIMEOUT_MS = 15_000

function status(saved: string | undefined, env: string | undefined): SecretStatus {
  const source = saved?.trim() ? 'saved' : env?.trim() ? 'env' : null
  return { configured: source !== null, source }
}

function addressStatus(saved: string | undefined, env: string | undefined): AddressStatus {
  if (baseOf(env)) return { source: 'env' }
  const url = baseOf(saved)
  return url ? { source: 'saved', url } : { source: null }
}

/**
 * Why an address sent with a save is refused: the environment sets it, or Kinopeer's own login is
 * off, so nothing tells who sent it; undefined when it may be saved.
 */
function addressRefusal(config: SettingsConfig, env: string | undefined): 'env-address' | 'auth-off' | undefined {
  if (baseOf(env)) return 'env-address'
  if (!config.auth?.().enabled) return 'auth-off'
  return undefined
}

/**
 * The address a save checks against: the one sent (an `invalid-address` refusal when it isn't one,
 * or one of addressRefusal's), else the service's current one.
 */
function addressToCheck(
  config: SettingsConfig,
  sent: unknown,
  env: string | undefined,
  current: string | undefined,
): { base: string | undefined; sent: boolean } | { refusal: 'env-address' | 'auth-off' | 'invalid-address' } {
  if (sent === undefined) return { base: current, sent: false }
  const refusal = addressRefusal(config, env)
  if (refusal) return { refusal }
  const base = parseAddress(sent)
  return base ? { base, sent: true } : { refusal: 'invalid-address' }
}

/** What serves TMDB without a saved key: TMDB_API_KEY, else Kinopeer's key behind its proxy. */
function tmdbFallback(config: SettingsConfig): TmdbFallback | null {
  return config.envTmdbApiKey?.trim() ? 'env' : config.tmdbProxy ? 'shared' : null
}

/** Kinopeer's key counts as a key, so onboarding doesn't ask for one; the user's own still wins. */
function tmdbStatus(saved: string | undefined, config: SettingsConfig): ServerSettings['tmdb'] {
  const fallback = tmdbFallback(config)
  const source = saved?.trim() ? 'saved' : fallback
  return { configured: source !== null, source, fallback }
}

/** The server's own Prowlarr key: a key in config.xml counts as its configuration, like the variable. */
async function serverProwlarrKey(config: SettingsConfig): Promise<string | undefined> {
  return (
    config.envProwlarrApiKey?.trim() ||
    (config.prowlarrConfigXml ? (await readProwlarrApiKey(config.prowlarrConfigXml))?.trim() : undefined) ||
    undefined
  )
}

async function snapshot(stored: StoredSettings, config: SettingsConfig): Promise<ServerSettings> {
  // Reads config.xml on every GET (a small local file): the answer says whether the server has a
  // key of its own, which decides whether a saved key can be forgotten.
  const envProwlarr = await serverProwlarrKey(config)
  return {
    tmdb: tmdbStatus(stored.tmdbApiKey, config),
    prowlarr: {
      ...status(stored.prowlarrApiKey, envProwlarr),
      serverKey: Boolean(envProwlarr),
      address: addressStatus(stored.prowlarrUrl, config.envProwlarrUrl),
    },
    qbittorrent: {
      ...status(stored.qbittorrentUsername, config.envQbittorrent?.username),
      address: addressStatus(stored.qbittorrentUrl, config.envQbittorrentUrl),
      // For the password form, offered only behind Kinopeer's login; as saved, and none for a
      // username of spaces, which is no login (`status`).
      ...(config.auth?.().enabled && stored.qbittorrentUsername?.trim() && { username: stored.qbittorrentUsername }),
    },
    downloads: stored.downloads ?? null,
    auth: config.auth?.() ?? { enabled: false },
    telegram: {
      bot: stored.telegram?.bot ?? null,
      chat: stored.telegram?.chat ? { name: stored.telegram.chat.name, type: stored.telegram.chat.type } : null,
      refused: stored.telegram?.refused ?? null,
    },
    push: { devices: config.pushDevices?.() ?? 0 },
    liveActivity: { device: stored.liveActivity?.device ?? null, refused: stored.liveActivity?.refused ?? null },
    notifications: config.notifications?.() ?? false,
    ...(config.incoming && { incoming: config.incoming }),
    // Not while settings.json can't be read: a switch saved off would read as on (#641).
    ...(!config.store.unreadable && { telemetry: telemetryStatus(stored.telemetry, config.envTelemetry, stored.installId, stored.telemetryNoticed, stored.telemetryDismissed) }),
    // Not while settings.json can't be read either: a switch saved off would read as on, and the check doesn't run.
    ...(config.updates && !config.store.unreadable && { updates: updateStatus(stored.updateCheck, config.updates) }),
    // Not while settings.json can't be read: the saved ones would read as none, and no change can be saved.
    ...(config.hosts && !config.store.unreadable && { allowedHosts: allowedHostsStatus(stored, config.hosts) }),
  }
}

/** The allowed addresses as Settings shows them (#745). */
function allowedHostsStatus(stored: StoredSettings, hosts: NonNullable<SettingsConfig['hosts']>): AllowedHostsStatus {
  const saved = savedHosts(stored.allowedHosts)
  const allowed = mergeAllowed(hosts.env, savedAllowed(saved))
  return {
    any: hosts.env.any,
    env: [...hosts.env.names, ...hosts.env.domains],
    saved,
    // A name allowed since it was refused, from Settings or another device, isn't offered again.
    refused: hosts.refused.list().filter((refused) => refusedHost({ host: refused.name }, allowed) !== undefined),
  }
}

/** The answer of GET /api/settings, for routes elsewhere that answer with it (server/push.ts). */
export async function serverSettings(config: SettingsConfig): Promise<ServerSettings> {
  return snapshot(await config.store.load(), config)
}

async function save(config: SettingsConfig, response: ServerResponse, saving: Promise<StoredSettings>) {
  try {
    const stored = await saving
    sendJson(response, 200, await snapshot(stored, config))
  } catch {
    console.warn('[kinopeer] could not write settings.json; is the data directory writable?')
    fail(response, 500, 'storage')
  }
}

async function saveTmdbKey(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  const signal = AbortSignal.any([abandoned(response), AbortSignal.timeout(config.tmdbTimeoutMs ?? TMDB_TIMEOUT_MS)])
  let body: unknown
  try {
    body = await readJson(request, MAX_BODY_BYTES)
  } catch {
    return fail(response, 400, 'bad-request')
  }
  const apiKey = (body as Partial<TmdbKeyBody> | null)?.apiKey
  if (typeof apiKey !== 'string' || !apiKey.trim() || /\s/.test(apiKey.trim())) return fail(response, 400, 'bad-request')

  let valid: boolean
  try {
    valid = await checkTmdbKey(apiKey.trim(), config.tmdbApiBase, signal)
  } catch {
    return fail(response, 502, 'unreachable')
  }
  if (!valid) return fail(response, 422, 'invalid-key')
  await save(config, response, config.store.update({ tmdbApiKey: apiKey.trim() }))
}

/** Forgets the saved key, only when something else would serve TMDB, so Kinopeer is never left without it. */
async function forgetTmdbKey(config: SettingsConfig, _request: IncomingMessage, response: ServerResponse) {
  if (!tmdbFallback(config)) return fail(response, 409, 'no-server-key')
  await save(config, response, config.store.update({ tmdbApiKey: undefined }))
}

/** A service's check: given up when the browser goes, or after `checkTimeoutMs`. Taken before the first await. */
function checkSignal(config: SettingsConfig, response: ServerResponse): AbortSignal {
  return AbortSignal.any([abandoned(response), AbortSignal.timeout(config.checkTimeoutMs ?? ADDRESS_CHECK_TIMEOUT_MS)])
}

async function saveProwlarrKey(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  const signal = checkSignal(config, response)
  let body: Partial<ProwlarrKeyBody> | null
  try {
    body = (await readJson(request, MAX_BODY_BYTES)) as Partial<ProwlarrKeyBody> | null
  } catch {
    return fail(response, 400, 'bad-request')
  }
  const apiKey = body?.apiKey
  if (typeof apiKey !== 'string' || !apiKey.trim() || /\s/.test(apiKey.trim())) return fail(response, 400, 'bad-request')
  const address = addressToCheck(config, body?.url, config.envProwlarrUrl, prowlarrAddress(config.store, config.envProwlarrUrl))
  if ('refusal' in address) return fail(response, address.refusal === 'invalid-address' ? 400 : 409, address.refusal)
  const base = address.base
  if (!base) return fail(response, 503, 'not-configured')

  let result: Awaited<ReturnType<typeof checkProwlarrKey>>
  try {
    result = await checkProwlarrKey(base, apiKey.trim(), signal)
  } catch (error) {
    return fail(response, 502, 'unreachable', { failure: connectionFailure(error), container: await localhostHint(config, base) })
  }
  if (result === 'invalid') return fail(response, 422, 'invalid-key')
  if (result === 'not-prowlarr') return fail(response, 502, 'not-prowlarr', { container: await localhostHint(config, base) })
  await save(config, response, config.store.update({ prowlarrApiKey: apiKey.trim(), ...(address.sent && { prowlarrUrl: base }) }))
}

/** Forgets the saved key, only when the server has one of its own to fall back on. */
async function forgetProwlarrKey(config: SettingsConfig, _request: IncomingMessage, response: ServerResponse) {
  if (!(await serverProwlarrKey(config))) return fail(response, 409, 'no-server-key')
  await save(config, response, config.store.update({ prowlarrApiKey: undefined }))
}

async function saveQbittorrentLogin(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  // The browser's own attempt, not the shared session's login, so it's given up with the browser.
  const signal = checkSignal(config, response)
  let body: Partial<QbittorrentLoginBody> | null
  try {
    body = (await readJson(request, MAX_BODY_BYTES)) as Partial<QbittorrentLoginBody> | null
  } catch {
    return fail(response, 400, 'bad-request')
  }
  const { username, password } = body ?? {}
  if (typeof username !== 'string' || typeof password !== 'string') return fail(response, 400, 'bad-request')
  const address = addressToCheck(config, body?.url, config.envQbittorrentUrl, qbittorrentAddress(config.store, config.envQbittorrentUrl))
  if ('refusal' in address) return fail(response, address.refusal === 'invalid-address' ? 400 : 409, address.refusal)
  const base = address.base
  if (!base) return fail(response, 503, 'not-configured')
  // No username is no login: qBittorrent's auth bypass lets the server in, or it asks for one.
  const user = username.trim()
  const credentials = user ? { username: user, password } : undefined

  let result: Awaited<ReturnType<typeof checkQbittorrent>>
  try {
    result = await checkQbittorrent(base, credentials, signal)
  } catch (error) {
    return fail(response, 502, 'unreachable', { failure: connectionFailure(error), container: await localhostHint(config, base) })
  }
  if (result === 'invalid') {
    // No login means the auth bypass was to let Kinopeer in: say where qBittorrent sees it come from.
    const source = !credentials && config.container ? await config.container.sourceFor(new URL(base).hostname).catch(() => undefined) : undefined
    return fail(response, 422, 'invalid-credentials', { source })
  }
  if (result === 'banned') return fail(response, 429, 'banned')
  if (result === 'not-qbittorrent') return fail(response, 502, 'not-qbittorrent', { container: await localhostHint(config, base) })
  if (result === 'host-refused') return fail(response, 502, 'host-refused')
  await save(
    config,
    response,
    config.store.update({
      qbittorrentUsername: credentials?.username,
      qbittorrentPassword: credentials?.password,
      ...(address.sent && { qbittorrentUrl: base }),
    }),
  )
}

/**
 * The shortest password qBittorrent 5.2 and later take for its Web UI (`web_ui_password` in
 * `AppController::setPreferencesAction`, counted in UTF-16 units as a QString is, so as JavaScript's
 * `length`): 4.6 to 5.1 take any, the empty one too, so Kinopeer holds every version to it.
 * `MIN_QBITTORRENT_PASSWORD_LENGTH` in src/api/settings/types.ts.
 */
export const MIN_QBITTORRENT_PASSWORD_LENGTH = 6

/** The saved login a change of qBittorrent's password was checked against, as `settings.json` has it. */
type SavedQbittorrentLogin = Pick<StoredSettings, 'qbittorrentUsername' | 'qbittorrentPassword' | 'qbittorrentUrl'>

/** Whether two secrets are the same, in a time that doesn't tell how much of them matched. */
function sameSecret(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(a), digest(b))
}

/**
 * The changes of qBittorrent's password on their way, by the store they save to: one at a time, so
 * a second sent meanwhile is checked against the password the first saved, and qBittorrent and
 * `settings.json` never keep different ones.
 */
const passwordChanges = new WeakMap<SettingsStore, Promise<void>>()

async function setQbittorrentPassword(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  const body = await jsonBody<QbittorrentPasswordBody>(request, response)
  if (!body) return
  const { current, password } = body
  if (typeof current !== 'string' || typeof password !== 'string') return fail(response, 400, 'bad-request')
  // Refusals that read nothing of the saved login answer at once, not behind a change on its way.
  // As an address: with the login off, nothing tells who sent it.
  if (!config.auth?.().enabled) return fail(response, 409, 'auth-off')
  if (password.length < MIN_QBITTORRENT_PASSWORD_LENGTH) return fail(response, 400, 'too-short')
  if (!config.qbittorrentPassword) return fail(response, 503, 'not-configured')
  const { post, throttle } = config.qbittorrentPassword
  const turn = (passwordChanges.get(config.store) ?? Promise.resolve()).then(() => changeQbittorrentPassword(config, post, throttle, request, response, current, password))
  passwordChanges.set(config.store, turn.catch(() => {}))
  return turn
}

async function changeQbittorrentPassword(
  config: SettingsConfig,
  post: QbittorrentBridge['post'],
  throttle: LoginThrottle,
  request: IncomingMessage,
  response: ServerResponse,
  current: string,
  password: string,
) {
  // Only a login the app saved, which it can save again: the environment's would then be wrong.
  const { qbittorrentUsername, qbittorrentPassword, qbittorrentUrl } = config.store.current
  const login: SavedQbittorrentLogin = { qbittorrentUsername, qbittorrentPassword, qbittorrentUrl }
  if (!qbittorrentUsername?.trim()) return fail(response, 409, 'no-saved-login')
  // The current password, which a session of Kinopeer's alone doesn't know: one taken from a browser
  // can't set a password it knows, and the route can't be used to guess the saved one.
  const key = clientKey(request.socket.remoteAddress)
  const wait = throttle.retryAfter(key)
  if (wait > 0) return fail(response, 429, 'throttled', { retryAfterMs: wait })
  throttle.attempt(key)
  if (!sameSecret(current, qbittorrentPassword ?? '')) {
    const next = throttle.retryAfter(key)
    return fail(response, 422, 'invalid-password', { retryAfterMs: next > 0 ? next : undefined })
  }
  throttle.succeeded(key)

  let answer: Response
  try {
    // Not given up when the browser leaves: qBittorrent may take it all the same, and the login
    // saved below must follow it.
    answer = await post('/api/v2/app/setPreferences', new URLSearchParams({ json: JSON.stringify({ web_ui_password: password }) }))
  } catch (error) {
    return fail(response, 502, 'unreachable', { failure: connectionFailure(error) })
  }
  await answer.body?.cancel()
  // Its session lost and the saved login refused on the way: the app asks for a login.
  if (answer.status === 403) return fail(response, 409, 'login-rejected')
  if (!answer.ok) return fail(response, 502, 'not-taken')
  let written: boolean
  try {
    written = await config.store.updateQbittorrentPassword(login, password)
  } catch {
    console.warn('[kinopeer] qBittorrent took the new password, but settings.json could not be written; is the data directory writable?')
    return fail(response, 500, 'not-kept')
  }
  // Another login saved meanwhile stands, though qBittorrent's password changed, as does another
  // change's: the app asks for a login.
  if (!written) return fail(response, 500, 'not-kept')
  sendJson(response, 200, await snapshot(config.store.current, config))
}

/** The bot's id, the part of its token before the colon, the same for a token @BotFather renews. */
const botId = (token: string) => token.split(':', 1)[0]

/**
 * A route's JSON body, `null` read as `{}`, or undefined once it has answered 400 for a body it
 * can't read: one that isn't JSON, or JSON that isn't an object (`false`, `0`, `""`, #748, or an array).
 */
async function jsonBody<T>(request: IncomingMessage, response: ServerResponse): Promise<Partial<T> | undefined> {
  const body = await readJson(request, MAX_BODY_BYTES).catch(() => undefined)
  if (body === null) return {}
  if (typeof body === 'object' && !Array.isArray(body)) return body as Partial<T>
  fail(response, 400, 'bad-request')
  return undefined
}

async function saveTelegramToken(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  const body = await jsonBody<TelegramTokenBody>(request, response)
  if (!body) return
  const token = typeof body.token === 'string' ? body.token.trim() : ''
  if (!isBotToken(token)) return fail(response, 400, 'bad-request')

  let bot: string | undefined
  try {
    bot = await botName(token, { ...config.telegram, signal: abandoned(response) })
  } catch {
    return fail(response, 502, 'unreachable')
  }
  if (bot === undefined) return fail(response, 422, 'invalid-key')
  // A renewed token of the same bot keeps its chat, and a refusal of that chat, which a new token doesn't
  // unblock (a refused token it answers); another bot starts over, since its chat is another.
  const saving = config.store.updateTelegram((current) => {
    const same = current && botId(current.token) === botId(token)
    if (!same) return { token, bot }
    return { token, bot, chat: current.chat, language: current.language, ...(current.refused === 'chat' ? { refused: 'chat' as const } : {}) }
  })
  await save(config, response, saving)
}

/** The saved token, or a 409 when there's none yet. */
function savedToken(config: SettingsConfig, response: ServerResponse): string | undefined {
  const token = config.store.current.telegram?.token
  if (!token) fail(response, 409, 'not-configured')
  return token
}

async function findTelegramChat(config: SettingsConfig, _request: IncomingMessage, response: ServerResponse) {
  const token = savedToken(config, response)
  if (!token) return
  let chats: Awaited<ReturnType<typeof startedChats>>
  try {
    chats = await startedChats(token, { ...config.telegram, signal: abandoned(response) })
  } catch {
    return fail(response, 502, 'unreachable')
  }
  if (chats === 'rejected') return fail(response, 422, 'token-rejected')
  if (chats === 'conflict') return fail(response, 409, 'bot-in-use')
  if (chats.length === 0) return fail(response, 404, 'no-chat')
  sendJson(response, 200, chats[0] satisfies TelegramFoundChat)
}

/**
 * Saves the chat the user saw and chose, checked against the chats that sent /start, so a chat id
 * the bot can't write to is never saved, and its name and kind are Telegram's.
 */
async function saveTelegramChat(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  const body = await jsonBody<TelegramChatBody>(request, response)
  if (!body) return
  const { id, language } = body
  if (!Number.isSafeInteger(id) || !isNotifyLanguage(language)) return fail(response, 400, 'bad-request')
  const token = savedToken(config, response)
  if (!token) return
  let chats: Awaited<ReturnType<typeof startedChats>>
  try {
    chats = await startedChats(token, { ...config.telegram, signal: abandoned(response) })
  } catch {
    return fail(response, 502, 'unreachable')
  }
  if (chats === 'rejected') return fail(response, 422, 'token-rejected')
  if (chats === 'conflict') return fail(response, 409, 'bot-in-use')
  const chat = chats.find((found) => found.id === id)
  if (!chat) return fail(response, 404, 'no-chat')
  // Saved only while the token it was found with is still the bot's.
  const saving = config.store.updateTelegram((current) =>
    current?.token === token ? { token, bot: current.bot, chat, language } : current,
  )
  await save(config, response, saving)
}

/**
 * Which of the two Telegram refused when it didn't take a message: the token when it no longer
 * knows it, else the chat. Rejects when it doesn't answer.
 */
export async function refusedPart(token: string, options: TelegramOptions = {}): Promise<'token' | 'chat'> {
  return (await botName(token, options)) === undefined ? 'token' : 'chat'
}

async function testTelegram(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  const body = await jsonBody<TelegramTestBody>(request, response)
  if (!body) return
  if (!isNotifyLanguage(body.language)) return fail(response, 400, 'bad-request')
  const telegram = config.store.current.telegram
  if (!telegram?.token || !telegram.chat) return fail(response, 409, 'not-configured')
  const options = { ...config.telegram, signal: abandoned(response) }
  let refused: 'token' | 'chat' | undefined
  try {
    const sent = await sendMessage(telegram.token, telegram.chat.id, notifyText(body.language, 'test'), options)
    if (sent === 'rejected') refused = await refusedPart(telegram.token, options)
  } catch {
    return fail(response, 502, 'unreachable')
  }
  // What Telegram answered now replaces what it answered a notification, for the same bot and chat.
  const saving = config.store.updateTelegram((current) =>
    current?.token === telegram.token && current.chat?.id === telegram.chat?.id && current.refused !== refused
      ? { ...current, refused }
      : current,
  )
  if (!refused) return save(config, response, saving)
  await saving.catch(() => {})
  fail(response, 422, refused === 'token' ? 'token-rejected' : 'chat-rejected')
}

async function checkTelegram(config: SettingsConfig, _request: IncomingMessage, response: ServerResponse) {
  const token = savedToken(config, response)
  if (!token) return
  let bot: string | undefined
  try {
    bot = await botName(token, { ...config.telegram, signal: abandoned(response) })
  } catch {
    return fail(response, 502, 'unreachable')
  }
  if (bot === undefined) return fail(response, 422, 'token-rejected')
  sendJson(response, 200, { bot } satisfies TelegramCheck)
}

async function forgetTelegram(config: SettingsConfig, _request: IncomingMessage, response: ServerResponse) {
  await save(config, response, config.store.updateTelegram(() => undefined))
}

/** How long the test Live Activity stays on the Lock Screen, in seconds. */
export const TEST_ACTIVITY_KEEP_S = 60

/**
 * Saves what `change` makes of the device and answers, then ends the activities started on the device
 * saved before when it's no longer the one saved: after the save, so one starting meanwhile sees the
 * device gone and ends itself (server/liveActivityChannel.ts).
 */
async function saveDevice(
  config: SettingsConfig,
  response: ServerResponse,
  change: (current: StoredLiveActivity | undefined) => StoredLiveActivity | undefined,
) {
  const before = config.store.current.liveActivity
  const saving = config.store.updateLiveActivity(change)
  await save(config, response, saving)
  const after = await saving.catch(() => undefined)
  const now = after?.liveActivity
  if (!after || !before || (now?.device === before.device && now.token === before.token)) return
  await config.liveActivities?.endAll().catch(() => console.warn('[kinopeer] could not end the Live Activities'))
}

async function saveLiveActivity(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  const body = await jsonBody<LiveActivityBody>(request, response)
  if (!body) return
  const device = typeof body.device === 'string' ? body.device.trim() : ''
  const token = typeof body.token === 'string' ? body.token.trim() : ''
  const { language } = body
  if (!isNotifyAppCredential(device) || !isNotifyAppCredential(token) || !isNotifyLanguage(language)) {
    return fail(response, 400, 'bad-request')
  }
  let checked: Awaited<ReturnType<typeof checkDevice>>
  try {
    checked = await checkDevice({ id: device, token }, { ...config.notifyApp, signal: abandoned(response) })
  } catch {
    return fail(response, 502, 'unreachable')
  }
  if (checked === 'token') return fail(response, 422, 'invalid-key')
  // Another device, or a new token, starts afresh: the old one's activities end. Notify! knows the
  // token now, so only a refusal of the device stands.
  await saveDevice(config, response, (current) =>
    current?.device === device && current.token === token && current.refused === 'device' ? { device, token, language, refused: 'device' } : { device, token, language },
  )
}

/**
 * Starts a Live Activity on the device and ends it at once, so the user sees one for
 * TEST_ACTIVITY_KEEP_S; what Notify! answered replaces what it answered the downloads' activities.
 */
async function testLiveActivity(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  const body = await jsonBody<LiveActivityTestBody>(request, response)
  if (!body) return
  const stored = config.store.current.liveActivity
  if (!stored) return fail(response, 409, 'not-configured')
  const language = isNotifyLanguage(body.language) ? body.language : stored.language
  const device = { id: stored.device, token: stored.token }
  // Not given up with the browser: a tile Notify! started for an answer no one read would stay up to 8 hours.
  const options = { ...config.notifyApp }
  let started: Awaited<ReturnType<typeof startActivity>>
  try {
    started = await startActivity(device, { title: 'Kinopeer', body: notifyText(language, 'activityTest'), symbol: 'checkmark.circle.fill', tint: ACTIVITY_TINT }, options)
  } catch (error) {
    if (error instanceof NotifyAppUnavailable && error.heldByApple && error.retryAfterMs !== undefined) {
      return fail(response, 429, 'rate-limited', { retryAfterMs: error.retryAfterMs })
    }
    return fail(response, 502, 'unreachable')
  }
  const refused = typeof started === 'string' ? started : undefined
  if (typeof started !== 'string') {
    // The device shows them again: the downloads' activities needn't wait out a refusal's retry.
    config.liveActivities?.liftWait()
    // Shown: an end Notify! doesn't take leaves it until Apple ends it, which a Test pressed again doesn't help.
    await endActivity(device, started.activityId, {}, TEST_ACTIVITY_KEEP_S, options).then(
      (ended) => ended === 'ended' || console.warn(`[kinopeer] Notify! refused to end the test Live Activity: the ${ended}`),
      () => console.warn('[kinopeer] Notify! didn’t end the test Live Activity'),
    )
  }
  const saving = config.store.updateLiveActivity((current) =>
    current?.device === stored.device && current.token === stored.token && current.refused !== refused ? { ...current, refused } : current,
  )
  if (!refused) return save(config, response, saving)
  await saving.catch(() => {})
  fail(response, 422, refused === 'token' ? 'token-rejected' : 'device-rejected')
}

async function forgetLiveActivity(config: SettingsConfig, _request: IncomingMessage, response: ServerResponse) {
  await saveDevice(config, response, () => undefined)
}

const MAX_CATEGORY_LENGTH = 256

type BooleanDefault = { [K in keyof DownloadDefaults]: DownloadDefaults[K] extends boolean ? K : never }[keyof DownloadDefaults]

/** The on/off defaults: a Record, so a boolean added to DownloadDefaults fails typecheck until it's here. */
const BOOLEAN_DEFAULTS: Record<BooleanDefault, true> = { startPaused: true, sequential: true, firstLastPieces: true, notify: true, mediaNames: true, tmdbIds: true }

const isBooleanDefault = (key: string): key is BooleanDefault => Object.hasOwn(BOOLEAN_DEFAULTS, key)

/** The changes in a PATCH body, or undefined when it holds anything but known, well-typed fields. */
function downloadChanges(body: unknown): DownloadDefaultsBody | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined
  const changes: DownloadDefaultsBody = {}
  for (const [key, value] of Object.entries(body)) {
    if (key === 'movieCategory' || key === 'tvCategory') {
      if (value !== null && (typeof value !== 'string' || !value.trim() || value.length > MAX_CATEGORY_LENGTH)) {
        return undefined
      }
      changes[key] = value
    } else if (isBooleanDefault(key)) {
      if (typeof value !== 'boolean') return undefined
      changes[key] = value
    } else {
      return undefined
    }
  }
  return changes
}

async function saveDownloadDefaults(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  let body: unknown
  try {
    body = await readJson(request, MAX_BODY_BYTES)
  } catch {
    return fail(response, 400, 'bad-request')
  }
  const changes = downloadChanges(body)
  if (!changes) return fail(response, 400, 'bad-request')
  await save(config, response, config.store.updateDownloads(changes))
}

async function saveTelemetry(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  let body: unknown
  try {
    body = await readJson(request, MAX_BODY_BYTES)
  } catch {
    return fail(response, 400, 'bad-request')
  }
  const changes = telemetryChanges(body)
  if (!changes) return fail(response, 400, 'bad-request')
  // The environment's switch wins anyway: a change saved under it would wake up once the variable goes.
  if (TELEMETRY_KINDS.some((kind) => kind in changes && config.envTelemetry?.[kind] !== undefined)) return fail(response, 409, 'env-telemetry')
  await save(config, response, config.store.updateTelemetry(changes))
}

/** Turns the update check on or off (#715), where the server checks for updates at all. */
async function saveUpdateCheck(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  if (!config.updates) return fail(response, 404, 'not-found')
  // A body that isn't JSON, or is too large, is refused below as one without the switch.
  const body = await readJson(request, MAX_BODY_BYTES).catch(() => undefined)
  const check = (body as Partial<UpdateCheckBody> | null)?.check
  if (typeof check !== 'boolean' || Object.keys(body as object).length !== 1) return fail(response, 400, 'bad-request')
  // As for the telemetry switches: a change saved under the variable would wake up once it goes.
  if (config.updates.env !== undefined) return fail(response, 409, 'env-update-check')
  // A write would replace a settings.json the server couldn't read, and what was in it with it.
  await config.store.load()
  if (config.store.unreadable) return fail(response, 409, 'unreadable')
  await save(config, response, config.store.update({ updateCheck: check }))
}

/** Forgets the install ID for a new random one (#642), so what's sent from now on can't be tied to what was sent before. */
async function forgetInstallId(config: SettingsConfig, _request: IncomingMessage, response: ServerResponse) {
  // The write would replace a file it couldn't read, with every key and login in it, and the switches
  // saved off would read as on; Settings offers no reset then.
  await config.store.load()
  if (config.store.unreadable) return fail(response, 409, 'unreadable')
  await save(config, response, config.store.newInstallId())
}

/** Keeps that the install was told about telemetry, so the senders may start. */
async function noticeTelemetry(config: SettingsConfig, _request: IncomingMessage, response: ServerResponse) {
  await keepTelemetryMark(config, response, () => config.store.noticeTelemetry())
}

/** Keeps that Downloads' sheet about telemetry was dismissed, so it goes for every browser, and that the install was told. */
async function dismissTelemetry(config: SettingsConfig, _request: IncomingMessage, response: ServerResponse) {
  await keepTelemetryMark(config, response, () => config.store.dismissTelemetry())
}

async function keepTelemetryMark(config: SettingsConfig, response: ServerResponse, keep: () => Promise<StoredSettings>) {
  // As for the install ID's reset: the write would replace a file it couldn't read, the switches saved
  // off reading as on, and the connect screen, which a lost login brings up, sends it unasked.
  await config.store.load()
  if (config.store.unreadable) return fail(response, 409, 'unreadable')
  await save(config, response, keep())
}

/**
 * Adds an entry to the allowed addresses or removes one (#745). The route is behind the host check,
 * so only a page at an address already allowed reaches it, and behind Kinopeer's own login when it's
 * on; a rebound page gets the check's 403 before it.
 */
async function changeAllowedHosts(config: SettingsConfig, request: IncomingMessage, response: ServerResponse) {
  if (!config.hosts) return fail(response, 404, 'not-found')
  const body = await jsonBody<AllowedHostsBody & { add: unknown; remove: unknown }>(request, response)
  if (!body) return
  const keys = Object.keys(body)
  const value = keys.length === 1 && (keys[0] === 'add' || keys[0] === 'remove') ? body[keys[0]] : undefined
  if (typeof value !== 'string') return fail(response, 400, 'bad-request')
  const read = hostEntry(value)
  if ('refusal' in read) return fail(response, read.refusal === 'invalid-host' ? 400 : 422, read.refusal)
  // A write would replace a settings.json the server couldn't read, and what was in it with it.
  await config.store.load()
  if (config.store.unreadable) return fail(response, 409, 'unreadable')
  const { env } = config.hosts
  // A removal that would give the page the check's 403 from its next request on, Settings included.
  const keeps = (next: string[]) => refusedHost(request.headers, mergeAllowed(env, savedAllowed(next))) === undefined
  let stored: StoredSettings | undefined
  try {
    stored = await config.store.updateAllowedHosts('add' in body ? { add: read.entry } : { remove: read.entry }, keeps)
  } catch {
    console.warn('[kinopeer] could not write settings.json; is the data directory writable?')
    return fail(response, 500, 'storage')
  }
  if (!stored) return fail(response, 409, 'in-use')
  sendJson(response, 200, await snapshot(stored, config))
}

type Handler = (config: SettingsConfig, request: IncomingMessage, response: ServerResponse) => Promise<void>

/**
 * Find (#511): where `service` answers, for a form to offer. Refused where an address can't be
 * saved from the app (`addressRefusal`), since the server would otherwise call addresses for
 * anyone. Outside a container the service may be on this machine; inside one, at the host. This
 * machine is tried by its address, not as `localhost`: a name's lookup waits behind the usual names',
 * and a resolver slow to say they don't exist would use up its time limit (#820).
 */
function findAddresses(service: FindService): Handler {
  return async (config, _request, response) => {
    const refusal = addressRefusal(config, service === 'qbittorrent' ? config.envQbittorrentUrl : config.envProwlarrUrl)
    if (refusal) return fail(response, 409, refusal)
    // Before the host's lookup, which may take its 2 s: a browser that leaves meanwhile stops it all.
    const signal = abandoned(response)
    const host = await config.container?.hostAddress().catch(() => undefined)
    const near = config.container ? ['host.docker.internal', ...(host ? [host] : [])] : ['127.0.0.1']
    const addresses = await findService(service, near, signal, { system: config.find?.system, ports: config.find?.ports?.[service] })
    sendJson(response, 200, { addresses } satisfies FoundAddresses)
  }
}

/** The routes under /api/settings by method and path; a route that takes a body takes only JSON. */
const ROUTES: Record<string, Handler> = {
  [`PUT ${PREFIX}/tmdb`]: saveTmdbKey,
  [`DELETE ${PREFIX}/tmdb`]: forgetTmdbKey,
  [`PUT ${PREFIX}/prowlarr`]: saveProwlarrKey,
  [`DELETE ${PREFIX}/prowlarr`]: forgetProwlarrKey,
  [`PUT ${PREFIX}/qbittorrent`]: saveQbittorrentLogin,
  [`PUT ${PREFIX}/qbittorrent/password`]: setQbittorrentPassword,
  [`POST ${PREFIX}/qbittorrent/find`]: findAddresses('qbittorrent'),
  [`POST ${PREFIX}/prowlarr/find`]: findAddresses('prowlarr'),
  [`PATCH ${PREFIX}/downloads`]: saveDownloadDefaults,
  [`PATCH ${PREFIX}/telemetry`]: saveTelemetry,
  [`DELETE ${PREFIX}/telemetry/install-id`]: forgetInstallId,
  [`PUT ${PREFIX}/telemetry/noticed`]: noticeTelemetry,
  [`PUT ${PREFIX}/telemetry/dismissed`]: dismissTelemetry,
  [`PATCH ${PREFIX}/updates`]: saveUpdateCheck,
  [`PATCH ${PREFIX}/allowed-hosts`]: changeAllowedHosts,
  [`PUT ${PREFIX}/telegram`]: saveTelegramToken,
  [`DELETE ${PREFIX}/telegram`]: forgetTelegram,
  [`GET ${PREFIX}/telegram/chat`]: findTelegramChat,
  [`PUT ${PREFIX}/telegram/chat`]: saveTelegramChat,
  [`POST ${PREFIX}/telegram/test`]: testTelegram,
  [`GET ${PREFIX}/telegram/check`]: checkTelegram,
  [`PUT ${PREFIX}/live-activity`]: saveLiveActivity,
  [`POST ${PREFIX}/live-activity/test`]: testLiveActivity,
  [`DELETE ${PREFIX}/live-activity`]: forgetLiveActivity,
}

export function settingsMiddleware(config: SettingsConfig): Middleware {
  return (request, response, next) => {
    const path = new URL(request.url ?? '/', 'http://kinopeer.local').pathname
    if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) return next()

    if (path === PREFIX && request.method === 'GET') {
      void config.store
        .load()
        .then((stored) => snapshot(stored, config))
        .then((settings) => sendJson(response, 200, settings))
      return
    }
    const key = `${request.method} ${path}`
    const handler = Object.hasOwn(ROUTES, key) ? ROUTES[key] : undefined
    if (handler) {
      // A cross-site request with a JSON body needs a CORS preflight, which never succeeds here.
      if (request.method !== 'GET' && !isJsonRequest(request)) return fail(response, 415, 'bad-request')
      handler(config, request, response).catch(() => {
        if (!response.headersSent) fail(response, 500, 'storage')
      })
      return
    }
    fail(response, 404, 'not-found')
  }
}
