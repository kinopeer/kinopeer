import { useCallback, useEffect, useRef, useState } from 'react'
import { failureOf, type ConnectionFailure } from '../api/connectionFailure'
import { NoAddressError, UnauthorizedError, unreachable, type Unreachable } from '../api/qbittorrent'
import type { SourceAddress } from '../api/settings'
import { checkAppVersion } from '../api/sharedAnswers'
import { saveQbittorrentLogin, type ServerSettings } from '../api/settings'
import { noteConnected } from '../logic/failedLoads'
import { forgetIncomingWait } from '../torrents/useIncoming'
import { MIN_QBITTORRENT_VERSION, MIN_WEBUI_QBITTORRENT_VERSION, isSupportedVersion } from '../torrents/qbittorrentVersion'

export type QbitSession =
  | { status: 'checking' }
  /**
   * The server's login works, or qBittorrent skips auth for it (localhost / whitelisted subnet); in
   * the WebUI build, the browser's own session with qBittorrent, or its auth bypass for the browser.
   */
  | { status: 'connected'; version: string }
  /** qBittorrent answered, but it's older than this build works with (`requiredQbittorrentVersion()`). */
  | { status: 'unsupported'; version: string }
  /** The server has no working qBittorrent login, or in the WebUI build the browser has no session: the app asks for one. */
  | { status: 'signed-out'; source?: SourceAddress }
  /** The server has no address for qBittorrent, from its environment or the app: the app asks for one. */
  | { status: 'no-address' }
  /**
   * The check got no answer: from Kinopeer's server (or the way to it) or from qBittorrent behind
   * it, with why qBittorrent didn't answer where the server could tell.
   */
  | { status: 'unreachable'; who: Unreachable; failure?: ConnectionFailure }

/** The oldest qBittorrent this build works with: the WebUI build keeps its settings in qBittorrent's `clientdata` (5.2). */
export function requiredQbittorrentVersion(): string {
  return __WEBUI__ ? MIN_WEBUI_QBITTORRENT_VERSION : MIN_QBITTORRENT_VERSION
}

/** `atStart`: the page's first check, which joins the same request a screen open before it has sent. */
async function probe(atStart = false): Promise<QbitSession> {
  try {
    const version = await checkAppVersion(atStart)
    if (!isSupportedVersion(version, requiredQbittorrentVersion())) return { status: 'unsupported', version }
    // Before the screens show, so what failed while a login was missing is asked again by them.
    noteConnected()
    return { status: 'connected', version }
  } catch (error) {
    if (error instanceof UnauthorizedError) return { status: 'signed-out', source: error.source }
    if (error instanceof NoAddressError) return { status: 'no-address' }
    return { status: 'unreachable', who: unreachable(error), failure: failureOf(error) }
  }
}

export function useQbitSession() {
  const [session, setSession] = useState<QbitSession>({ status: 'checking' })

  // Settings may be open before the page's first check is answered (#906) and save another address
  // meanwhile, so an answer counts only while no later check was sent.
  const sent = useRef(0)
  const settling = useCallback(() => {
    const mine = ++sent.current
    return (next: QbitSession) => {
      if (mine === sent.current) setSession(next)
    }
  }, [])

  const recheck = useCallback(async () => {
    const settle = settling()
    setSession({ status: 'checking' })
    settle(await probe())
  }, [settling])

  useEffect(() => {
    void probe(true).then(settling())
  }, [settling])

  /**
   * Saves the login on the server, which keeps it, and with `url` qBittorrent's address. Throws its
   * SettingsError so the form can show why; resolves with the server's settings once qBittorrent
   * answers, also when its version is too old, which the app then says. Settings saves through it
   * too, so the app's session follows a new address: its version, or that it's too old. `saved` gets
   * the settings just before the session changes, only when qBittorrent connects.
   */
  const signIn = useCallback(async (username: string, password: string, url?: string, saved?: (settings: ServerSettings) => void): Promise<ServerSettings> => {
    const settings = await saveQbittorrentLogin(username, password, url)
    forgetIncomingWait()
    const settle = settling()
    const next = await probe()
    // Before the session changes, so what the caller decides from the settings renders with it; only
    // for a qBittorrent the app goes on with, not one too old or still refusing the login.
    if (next.status === 'connected') saved?.(settings)
    settle(next)
    if (next.status !== 'connected' && next.status !== 'unsupported') throw new UnauthorizedError()
    return settings
  }, [settling])

  return { session, recheck, signIn }
}
