import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RETRY_MS, failedNow, noteConnected, tooSoon } from './failedLoads'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('tooSoon', () => {
  it('lets a load that never failed go', () => {
    expect(tooSoon(undefined)).toBe(false)
  })

  it('leaves a failed load alone for a minute', () => {
    const failed = failedNow()
    vi.setSystemTime(Date.now() + RETRY_MS)
    expect(tooSoon(failed)).toBe(true)
    vi.setSystemTime(Date.now() + 1)
    expect(tooSoon(failed)).toBe(false)
  })

  it('takes a failure from before the session connected back at once, not one after it', () => {
    const before = failedNow()
    noteConnected()
    expect(tooSoon(before)).toBe(false)
    expect(tooSoon(failedNow())).toBe(true)
  })
})
