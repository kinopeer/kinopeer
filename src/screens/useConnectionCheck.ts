import { useEffect, useState, useSyncExternalStore } from 'react'
import { useRequest, type RequestOptions, type RequestState } from '../lib/useRequest'
import { connectionChecks, type CheckAnswer, type Checked } from '../logic/connectionChecks'

export interface ConnectionCheck<T> extends RequestState<T> {
  /** What the card says: this check's answer, or while it's on its way the last one's; none before the first. */
  shown?: { data?: T; error?: unknown }
}

/**
 * A connection's check in Settings, run as `useRequest` runs it, which keeps what it answered for the
 * page (`connectionChecks`) and checks again once the connection's address or key is replaced, from
 * whichever screen. `subject` is what the check is about where that isn't one thing, as Telegram's bot.
 */
export function useConnectionCheck<T>(
  checked: Checked,
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  options?: RequestOptions<T> & { subject?: string },
): ConnectionCheck<T> {
  const subject = options?.subject
  // A bot turned off and set up again has the key it had, but not the token its last check was of.
  const request = useRequest(key, load, { ...options, forgetOnLeave: true })
  const { data, error, loading, retry } = request
  const version = useSyncExternalStore(connectionChecks.follow, () => connectionChecks.version(checked))
  // Set while rendering, as `useRequest` does, so no render shows the answer of what was replaced.
  const [asked, setAsked] = useState(version)
  if (asked !== version) {
    setAsked(version)
    retry()
  }
  const settled = key !== null && !loading
  useEffect(() => {
    if (settled) connectionChecks.keep(checked, asked, { data, error }, subject)
  }, [checked, asked, settled, data, error, subject])
  const last = loading ? connectionChecks.last(checked, subject) : settled ? { data, error } : undefined
  return { ...request, shown: last as (CheckAnswer & { data?: T }) | undefined }
}
