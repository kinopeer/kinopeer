import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { safeMessage } from './errorReports'
import { timeoutReason, withTimeout } from './withTimeout'

describe('withTimeout', () => {
  it('hands request a signal that is aborted at once when the caller already gave up', async () => {
    const caller = new AbortController()
    caller.abort()
    const seen = await withTimeout(60_000, caller.signal, async (signal) => signal.aborted)
    expect(seen).toBe(true)
  })

  it('hands request a live signal that follows the caller afterwards', async () => {
    const caller = new AbortController()
    let attempt: AbortSignal | undefined
    const done = withTimeout(60_000, caller.signal, (signal) => {
      attempt = signal
      return new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
    })
    expect(attempt?.aborted).toBe(false)
    caller.abort()
    await expect(done).rejects.toThrow('aborted')
    expect(attempt?.aborted).toBe(true)
  })

  it('aborts the attempt after the time, not before, and leaves the caller alone', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const caller = new AbortController()
    let attempt: AbortSignal | undefined
    const done = withTimeout(5, caller.signal, (signal) => {
      attempt = signal
      return new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(new Error('late'))))
    })
    const outcome = done.then(
      () => 'resolved',
      (error: Error) => error.message,
    )
    await vi.advanceTimersByTimeAsync(4)
    expect(attempt?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(attempt?.aborted).toBe(true)
    expect(await outcome).toBe('late')
    expect(caller.signal.aborted).toBe(false)
  })

  it('gives the attempt up for time with a TimeoutError, so the call it aborts reads as a timeout', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const done = withTimeout(5, new AbortController().signal, (signal) => {
      return new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    })
    const outcome = done.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(5)
    expect(await outcome).toMatchObject({ name: 'TimeoutError', message: timeoutReason().message })
  })

  it('gives a time limit up with a message error reports send', () => {
    const reason = timeoutReason()
    expect(reason).toMatchObject({ name: 'TimeoutError' })
    expect(safeMessage(reason.message)).toBe(reason.message)
  })

  it('aborts the attempt with the reason the caller gave up with', async () => {
    const caller = new AbortController()
    let attempt: AbortSignal | undefined
    const done = withTimeout(60_000, caller.signal, (signal) => {
      attempt = signal
      return new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    })
    const reason = new DOMException('left', 'AbortError')
    caller.abort(reason)
    await expect(done).rejects.toBe(reason)
    expect(attempt?.reason).toBe(reason)
  })

  it('starts the attempt aborted with the reason of a caller that already gave up', async () => {
    const caller = new AbortController()
    const reason = new DOMException('late', 'TimeoutError')
    caller.abort(reason)
    const seen = await withTimeout(60_000, caller.signal, async (signal) => signal.reason)
    expect(seen).toBe(reason)
  })
})
