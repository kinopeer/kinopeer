import type { ServerState } from '../api/qbittorrent'

/**
 * Whether peers can connect to qBittorrent (#799), read from what it says of itself. `firewalled`
 * only means that no peer has connected from a public address since it started, so a run that began
 * seconds ago says it too: it counts as a warning once it has held for `HOLD_MS`, in a run that has
 * moved `ENOUGH_BYTES`, so there were peers that could have connected. Both numbers are judgement,
 * not measurement. In doubt nothing is said.
 */

/** How long qBittorrent has to have said so, at every poll this browser saw. */
export const HOLD_MS = 60 * 60_000
/** How much the run has to have downloaded and uploaded: more than one peer's share of a small torrent. */
export const ENOUGH_BYTES = 1024 ** 3

/** Since when qBittorrent has said no peer connected, and how much its run had moved at the last poll. */
export interface IncomingWait {
  /** Ms since the epoch. */
  since: number
  moved: number
}

/**
 * The wait after a poll: none unless qBittorrent says `firewalled` with its counters. It starts over
 * when the counters went down, since they count one run, so qBittorrent was restarted, and when the
 * clock was set back.
 */
export function nextWait(wait: IncomingWait | undefined, server: Partial<ServerState>, now: number): IncomingWait | undefined {
  const { connection_status: status, dl_info_data: down, up_info_data: up } = server
  if (status !== 'firewalled' || down === undefined || up === undefined) return undefined
  const moved = down + up
  return { since: wait && moved >= wait.moved && wait.since <= now ? wait.since : now, moved }
}

/** Whether the wait is evidence enough to warn. */
export function noneIncoming(wait: IncomingWait | undefined, now: number): boolean {
  return wait !== undefined && now - wait.since >= HOLD_MS && wait.moved >= ENOUGH_BYTES
}
