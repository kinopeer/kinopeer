// The session's word that it connected, to the loads the page does once. The screens may open beside
// the session's checks (src/session/lastStart.ts, #906), so such a load may fail only because a login
// was still missing or the network was just coming up.
const listeners = new Set<() => void>()

/** Calls `listener` each time a check of the session connects, for as long as the page lives. */
export function onConnected(listener: () => void): void {
  listeners.add(listener)
}

/** A check of the session connected. */
export function noteConnected(): void {
  for (const listener of listeners) listener()
}
