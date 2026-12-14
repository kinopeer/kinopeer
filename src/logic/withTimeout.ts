/**
 * Why the page's own time limits give a call up: `AbortSignal.timeout`'s `TimeoutError`, with its
 * message in Chromium, which error reports send (`safeMessage`), so `fetch` rejects with it and request
 * tracing reads the call as a timeout rather than one the app stopped waiting for (#754).
 * `AbortSignal.timeout` itself would do, but fake timers don't run it. `factOf` keeps a copy, since the
 * server's image copies `heartbeat.ts` without this file (its test holds the two alike).
 */
export function timeoutReason(): DOMException {
  return new DOMException('signal timed out', 'TimeoutError')
}

/**
 * Runs `request` with a signal that aborts with `signal` or after `ms`, so a request that stalls
 * (a connection that stops answering, a body that stops coming) is given up and rejects, as long as
 * it passes the signal on. It aborts with the caller's reason, or after `ms` with `timeoutReason`.
 */
export async function withTimeout<T>(ms: number, signal: AbortSignal, request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const attempt = new AbortController()
  const abort = () => attempt.abort(signal.reason)
  // An abort that already happened fires no event: the attempt starts aborted, so `request` rejects at once.
  if (signal.aborted) abort()
  signal.addEventListener('abort', abort)
  const timer = setTimeout(() => attempt.abort(timeoutReason()), ms)
  try {
    return await request(attempt.signal)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}
