// The session's word that it connected, to the loads the page does once. The screens may open beside
// the session's checks (src/session/lastStart.ts, #906), so such a load may fail only because a login
// was still missing or the network was just coming up.
const listeners = new Set<() => void>()

/** A load the page does once, as `retryAsConnected` sees it. */
export interface PageLoad {
  /** The load on its way; settles once it answered or failed, never rejects. */
  onItsWay: () => Promise<void> | undefined
  /** The last load failed, and its answer is still wanted. */
  failed: () => boolean
  again: () => void
}

/**
 * Has a load that failed sent again each time a check of the session connects, for as long as the
 * page lives; one still on its way then was sent without the session too, so it's waited for.
 */
export function retryAsConnected({ onItsWay, failed, again }: PageLoad): void {
  listeners.add(() => {
    void Promise.resolve(onItsWay()).then(() => {
      if (failed()) again()
    })
  })
}

/** A check of the session connected. */
export function noteConnected(): void {
  for (const listener of listeners) listener()
}
