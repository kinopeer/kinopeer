// When a load the page does once may be sent again after it failed. The screens open before the checks
// of the session pass (src/session/lastStart.ts, #906), so a load may fail only because a login was
// still missing or the network was just coming up: a session that connects takes such failures back.

/** How long a failed load isn't sent again, so each screen that needs it doesn't ask a server that's down. */
export const RETRY_MS = 60_000

/** A load that failed: when, and how many times the session had connected by then. */
export interface FailedLoad {
  at: number
  connections: number
}

let connections = 0

/** The session connected: what failed before that may be asked again at once. */
export function noteConnected(): void {
  connections += 1
}

export function failedNow(): FailedLoad {
  return { at: Date.now(), connections }
}

/** Whether to leave a load that failed alone for now. */
export function tooSoon(failed: FailedLoad | undefined): boolean {
  return failed !== undefined && failed.connections === connections && Date.now() - failed.at <= RETRY_MS
}
