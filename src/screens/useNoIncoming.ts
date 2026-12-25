import { SERVER_SETTINGS_KEY, getServerSettings, type ServerSettings } from '../api/settings'
import { useLastAnswer } from '../lib/useLastAnswer'
import { useRequest } from '../lib/useRequest'
import { useIncoming } from '../torrents/useIncoming'

/**
 * Whether to warn that no peer connects to qBittorrent (#799): `warn` for its card in Settings and
 * `dot` for the navigation, which leads there until the card was seen. Only where the install says
 * it can be told (`IncomingInstall.hidden`), read from the page's settings however old, as
 * `useUpdateAvailable` reads them, so it asks nothing more; until they come it says nothing.
 * `publishedPort` is the install's too, for the steps.
 */
export function useNoIncoming(): { warn: boolean; dot: boolean; publishedPort: number | null } {
  const last = useLastAnswer<ServerSettings>(SERVER_SETTINGS_KEY)
  const { data } = useRequest(SERVER_SETTINGS_KEY, (signal) => getServerSettings(signal), { freshFor: Infinity })
  // What the install says is fixed while its server runs, so the last answer holds while Settings
  // asks for the page's again and when that fails: else the card would drop the warning the dot led to.
  const install = (last ?? data)?.incoming
  const { none, seen } = useIncoming()
  const warn = none && install?.hidden === false
  return { warn, dot: warn && !seen, publishedPort: install?.publishedPort ?? null }
}
