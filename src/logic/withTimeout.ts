/**
 * Runs `request` with a signal that aborts with `signal` or after `ms`, so a request that stalls
 * (a connection that stops answering, a body that stops coming) is given up and rejects, as long as
 * it passes the signal on. It aborts with the caller's reason, or after `ms` with a `TimeoutError`,
 * as `AbortSignal.timeout` does, and with its message, which error reports send (`safeMessage`), so
 * `fetch` rejects with it and request tracing reads a call given up for time as a timeout rather than
 * one the app stopped waiting for (#754).
 */
export async function withTimeout<T>(ms: number, signal: AbortSignal, request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const attempt = new AbortController()
  const abort = () => attempt.abort(signal.reason)
  // An abort that already happened fires no event: the attempt starts aborted, so `request` rejects at once.
  if (signal.aborted) abort()
  signal.addEventListener('abort', abort)
  const timer = setTimeout(() => attempt.abort(new DOMException('signal timed out', 'TimeoutError')), ms)
  try {
    return await request(attempt.signal)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}
