import type { ServerState } from '../api/qbittorrent'
import { ENOUGH_BYTES, HOLD_MS } from '../torrents/incoming'
import { INCOMING_STORAGE_KEY, noteIncoming } from '../torrents/useIncoming'

/** What a poll says of a qBittorrent no peer has connected to, in a run that has moved enough to tell (#799). */
export const NO_INCOMING: Partial<ServerState> = { connection_status: 'firewalled', dl_info_data: ENOUGH_BYTES, up_info_data: 0 }

/** This browser has heard so for an hour already, so the next poll that says it warns. */
export function waitedForIncoming(): void {
  localStorage.setItem(INCOMING_STORAGE_KEY, JSON.stringify({ wait: { since: Date.now() - HOLD_MS, moved: 0 } }))
}

/** The page's poll has just made the warning. */
export function noIncoming(): void {
  waitedForIncoming()
  noteIncoming(NO_INCOMING)
}
