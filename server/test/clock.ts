import { onTestFinished, vi } from 'vitest'

/**
 * Puts the time limits of `app`'s calls, on `setTimeout` or `AbortSignal.timeout`, on a clock the
 * test moves with `vi.advanceTimersByTime`, until the test ends. So a limit runs out where the test
 * says: a busy machine can use up a short one before the call has reached the service, which then
 * has no connection to see closed (#841), or before an answer has started (#849).
 */
export async function stillClock(app: string): Promise<void> {
  // A first fetch before the fake clock: undici starts its own tick with the global `setTimeout` on a
  // worker's first fetch, which the fake clock would hold for the rest of the file.
  await (await fetch(app)).arrayBuffer()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => void vi.useRealTimers())
  // The fake clock leaves `AbortSignal.timeout` on the real one. Vitest puts it back before the next test.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const limit = new AbortController()
    setTimeout(() => limit.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms)
    return limit.signal
  })
}
