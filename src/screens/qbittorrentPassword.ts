import type { ServerSettings } from '../api/settings'

/**
 * Whether Kinopeer can set qBittorrent's own password (#800): in the WebUI build always, the page's
 * session being qBittorrent's; on the server only behind its own login and for a login the app saved,
 * which it saves again with the new password (an environment's would be wrong after it).
 */
export function canSetQbittorrentPassword(settings: ServerSettings | undefined): boolean {
  if (__WEBUI__) return true
  return settings?.auth?.enabled === true && settings.qbittorrent.source === 'saved'
}
