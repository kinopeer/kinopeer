import type {
  DownloadDefaultsBody,
  FoundAddresses,
  LiveActivityBody,
  LiveActivityTestBody,
  NotifyLanguage,
  ProwlarrKeyBody,
  QbittorrentLoginBody,
  ServerSettings,
  SettingsErrorBody,
  TelemetryBody,
  TelegramChatBody,
  TelegramCheck,
  TelegramFoundChat,
  TelegramTestBody,
  TelegramTokenBody,
  TmdbKeyBody,
} from './types'
import { knownFailure } from '../connectionFailure'
import { isContainerHint, isSourceAddress } from '../containerHints'
import { SettingsError } from './errors'
import { fetchKinopeer } from '../fetchKinopeer'
import { sharedRequests } from '../../logic/sharedRequests'
import { holdTelemetry, stampTelemetry, takeTelemetry, telemetryEpoch } from './telemetryState'
import {
  findWebuiProwlarr,
  forgetWebuiTmdbKey,
  loadWebuiServerSettings,
  saveWebuiDownloadDefaults,
  saveWebuiProwlarr,
  saveWebuiTelemetry,
  saveWebuiTmdbKey,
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
  // Every answer tells the senders of telemetry the switches (./telemetry.ts), unless a telemetry
  // save settled meanwhile: the server may have read them before it.
  stampTelemetry(settings.telemetry, asked)
  takeTelemetry(settings.telemetry)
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

// Every answer kept as the page's (a save's, push's, Settings' own) tells the senders of telemetry too,
// unless a telemetry save settled after its request was sent (`keepServerSettings`).
sharedRequests.follow<ServerSettings>(SERVER_SETTINGS_KEY, (settings) => takeTelemetry(settings.telemetry))

/**
 * How long the page takes the server's settings it has instead of asking again: a minute, so the
 * download defaults, onboarding's TMDB key step and Settings opened as the app opens, or a tab away,
 * share one answer, while Settings opened later shows what the server has then (a key changed from
 * another device).
 */
export const SERVER_SETTINGS_FRESH_MS = 60_000

/**
 * Runs a change and keeps its answer as the page's settings, so no one reads the settings from
 * before it; its switches are marked with the epoch read before the change was sent, so a telemetry
 * save settled meanwhile isn't undone by them (`takeTelemetry`).
 */
export async function keepServerSettings(change: () => Promise<ServerSettings>): Promise<ServerSettings> {
  const asked = telemetryEpoch()
  const settings = await change()
  stampTelemetry(settings.telemetry, asked)
  sharedRequests.set(SERVER_SETTINGS_KEY, settings)
  return settings
}

function send<T>(method: 'PUT' | 'PATCH' | 'POST', path: string, body: T): Promise<ServerSettings> {
  return keepServerSettings(async () => {
    const response = await fetchKinopeer(`${SETTINGS_BASE}/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      // A field left undefined (an address not sent) isn't in the JSON at all.
      body: JSON.stringify(body),
    })
    if (!response.ok || !isJson(response)) throw await errorFor(response)
    return (await response.json()) as ServerSettings
  })
}

/**
 * Saves the TMDB key on the server, which checks it with TMDB first. Rejects with a SettingsError:
 * code 'invalid-key' when TMDB refuses it, 'unreachable' when TMDB doesn't answer.
 */
export function saveTmdbKey(apiKey: string): Promise<ServerSettings> {
  if (__WEBUI__) return keepServerSettings(() => saveWebuiTmdbKey(apiKey))
  return send<TmdbKeyBody>('PUT', 'tmdb', { apiKey })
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
  if (__WEBUI__) return keepServerSettings(() => saveWebuiProwlarr(apiKey, url))
  return send<ProwlarrKeyBody>('PUT', 'prowlarr', { apiKey, url })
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

function forget(path: string): Promise<ServerSettings> {
  return keepServerSettings(async () => {
    // The JSON content type, as on every request that changes something (server/json.ts).
    const response = await fetchKinopeer(`${SETTINGS_BASE}/${path}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
    })
    if (!response.ok || !isJson(response)) throw await errorFor(response)
    return (await response.json()) as ServerSettings
  })
}

/**
 * Forgets the saved TMDB key, so TMDB_API_KEY or Kinopeer's key applies (`tmdb.fallback`). Rejects
 * with code 'no-server-key' when neither would.
 */
export function forgetTmdbKey(): Promise<ServerSettings> {
  if (__WEBUI__) return keepServerSettings(forgetWebuiTmdbKey)
  return forget('tmdb')
}

/**
 * Forgets the saved Prowlarr key, so the server's own (environment or Prowlarr's config.xml)
 * applies. Rejects with code 'no-server-key' when the server has none to fall back on.
 */
export function forgetProwlarrKey(): Promise<ServerSettings> {
  return forget('prowlarr')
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
  return send<QbittorrentLoginBody>('PUT', 'qbittorrent', { username, password, url })
}

/** Saves some of the download defaults on the server; the others stay as they are. */
export function saveDownloadDefaults(changes: DownloadDefaultsBody): Promise<ServerSettings> {
  if (__WEBUI__) return keepServerSettings(() => saveWebuiDownloadDefaults(changes))
  return send<DownloadDefaultsBody>('PATCH', 'downloads', changes)
}

/**
 * Changes the telemetry switches in `changes` (#641), the other staying as it is. Settings shows the
 * change at once; the page's senders stop at once for a switch turned off, and start for one turned
 * on only once it's saved. A save that fails puts back what the settings say, keeps the switches it
 * changed off for the senders, and asks the settings afresh. Rejects with code 'env-telemetry' for
 * a switch the server's environment sets, and in the WebUI build 'store-full' when qBittorrent's
 * store has no room.
 */
export async function saveTelemetry(changes: TelemetryBody): Promise<ServerSettings> {
  const asked = telemetryEpoch()
  const release = holdTelemetry(changes)
  try {
    const settings = __WEBUI__ ? await keepServerSettings(() => saveWebuiTelemetry(changes)) : await send<TelemetryBody>('PATCH', 'telemetry', changes)
    // Another telemetry save settled while this one was on its way, so its answer, which may be from
    // before that one, wasn't taken: what the server has now is asked afresh.
    const overtaken = telemetryEpoch() !== asked
    release(false)
    if (overtaken) getServerSettings().catch(() => {})
    return settings
  } catch (error) {
    release(true)
    // What the switches are now: the save may have reached the server with its answer lost, or the
    // environment may have set one meanwhile (409 env-telemetry).
    getServerSettings().catch(() => {})
    throw error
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
  return send<TelegramTokenBody>('PUT', 'telegram', { token })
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
  return forget('telegram')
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
