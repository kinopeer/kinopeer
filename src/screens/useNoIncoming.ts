import { SERVER_SETTINGS_KEY, getServerSettings } from '../api/settings'
import { useRequest } from '../lib/useRequest'
import { useIncoming } from '../torrents/useIncoming'

/**
 * Whether to warn that no peer connects to qBittorrent (#799): `warn` for its card in Settings and
 * `dot` for the navigation, which leads there until the card was seen. Only where the install says
 * it can be told (`IncomingInstall.hidden`), read from the page's settings however old, as
 * `useUpdateAvailable` reads them, so it asks nothing more; until they come it says nothing.
 */
export function useNoIncoming(): { warn: boolean; dot: boolean } {
  const { data } = useRequest(SERVER_SETTINGS_KEY, (signal) => getServerSettings(signal), { freshFor: Infinity })
  const { none, seen } = useIncoming()
  const warn = none && data?.incoming?.hidden === false
  return { warn, dot: warn && !seen }
}
