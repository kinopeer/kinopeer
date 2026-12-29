import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noteConnected, retryAsConnected } from './connected'

beforeEach(() => void vi.useFakeTimers())

afterEach(() => void vi.useRealTimers())

describe('retryAsConnected', () => {
  it('sends a load that failed again as the session connects, and no load that answered', async () => {
    const again = vi.fn()
    let failed = true
    retryAsConnected({ onItsWay: () => undefined, failed: () => failed, again })
    expect(again).not.toHaveBeenCalled()
    noteConnected()
    await vi.runAllTimersAsync()
    expect(again).toHaveBeenCalledOnce()
    failed = false
    noteConnected()
    await vi.runAllTimersAsync()
    expect(again).toHaveBeenCalledOnce()
  })

  it('waits for a load on its way as the session connects, sent without it, and sends it again once it fails', async () => {
    const again = vi.fn()
    let failed = false
    let settle = () => {}
    const loading = new Promise<void>((resolve) => (settle = resolve))
    retryAsConnected({ onItsWay: () => loading, failed: () => failed, again })
    noteConnected()
    await vi.runAllTimersAsync()
    expect(again).not.toHaveBeenCalled()
    failed = true
    settle()
    await vi.runAllTimersAsync()
    expect(again).toHaveBeenCalledOnce()
  })
})
