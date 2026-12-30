import { matchPath } from 'react-router'

export const TORRENT_PATH = '/torrent/:hash'
export const TITLE_PATH = '/title/:type/:id'
export const RELEASES_PATH = `${TITLE_PATH}/releases`

export const isTorrentPath = (pathname: string) => matchPath(TORRENT_PATH, pathname) !== null

/**
 * The screen a path shows in the phone's layout or the desktop's: what the error boundary is keyed by,
 * so a crash on one screen goes away on the next, what opens at the top when a forward navigation changes
 * it, and what a scroll position is kept for. A torrent's drawer over Downloads is part of that screen,
 * and on desktop a title's releases are part of its page (a phone shows them on a screen of their own).
 */
export function screenKeyOf(pathname: string, isDesktop: boolean): string {
  if (!isDesktop) return pathname
  if (isTorrentPath(pathname)) return '/'
  const title = matchPath(TITLE_PATH, pathname) ?? matchPath(RELEASES_PATH, pathname)
  return title ? `/title/${title.params.type}/${title.params.id}` : pathname
}
