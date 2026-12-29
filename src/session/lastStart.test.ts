import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LAST_START_KEY, endedConnected, keepConnected } from './lastStart'

beforeEach(() => localStorage.clear())

describe('whether the last visit ended connected', () => {
  it('is kept from one visit to the next, and forgotten', () => {
    expect(endedConnected()).toBe(false)
    keepConnected(true)
    expect(endedConnected()).toBe(true)
    keepConnected(false)
    expect(endedConnected()).toBe(false)
    expect(localStorage.getItem(LAST_START_KEY)).toBeNull()
  })

  it('takes a value another version may have left as not connected', () => {
    localStorage.setItem(LAST_START_KEY, '{"v":2}')
    expect(endedConnected()).toBe(false)
  })

  it('is no where the browser blocks its storage, and keeping it throws nothing', () => {
    const blocked = () => {
      throw new DOMException('Blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(blocked)
    expect(endedConnected()).toBe(false)
    expect(() => keepConnected(true)).not.toThrow()
    expect(() => keepConnected(false)).not.toThrow()
  })
})
