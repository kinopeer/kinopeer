import type {
  AllowedHostsBody,
  DownloadDefaultsBody,
  FoundAddresses,
  LiveActivityBody,
  LiveActivityTestBody,
  NotifyLanguage,
  ProwlarrKeyBody,
  QbittorrentLoginBody,
  QbittorrentPasswordBody,
  ServerSettings,
  SettingsErrorBody,
  TelemetryBody,
  TelegramChatBody,
  TelegramCheck,
  TelegramFoundChat,
  TelegramTestBody,
  TelegramTokenBody,
  TmdbKeyBody,
  UpdateCheckBody,
} from './types'
import { knownFailure } from '../connectionFailure'
import { isContainerHint, isSourceAddress } from '../containerHints'
import { SettingsError } from './errors'
import { fetchKinopeer } from '../fetchKinopeer'
import { QbittorrentError } from '../qbittorrent/errors'
import { setWebuiPassword } from '../qbittorrent/webui'
import { connectionChecks, type Checked } from '../../logic/connectionChecks'
import { sharedRequests } from '../../logic/sharedRequests'
import { dismissTelemetryLine, holdTelemetry, takeTelemetry, telemetryDismissed, telemetryEpoch, telemetryKeptTold, telemetryStatus, telemetryTold } from './telemetryState'
import {
  findWebuiProwlarr,
  forgetWebuiTmdbKey,
  loadWebuiServerSettings,
  saveWebuiDownloadDefaults,
  saveWebuiProwlarr,
  noticeWebuiTelemetry,
  dismissWebuiTelemetry,
  resetWebuiInstallId,
  saveWebuiTelemetry,
  saveWebuiTmdbKey,
  saveWebuiUpdateCheck,
  checkWebuiUpdate,
} from './webui'

/** Settings the Kinopeer server keeps (server/settings.ts). */
export const SETTINGS_BASE = '/api/settings'

export { SettingsError, type SettingsErrorCode } from './errors'

function isJson(response: Response): boolean {
  return response.headers.get('content-type')?.includes('application/json') ?? false
}

async function errorFor(response: Response): Promise<SettingsError> {
  const body = isJson(response) ? ((await response.json().catch(() => ({}))) as Partial<SettingsErrorBody>) : {}
  return new SettingsError(response.status, body.error, knownFailure(body.failure), {
    container: isContainerHint(body.container) ? body.container : undefined,
    source: isSourceAddress(body.source) ? body.source : undefined,
    retryAfterMs: body.retryAfterMs,
  })
}

/**
 * The settings, without the secrets: the server's (`GET /api/settings`), or in the WebUI build
 * what qBittorrent keeps (./webui.ts), in the same shape. Each call below that the WebUI build makes
 * goes there in that build, read with each call so a test can stub `__WEBUI__`; in a build it's a
 * literal, so the other way is dropped from its bundle.
 */
export async function getServerSettings(signal?: AbortSignal): Promise<ServerSettings> {
  const asked = telemetryEpoch()
  const settings = await loadServerSettings(signal)
  // The senders of telemetry learn the switches from this answer alone (./telemetryState.ts), and
  // only when no telemetry save was on its way or settled since it was asked.
  takeTelemetry(settings.telemetry, asked)
  return settings
}

async function loadServerSettings(signal?: AbortSignal): Promise<ServerSettings> {
  if (__WEBUI__) return loadWebuiServerSettings(signal)
  const response = await fetchKinopeer(SETTINGS_BASE, { signal })
  // No JSON: a server without /api/settings (the SPA fallback answered).
  if (!response.ok || !isJson(response)) throw await errorFor(response)
  return (await response.json()) as ServerSettings
}

/**
 * The key the server's settings are shared under on the page (`sharedRequests`). Every change the
 * app saves answers with the new settings, which replace the kept answer.
 */
export const SERVER_SETTINGS_KEY = 'api|settings'

/**
 * How long the page takes the server's settings it has instead of asking again: a minute, so the
 * download defaults, onboarding's TMDB key step and Settings opened as the app opens, or a tab away,
 * share one answer, while Settings opened later shows what the server has then (a key changed from
 * another device).
 */
export const SERVER_SETTINGS_FRESH_MS = 60_000

/** Keeps a save's answer as the page's settings, so no one reads the settings from before it. */
function saved(settings: ServerSettings): ServerSettings {
  sharedRequests.set(SERVER_SETTINGS_KEY, settings)
  return settings
}

/**
 * After a save or a forget that replaced a connection's address, login or key: what its check last
 * answered was of the old one, so it goes, and Settings checks again (`connectionChecks`).
 */
async function replacing(checked: Checked, save: Promise<ServerSettings>): Promise<ServerSettings> {
  const settings = await save
  connectionChecks.replaced(checked)
  return settings
}

async function send<T>(method: 'PUT' | 'PATCH' | 'POST', path: string, body: T): Promise<ServerSettings> {
  const response = await fetchKinopeer(`${SETTINGS_BASE}/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    // A field left undefined (an address not sent) isn't in the JSON at all.
    body: JSON.stringify(body),
  })
  if (!response.ok || !isJson(response)) throw await errorFor(response)
  return saved((await response.json()) as ServerSettings)
}

/**
 * Saves the TMDB key on the server, which checks it with TMDB first. Rejects with a SettingsError:
 * code 'invalid-key' when TMDB refuses it, 'unreachable' when TMDB doesn't answer.
 */
export function saveTmdbKey(apiKey: string): Promise<ServerSettings> {
  if (__WEBUI__) return replacing('tmdb', saveWebuiTmdbKey(apiKey).then(saved))
  return replacing('tmdb', send<TmdbKeyBody>('PUT', 'tmdb', { apiKey }))
}

/**
 * Saves the Prowlarr API key on the server, which checks it with Prowlarr first, at `url` when
 * given, which it then saves as Prowlarr's address. Rejects with a SettingsError: code 'invalid-key'
 * when Prowlarr refuses it, 'unreachable' when Prowlarr doesn't answer, 'not-prowlarr' when
 * Prowlarr's address answers but isn't Prowlarr, 'not-configured' when the server has no address for
 * Prowlarr, from its environment or saved from the app, and with `url`, 'invalid-address',
 * 'env-address' or 'auth-off' (`ProwlarrKeyBody`).
 */
export function saveProwlarrKey(apiKey: string, url?: string): Promise<ServerSettings> {
  if (__WEBUI__) return replacing('prowlarr', saveWebuiProwlarr(apiKey, url).then(saved))
  return replacing('prowlarr', send<ProwlarrKeyBody>('PUT', 'prowlarr', { apiKey, url }))
}

/**
 * Find (#511): the addresses where the server found `service` answering, or in the WebUI build where
 * the page found Prowlarr (#560), for a form to offer; an empty list when it found none. Rejects with
 * code 'env-address' or 'auth-off' where an address can't be saved from the app.
 */
export async function findAddresses(service: 'qbittorrent' | 'prowlarr', signal?: AbortSignal): Promise<string[]> {
  // The WebUI build's page looks for Prowlarr itself; it asks for no qBittorrent address.
  if (__WEBUI__) return service === 'prowlarr' ? findWebuiProwlarr(signal) : []
  const response = await fetchKinopeer(`${SETTINGS_BASE}/${service}/find`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    signal,
  })
  if (!response.ok || !isJson(response)) throw await errorFor(response)
  const { addresses } = (await response.json()) as Partial<FoundAddresses>
  return Array.isArray(addresses) ? addresses.filter((address) => typeof address === 'string') : []
}

async function forget(path: string): Promise<ServerSettings> {
  // The JSON content type, as on every request that changes something (server/json.ts).
  const response = await fetchKinopeer(`${SETTINGS_BASE}/${path}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
  })
  if (!response.ok || !isJson(response)) throw await errorFor(response)
  return saved((await response.json()) as ServerSettings)
}

/**
 * Forgets the saved TMDB key, so TMDB_API_KEY or Kinopeer's key applies (`tmdb.fallback`). Rejects
 * with code 'no-server-key' when neither would.
 */
export function forgetTmdbKey(): Promise<ServerSettings> {
  if (__WEBUI__) return replacing('tmdb', forgetWebuiTmdbKey().then(saved))
  return replacing('tmdb', forget('tmdb'))
}

/**
 * Forgets the saved Prowlarr key, so the server's own (environment or Prowlarr's config.xml)
 * applies. Rejects with code 'no-server-key' when the server has none to fall back on.
 */
export function forgetProwlarrKey(): Promise<ServerSettings> {
  return replacing('prowlarr', forget('prowlarr'))
}

/**
 * Saves the qBittorrent login on the server, which logs in with it first, at `url` when given,
 * which it then saves as qBittorrent's address. An empty username is no login, for
 * qBittorrent's auth bypass. Rejects with a SettingsError: code 'invalid-credentials', 'banned' (too
 * many failed logins), 'unreachable', 'not-qbittorrent' when qBittorrent's address answers but isn't
 * qBittorrent, 'not-configured' when the server has no address for qBittorrent, from its environment
 * or saved from the app, and with `url`, 'invalid-address', 'env-address' or 'auth-off'
 * (`QbittorrentLoginBody`).
 */
export function saveQbittorrentLogin(username: string, password: string, url?: string): Promise<ServerSettings> {
  return replacing('qbittorrent', send<QbittorrentLoginBody>('PUT', 'qbittorrent', { username, password, url }))
}

/**
 * Sets qBittorrent's own Web UI password (#800). On the server, which checks `current` against the
 * saved login's first and then keeps the new one as that login's, so it keeps connecting after
 * qBittorrent restarts: rejects with a SettingsError, code 'invalid-password' (and 'throttled', with
 * `retryAfterMs`), 'too-short', 'auth-off', 'no-saved-login', 'login-rejected', 'unreachable',
 * 'not-taken', or 'not-kept' when qBittorrent took it but the server didn't save it. In the WebUI
 * build the page sends it to qBittorrent itself, with the browser's session, and `current` isn't
 * asked: that session can change any of qBittorrent's preferences already. There qBittorrent's 400
 * is 'too-short', and anything else rejects as qBittorrent's client does.
 */
export async function setQbittorrentPassword(current: string, password: string): Promise<void> {
  if (!__WEBUI__) {
    await send<QbittorrentPasswordBody>('PUT', 'qbittorrent/password', { current, password })
    return
  }
  try {
    await setWebuiPassword(password)
  } catch (error) {
    throw error instanceof QbittorrentError && error.status === 400 ? new SettingsError(400, 'too-short') : error
  }
}

/**
 * Adds an address Kinopeer's server answers at, or removes one, the others staying as they are
 * (#745). Rejects with a SettingsError: code 'invalid-host', 'too-broad' or 'always-allowed' for an
 * entry it can't take, 'in-use' for removing the one the page is open at, and 'unreadable' while
 * the server can't read settings.json.
 */
export function changeAllowedHosts(change: AllowedHostsBody): Promise<ServerSettings> {
  return send<AllowedHostsBody>('PATCH', 'allowed-hosts', change)
}

/** Saves some of the download defaults on the server; the others stay as they are. */
export function saveDownloadDefaults(changes: DownloadDefaultsBody): Promise<ServerSettings> {
  if (__WEBUI__) return saveWebuiDownloadDefaults(changes).then(saved)
  return send<DownloadDefaultsBody>('PATCH', 'downloads', changes)
}

/**
 * Changes the telemetry switches in `changes` (#641), the other staying as it is. Settings shows the
 * change at once; the page's senders stop at once, and start again only once the settings asked
 * after the save has settled answer, whether it went through or not: its own answer, or one asked
 * while it was on its way, may be from before it. A save that fails puts back what the settings
 * said. Rejects with code 'env-telemetry' for a switch the server's environment sets, and in the
 * WebUI build 'store-full' when qBittorrent's store has no room.
 */
export function saveTelemetry(changes: TelemetryBody): Promise<ServerSettings> {
  return changeTelemetry(changes, () => (__WEBUI__ ? saveWebuiTelemetry(changes).then(saved) : send<TelemetryBody>('PATCH', 'telemetry', changes)))
}

/**
 * Turns the update check on or off (#715), kept in qBittorrent in the WebUI build (#716). Rejects
 * with code 'env-update-check' while the server's environment sets it.
 */
export function saveUpdateCheck(check: boolean): Promise<ServerSettings> {
  return __WEBUI__ ? saveWebuiUpdateCheck(check).then(saved) : send<UpdateCheckBody>('PATCH', 'updates', { check })
}

/**
 * The WebUI build's update check (#716), once a page: what it found becomes the page's settings, so
 * the notice and the dot show it. The server build's runs on the server, so this asks nothing there.
 */
export async function checkForUpdate(): Promise<void> {
  const settings = __WEBUI__ ? await checkWebuiUpdate() : undefined
  if (settings) saved(settings)
}

/**
 * Forgets the install ID for a new random one (#642), so what's sent from now on can't be tied to
 * what was sent before. Run as a telemetry save is: the senders send nothing from its start until
 * the settings asked after it settles say the new one.
 */
export function forgetInstallId(): Promise<ServerSettings> {
  return changeTelemetry({}, () => (__WEBUI__ ? resetWebuiInstallId().then(saved) : forget('telemetry/install-id')))
}

/**
 * Keeps that the install was told about telemetry, which nothing is sent before: by Downloads' sheet
 * (`TelemetryNotice`) shown (#679). The senders start once the settings asked after it say it. Asks
 * nothing once the settings say it's kept, or once this visit has asked.
 */
export async function noticeTelemetry(): Promise<void> {
  if (telemetryStatus()?.noticed || telemetryTold()) return
  await changeTelemetry({}, () => (__WEBUI__ ? noticeWebuiTelemetry().then(saved) : send<Record<string, never>>('PUT', 'telemetry/noticed', {})), 'notice')
}

/**
 * Keeps that Downloads' sheet about telemetry (`TelemetryNotice`) was dismissed, by its closing or by
 * a first-run screen's line (`TelemetryNote`) passed, and so that the install was told. Shown at once,
 * so the sheet closes and doesn't open again in this visit, kept or not. On an install the settings say
 * was told already it changes nothing the senders read, so they keep sending; otherwise it runs as a
 * telemetry save does, and the senders start once the settings asked after it say it. Asks nothing
 * once the settings say it's kept, or once this visit has asked.
 */
export async function dismissTelemetry(): Promise<void> {
  // Once a visit, or not at all once the settings say it: the connect screen calls it each time it shows.
  if (telemetryStatus()?.dismissed || telemetryDismissed()) return
  const keep = () => (__WEBUI__ ? dismissWebuiTelemetry().then(saved) : send<Record<string, never>>('PUT', 'telemetry/dismissed', {}))
  // Held, the senders would stop until a fresh answer, and the page's usage statistics drop their queue.
  if (telemetryKeptTold()) {
    dismissTelemetryLine()
    await keep()
    return
  }
  await changeTelemetry({}, keep, 'dismiss')
}

/**
 * Runs a change of the telemetry settings, `changes` the switches it changes (`saveTelemetry`), and
 * `mark` what it keeps of the install told (`noticeTelemetry`, `dismissTelemetry`).
 */
async function changeTelemetry(changes: TelemetryBody, run: () => Promise<ServerSettings>, mark?: 'notice' | 'dismiss'): Promise<ServerSettings> {
  const release = holdTelemetry(changes, mark)
  try {
    const settings = await run()
    release(false)
    return settings
  } catch (error) {
    release(true)
    throw error
  } finally {
    // What the telemetry settings are now, the environment's included (409 env-telemetry); a change
    // that failed may have reached the server with its answer lost.
    getServerSettings().catch(() => {})
  }
}

/** A GET of one of the Telegram routes that answers something else than the settings. */
async function getTelegram<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetchKinopeer(`${SETTINGS_BASE}/telegram/${path}`, { signal })
  if (!response.ok || !isJson(response)) throw await errorFor(response)
  return (await response.json()) as T
}

/**
 * Saves the Telegram bot's token on the server, which checks it with Telegram first. Rejects with a
 * SettingsError: code 'invalid-key' when Telegram doesn't know it, 'bad-request' when it isn't a
 * token, 'unreachable' when Telegram doesn't answer.
 */
export function saveTelegramToken(token: string): Promise<ServerSettings> {
  return replacing('telegram', send<TelegramTokenBody>('PUT', 'telegram', { token }))
}

/**
 * The chat that last sent the bot /start, not saved yet, so the user sees it first. Rejects with
 * code 'no-chat' when none did, 'token-rejected', 'bot-in-use' when another program takes the bot's
 * updates (a webhook, or an app polling it), or 'unreachable'.
 */
export function findTelegramChat(signal?: AbortSignal): Promise<TelegramFoundChat> {
  return getTelegram<TelegramFoundChat>('chat', signal)
}

/**
 * Sends notifications to that chat, in `language`. Rejects with code 'no-chat' when it no longer
 * is one that sent /start, 'token-rejected', 'bot-in-use' or 'unreachable'.
 */
export function saveTelegramChat(id: number, language: NotifyLanguage): Promise<ServerSettings> {
  return send<TelegramChatBody>('PUT', 'telegram/chat', { id, language })
}

/**
 * Sends a test message in `language`. Rejects with code 'token-rejected' or 'chat-rejected' when
 * Telegram refused it, 'unreachable' when it didn't answer.
 */
export function testTelegram(language: NotifyLanguage): Promise<ServerSettings> {
  return send<TelegramTestBody>('POST', 'telegram/test', { language })
}

/**
 * Settings' connection check: the bot's name. Rejects with code 'not-configured' without a bot,
 * 'token-rejected' or 'unreachable'.
 */
export function checkTelegram(signal?: AbortSignal): Promise<TelegramCheck> {
  return getTelegram<TelegramCheck>('check', signal)
}

/** Forgets the Telegram bot: no more notifications through it. */
export function forgetTelegram(): Promise<ServerSettings> {
  return replacing('telegram', forget('telegram'))
}

/**
 * Saves Notify!'s device ID and token on the server, which checks them with Notify! first, and has
 * it write the Live Activities in `language`. Rejects with a SettingsError: code 'invalid-key' when
 * Notify! knows no such device and token, 'bad-request' when either isn't an ID or a token,
 * 'unreachable' when Notify! doesn't answer.
 */
export function saveLiveActivity(device: string, token: string, language: NotifyLanguage): Promise<ServerSettings> {
  return send<LiveActivityBody>('PUT', 'live-activity', { device, token, language })
}

/**
 * Shows a test Live Activity on the device, in `language`, for a minute. Rejects with code
 * 'token-rejected' or 'device-rejected' when Notify! refused it, 'rate-limited' with `retryAfterMs`
 * when Apple holds new ones back on the device, 'unreachable' when Notify! didn't answer.
 */
export function testLiveActivity(language: NotifyLanguage): Promise<ServerSettings> {
  return send<LiveActivityTestBody>('POST', 'live-activity/test', { language })
}

/** Forgets the device: its Live Activities end, and no more are shown. */
export function forgetLiveActivity(): Promise<ServerSettings> {
  return forget('live-activity')
}
