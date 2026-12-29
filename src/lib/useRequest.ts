import { useCallback, useEffect, useRef, useState } from 'react'
import { sharedRequests } from '../logic/sharedRequests'

export interface RequestState<T> {
  data?: T
  error?: unknown
  loading: boolean
  /** Runs the request again with the same key; a shared one sends a new request rather than take a kept answer. */
  retry: () => void
}

export interface RequestOptions {
  /**
   * Shares the request under its key with every caller on the page that shares it (`sharedRequests`):
   * one request on its way serves them all, and its answer serves those that come later for this many
   * ms (0: only while it's on its way). The key then names the request itself, the same for every
   * caller, and a kept answer shows at once, as does one the app keeps for the key later (`set`, a
   * save's answer), and where the caller's own run failed, the key's next answer, whoever asked for it
   * (#906). Without it the caller asks on its own.
   */
  freshFor?: number
  /**
   * What the key settled to goes when the key changes, so a key it comes back to (from `null`, a
   * state left and entered again) shows only an answer kept for it or nothing, never its own answer or
   * failure from before. Without it the key's first run's answer or failure shows while it loads again;
   * a retry's doesn't, since the retries count from 0 again with the key.
   */
  forgetOnLeave?: boolean
}

interface Settled<T> {
  key: string
  attempt: number
  data?: T
  error?: unknown
}

/**
 * Runs `load` whenever `key` changes (null skips it) and aborts the previous run, so a slow
 * response for an old key never overwrites a newer one. `load` passes the signal on to its requests,
 * so an aborted one is cancelled rather than only ignored (a shared one once no other caller waits
 * for it), and may change between renders.
 */
export function useRequest<T>(key: string | null, load: (signal: AbortSignal) => Promise<T>, options: RequestOptions = {}): RequestState<T> {
  const { freshFor, forgetOnLeave = false } = options
  const loadRef = useRef(load)
  // Retries count per key, from 0 again when the key changes, so a key's first run takes a shared
  // answer and a retry renews it.
  const [retries, setRetries] = useState({ key, count: 0 })
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  // Set while rendering, so React renders again at once with the count reset and nothing of this render is used.
  if (retries.key !== key) {
    setRetries({ key, count: 0 })
    if (forgetOnLeave) setSettled(null)
  }
  const attempt = retries.count

  useEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    if (key === null) return
    const controller = new AbortController()
    // A shared caller follows the answers kept for its key from elsewhere (a save's), which are newer than
    // its own run's, so that run's answer no longer counts once one came.
    let overtaken = false
    let unfollowNext: (() => void) | undefined
    const take = (data: T) => {
      overtaken = true
      unfollowNext?.()
      setSettled({ key, attempt, data })
    }
    const unfollow = freshFor === undefined ? undefined : sharedRequests.follow<T>(key, take)
    // After a shared caller's own run failed, an answer kept for the key is a newer request's, since a
    // failed one keeps none.
    const takeNewer = () => {
      const newer = sharedRequests.peek<T>(key, Infinity)
      if (newer) take(newer.data)
    }
    const run =
      freshFor === undefined
        ? loadRef.current(controller.signal)
        : sharedRequests.get(key, (signal) => loadRef.current(signal), { freshFor, signal: controller.signal, renew: attempt > 0 })
    run.then(
      // A load can resolve after its abort (it ignored the signal, or settled some parts first).
      (data) => {
        if (!controller.signal.aborted && !overtaken) setSettled({ key, attempt, data })
      },
      (error: unknown) => {
        if (controller.signal.aborted || overtaken) return
        setSettled({ key, attempt, error })
        if (freshFor === undefined) return
        unfollowNext = sharedRequests.followLast(takeNewer)
        takeNewer()
      },
    )
    return () => {
      unfollow?.()
      unfollowNext?.()
      controller.abort()
    }
  }, [key, attempt, freshFor])

  const retry = useCallback(() => setRetries((last) => ({ key: last.key, count: last.count + 1 })), [])
  const own = settled && settled.key === key && settled.attempt === attempt ? settled : null
  // A shared answer kept fresh shows from the first render, not after a loading one; a retry waits for
  // its own. Nothing is fresh for 0 ms, so a caller that doesn't share finds nothing.
  const kept = key === null || attempt > 0 ? undefined : sharedRequests.peek<T>(key, freshFor ?? 0)
  const current = own ?? (kept ? { data: kept.data, error: undefined } : null)

  return {
    data: current?.data,
    error: current?.error,
    loading: key !== null && current === null,
    retry,
  }
}
