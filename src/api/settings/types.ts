import type { AuthStatus } from '../auth/types.ts'
import type { ConnectionFailure } from '../connectionFailure.ts'
import type { PushStatus } from '../push/types.ts'

/** Where a secret comes from: saved from the app, or the server's environment variables. */
export type KeySource = 'saved' | 'env'

export interface SecretStatus {
  configured: boolean
  source: KeySource | null
}

/**
 * Where a service's address comes from: the server's environment (QBITTORRENT_URL, PROWLARR_URL),
 * which wins and whose value isn't sent, or saved from the app, sent in full, since it's no secret
 * and the app's form edits it.
 */
export type AddressStatus = { source: 'env' } | { source: 'saved'; url: string } | { source: null }

/** The login the server uses for qBittorrent, and qBittorrent's address. */
export interface QbittorrentStatus extends SecretStatus {
  address: AddressStatus
  /**
   * The username of a login saved from the app, which is no secret: Settings' password form files
   * qBittorrent's new password under it for the browser's password manager (#800). Sent only while
   * Kinopeer's own login is on, where that form is offered; the environment's never.
   */
  username?: string
}

export interface ProwlarrKeyStatus extends SecretStatus {
  /** Prowlarr's address. */
  address: AddressStatus
  /**
   * The server has a key of its own (PROWLARR_API_KEY or a readable config.xml), which applies once
   * a saved key is forgotten.
   */
  serverKey: boolean
}

/** Defaults for adding a release, the same on every device. */
export interface DownloadDefaults {
  /** qBittorrent category for new movie downloads; null picks one named like "Movies". */
  movieCategory: string | null
  /** The same for series ("TV Shows", "Сериалы"). */
  tvCategory: string | null
  /** New downloads start stopped. */
  startPaused: boolean
  /** New downloads fetch pieces in order. */
  sequential: boolean
  /** New downloads fetch each file's first and last pieces first. */
  firstLastPieces: boolean
  /** New downloads added through Kinopeer tell when they finish (the `kinopeer:notify` tag), while a channel is set up. */
  notify: boolean
  /** New movie downloads get their files named for a media server (`Title (Year)`); off, as most people have none. */
  mediaNames: boolean
  /** Naming for a media server adds the title's TMDB id to its folder (`Title (Year) {tmdb-ID}`). */
  tmdbIds: boolean
}

/** A TMDB key that serves calls without a saved one: TMDB_API_KEY, else Kinopeer's own. */
export type TmdbFallback = 'env' | 'shared'

/**
 * The TMDB key: 'shared' is Kinopeer's own, behind its proxy (tmdb-proxy/), used while the server
 * has no key of its own.
 */
export interface TmdbKeyStatus {
  configured: boolean
  source: KeySource | 'shared' | null
  /** What applies once a saved key is forgotten; null when nothing would, so it can't be. */
  fallback: TmdbFallback | null
}

/** What an install says of the connections peers make to qBittorrent (#799). */
export interface IncomingInstall {
  /**
   * The container engine hides where they come from (Docker Desktop, a rootless one), or may, so
   * qBittorrent may say none came with its port open.
   */
  hidden: boolean
  /** The port the package publishes from qBittorrent's container: the Compose file's, Umbrel's qBittorrent's. Null where none is known. */
  publishedPort: number | null
}

/** Answer of GET /api/settings. Secrets never leave the server, only whether they are set. */
export interface ServerSettings {
  tmdb: TmdbKeyStatus
  /** The Prowlarr API key: 'env' covers PROWLARR_API_KEY and the key in Prowlarr's config.xml. */
  prowlarr: ProwlarrKeyStatus
  /** The login the server uses for qBittorrent, and its address. */
  qbittorrent: QbittorrentStatus
  /** The download defaults saved so far; null until any is saved. */
  downloads: Partial<DownloadDefaults> | null
  /** Kinopeer's own login. Servers before 1.1 don't send it: they have none. */
  auth?: AuthStatus
  /** The Telegram bot that sends notifications. Servers before 1.1 don't send it: they have none. */
  telegram?: TelegramStatus
  /** The devices that get push notifications. Servers before 1.1 don't send it: they have none. */
  push?: PushStatus
  /** The iPhone that shows downloads as Live Activities through Notify!. Servers before 1.4 don't send it. */
  liveActivity?: LiveActivityStatus
  /**
   * Some channel is set up to send a notification when a download finishes, so the app offers the
   * per-torrent switch. Servers before 1.1 don't send it.
   */
  notifications?: boolean
  /**
   * What the install says of qBittorrent's incoming connections (#799). Not sent by servers before
   * 1.5, and the app then doesn't warn about them.
   */
  incoming?: IncomingInstall
  /** The telemetry switches (#641). Older servers don't send it, and the senders then send nothing. */
  telemetry?: TelemetryStatus
  /**
   * The update check (#715), only where Kinopeer says a new version is out: the image on its own and
   * Docker Compose, from a release build. Not sent on Umbrel, TrueNAS and Unraid, which offer updates
   * themselves, by an edge build, while the server can't read settings.json, nor by servers before 1.4.
   */
  updates?: UpdateStatus
  /**
   * The addresses Kinopeer answers at besides the ones it always does (#745). Not sent by servers
   * before 1.5, nor in the WebUI build, which has no host check of its own.
   */
  allowedHosts?: AllowedHostsStatus
}

/**
 * Settings' allowed addresses (#745): names (`kinopeer.example.com`) and domains with every name
 * under them (`.tail1234.ts.net`) the server answers at besides IP addresses, `localhost`, `.local`
 * names and the other ones it always answers at.
 */
export interface AllowedHostsStatus {
  /** `*` in KINOPEER_ALLOWED_HOSTS: the server answers at every address, so nothing here applies. */
  any: boolean
  /** KINOPEER_ALLOWED_HOSTS's names and domains, which the app can't change. */
  env: string[]
  /** The ones saved from Settings, in the order they were added. */
  saved: string[]
  /**
   * The names the server refused in the last day, newest first, with when (ms since the epoch), at
   * most five; kept in memory, so a restart forgets them. A name allowed since isn't among them.
   */
  refused: { name: string; at: number }[]
}

/** Body of PATCH /api/settings/allowed-hosts: one entry to add, or one to remove. */
export type AllowedHostsBody = { add: string } | { remove: string }

/**
 * How an install Kinopeer tells about new versions updates: the image on its own, Docker Compose, or
 * qBittorrent's Alternative WebUI, from the release's zip (#716).
 */
export type UpdateInstall = 'docker' | 'compose' | 'webui'

/** The update check, as `GET /api/settings` says it (#715). */
export interface UpdateStatus {
  /** Settings → Privacy's "Check for new versions", on by default; `KINOPEER_UPDATE_CHECK` sets it on the server. */
  check: TelemetrySwitch
  install: UpdateInstall
  /**
   * A newer release's version (`1.5.0`), parsed from its tag, which the last check that answered
   * found; null with the switch off, before a check has answered, and when none is newer.
   */
  available: string | null
}

/** Body of PATCH /api/settings/updates: the update check's switch. */
export interface UpdateCheckBody {
  check: boolean
}

/** The two telemetry switches (#641): error reports (Sentry: errors, tracing, speed) and usage statistics (PostHog). */
export type TelemetryKind = 'errors' | 'usage'

/**
 * A telemetry switch: whether it's on, and where that comes from: saved from the app, the server's
 * environment (`KINOPEER_ERROR_REPORTS`, `KINOPEER_USAGE_STATISTICS`), which wins and can't be changed
 * in the app, or neither (null), the default, on.
 */
export interface TelemetrySwitch {
  on: boolean
  source: 'saved' | 'env' | null
}

/** Both telemetry switches. */
export type TelemetrySwitches = Record<TelemetryKind, TelemetrySwitch>

/** The telemetry switches and the install ID, as `GET /api/settings` says them. */
export interface TelemetryStatus extends TelemetrySwitches {
  /**
   * The install's random ID (#642), which the senders send as PostHog's distinct ID and Sentry's
   * `user.id`, so installs can be counted apart without anything about the person. Kept in
   * settings.json, or in qBittorrent's store as the Alternative WebUI; null where it couldn't be kept.
   */
  installId: string | null
  /**
   * Whether the install has been told about telemetry: a first-run screen's line passed
   * (`TelemetryNote`) or Downloads' sheet shown (`TelemetryNotice`). Nothing is sent before
   * (`TelemetryConsent`, GDPR Art. 13 and 21(4)), and an install updated from a version without
   * telemetry hasn't been.
   */
  noticed: boolean
  /**
   * Whether Downloads' sheet about telemetry was dismissed (#679): the sheet closed, or a first-run
   * screen's line passed. Downloads shows the sheet on each visit until then; the senders don't read it.
   */
  dismissed: boolean
}

/**
 * What the senders read (src/api/settings/telemetry.ts, and `KinopeerServer.telemetry` on the
 * server): whether each kind of telemetry may be sent now (its switch on and the install told,
 * `TelemetryStatus.noticed`), and the install ID to send it with.
 */
export interface TelemetryConsent extends Record<TelemetryKind, boolean> {
  /**
   * Null where none could be kept: error reports, request traces among them, then go without one,
   * and usage statistics go with a random ID for each visit or run, kept nowhere.
   */
  installId: string | null
}

/** Body of PATCH /api/settings/telemetry: the switches to change; the other stays as it is. */
export type TelemetryBody = Partial<Record<TelemetryKind, boolean>>

/** The languages the server writes notifications in. */
export type NotifyLanguage = 'en' | 'ru'

/** What Telegram calls a chat's kind. */
export type TelegramChatType = 'private' | 'group' | 'supergroup' | 'channel'

/** A chat as Settings shows it, so the user can tell it's theirs. */
export interface TelegramChatInfo {
  name: string
  type: TelegramChatType
}

/** Answer of GET /api/settings/telegram/chat: the chat that last sent the bot /start, not saved yet. */
export interface TelegramFoundChat extends TelegramChatInfo {
  id: number
}

export interface TelegramStatus {
  /** The bot's @username, without the @, saved with its token; null without a token. */
  bot: string | null
  /** The chat messages go to; null until one is chosen. */
  chat: TelegramChatInfo | null
  /**
   * What Telegram refused the last time Kinopeer sent a notification: the token (the bot was
   * deleted or its token revoked) or the chat (the bot was blocked or removed from it); null since a
   * message went through, or since either was saved.
   */
  refused: 'token' | 'chat' | null
}

export interface LiveActivityStatus {
  /** Notify!'s device ID, saved with its token; null when no device is set up. */
  device: string | null
  /**
   * What Notify! refused the last time Kinopeer started or updated a Live Activity: the token (the
   * device ID and token don't match a device of Notify!'s) or the device (it can't show Live
   * Activities now: Notify! not opened since it was installed, Live Activities off for it, not an
   * iPhone); null since one went through, or since the device was saved.
   */
  refused: 'token' | 'device' | null
}

/** Answer of GET /api/settings/telegram/check: the bot's @username, without the @. */
export interface TelegramCheck {
  bot: string
}

/** Body of PATCH /api/settings/downloads: the defaults to change. */
export type DownloadDefaultsBody = Partial<DownloadDefaults>

/** Body of PUT /api/settings/tmdb. */
export interface TmdbKeyBody {
  apiKey: string
}

/**
 * Body of PUT /api/settings/prowlarr. `url` saves Prowlarr's address with the key, only where the
 * environment sets none and behind Kinopeer's own login.
 */
export interface ProwlarrKeyBody {
  apiKey: string
  url?: string
}

/** Body of PUT /api/settings/telegram. */
export interface TelegramTokenBody {
  token: string
}

/** Body of PUT /api/settings/telegram/chat: the chat found, and the language to write in. */
export interface TelegramChatBody {
  id: number
  language: NotifyLanguage
}

/** Body of PUT /api/settings/live-activity: Notify!'s device ID and token, and the language to write in. */
export interface LiveActivityBody {
  device: string
  token: string
  language: NotifyLanguage
}

/** Body of POST /api/settings/live-activity/test: the language its text is in, else the saved device's. */
export interface LiveActivityTestBody {
  language?: NotifyLanguage
}

/** Body of POST /api/settings/telegram/test. */
export interface TelegramTestBody {
  language: NotifyLanguage
}

/**
 * Body of PUT /api/settings/qbittorrent. An empty username is no login, for qBittorrent's auth
 * bypass. `url` saves qBittorrent's address with it, only where the environment sets none and
 * behind Kinopeer's own login.
 */
export interface QbittorrentLoginBody {
  username: string
  password: string
  url?: string
}

/**
 * `PUT /api/settings/qbittorrent/password` (#800): qBittorrent's own password set anew, checked against
 * the saved login's `current` one first.
 */
export interface QbittorrentPasswordBody {
  current: string
  password: string
}

/**
 * The shortest password qBittorrent 5.2 and later take, which Kinopeer holds every version to:
 * `MIN_QBITTORRENT_PASSWORD_LENGTH` in server/settings.ts.
 */
export const MIN_QBITTORRENT_PASSWORD_LENGTH = 6

/** What Find answers (`POST /api/settings/qbittorrent/find`, `/prowlarr/find`, #511): where the service answered. */
export interface FoundAddresses {
  addresses: string[]
}

/** Error answers of /api/settings. */
export interface SettingsErrorBody {
  error:
    | 'bad-request'
    | 'invalid-key'
    | 'invalid-credentials'
    | 'banned'
    | 'not-configured'
    | 'bot-in-use'
    | 'unreachable'
    | 'not-prowlarr'
    | 'not-qbittorrent'
    /** qBittorrent's Host header validation refused the address: its port isn't the Web UI's own (#508). */
    | 'host-refused'
    | 'invalid-address'
    | 'env-address'
    | 'auth-off'
    | 'no-server-key'
    | 'storage'
    | 'not-found'
    /** No chat sent the bot /start in the last day, or not the one chosen. */
    | 'no-chat'
    /** Telegram doesn't know the bot's token. */
    | 'token-rejected'
    /** Telegram refused to write to the chat: the bot was blocked or removed. */
    | 'chat-rejected'
    /** Notify!'s device can't show Live Activities now (`LiveActivityStatus.refused`). */
    | 'device-rejected'
    /** Apple holds back new Live Activities on the device for now; `retryAfterMs` says how long. */
    | 'rate-limited'
    /** A telemetry switch the server's environment sets, which the app can't change. */
    | 'env-telemetry'
    /** The update check's switch, which the server's environment sets (`KINOPEER_UPDATE_CHECK`). */
    | 'env-update-check'
    /** The install ID's reset while the server can't read settings.json, which it would write over (#642). */
    | 'unreadable'
    /** An allowed address (#745) that isn't one host name or domain. */
    | 'invalid-host'
    /** An allowed domain of fewer than three labels (`.lan`, `.duckdns.org`), under which others can get names. */
    | 'too-broad'
    /** An allowed address Kinopeer always answers at: an IP address, a `.local` name, a name of one label. */
    | 'always-allowed'
    /** Removing the allowed address the page itself is open at, which would lock it out. */
    | 'in-use'
    /** qBittorrent's new password (#800) is shorter than `MIN_QBITTORRENT_PASSWORD_LENGTH`. */
    | 'too-short'
    /** The current qBittorrent password sent isn't the saved login's; `retryAfterMs` once it locks. */
    | 'invalid-password'
    /** Too many wrong current passwords from this address; `retryAfterMs` says how long to wait. */
    | 'throttled'
    /** No qBittorrent login saved from the app to set the password of: the environment's, or none. */
    | 'no-saved-login'
    /** qBittorrent refused the saved login, so the server couldn't set its password. */
    | 'login-rejected'
    /** qBittorrent answered the password's change with something other than taking it. */
    | 'not-taken'
    /** qBittorrent took the new password, but the server didn't save it as its login. */
    | 'not-kept'
  /** With `rate-limited`: how long until a Live Activity can start again; with `throttled` or `invalid-password`, until the next try. */
  retryAfterMs?: number
  /** With `unreachable` from qBittorrent's or Prowlarr's check: why it didn't answer, where the server could tell (#508). */
  failure?: ConnectionFailure
  /**
   * With `unreachable`, `not-qbittorrent` or `not-prowlarr` for an address on localhost while
   * Kinopeer runs in a container, where localhost leads into the container (#509): `hostAddress` is the
   * same address at the host, when the server knows the host's.
   */
  container?: { hostAddress?: string }
  /**
   * With `invalid-credentials` for no username while Kinopeer runs in a container, qBittorrent asking
   * for a login: where it sees Kinopeer come from, for its auth bypass (#509).
   */
  source?: SourceAddress
}

/** Where qBittorrent sees Kinopeer's requests come from: its address and its network's subnet (#509). */
export interface SourceAddress {
  address: string
  /** In CIDR, as qBittorrent's bypass list takes it: `172.18.0.0/16`. */
  subnet: string
}
