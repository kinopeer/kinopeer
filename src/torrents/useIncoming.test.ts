import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ServerState } from '../api/qbittorrent'
import { ENOUGH_BYTES, HOLD_MS } from './incoming'
import { INCOMING_STORAGE_KEY, followIncoming, forgetIncomingWait, markIncomingSeen, noteIncoming, resetIncoming, useIncoming } from './useIncoming'

const START = Date.UTC(2026, 11, 22, 12)
const NONE: Partial<ServerState> = { connection_status: 'firewalled', dl_info_data: ENOUGH_BYTES, up_info_data: 0 }
const CONNECTED: Partial<ServerState> = { ...NONE, connection_status: 'connected' }

/** The two polls that make the warning: the wait's first, and one an hour later. */
function warn() {
  noteIncoming(NONE, START)
  noteIncoming(NONE, START + HOLD_MS)
}

describe('useIncoming', () => {
  it('warns once the polls have said for an hour that no peer connected, and stops as one does', () => {
    const { result } = renderHook(() => useIncoming())
    act(() => noteIncoming(NONE, START))
    expect(result.current).toEqual({ none: false, seen: false })
    act(() => noteIncoming(NONE, START + HOLD_MS))
    expect(result.current).toEqual({ none: true, seen: false })
    // The same state from the next poll renders nothing again.
    const { current } = result
    act(() => noteIncoming(NONE, START + HOLD_MS + 500))
    expect(result.current).toBe(current)
    act(() => noteIncoming(CONNECTED, START + HOLD_MS + 1500))
    expect(result.current).toEqual({ none: false, seen: false })
  })

  it('goes on with the wait over a reload, and says nothing until the new page’s first poll', () => {
    warn()
    resetIncoming()
    const { result } = renderHook(() => useIncoming())
    expect(result.current).toEqual({ none: false, seen: false })
    act(() => noteIncoming(NONE, START + HOLD_MS + 1500))
    expect(result.current.none).toBe(true)
  })

  it('stays seen for good: over a reload, and when no peer connects again after some did', () => {
    warn()
    const { result } = renderHook(() => useIncoming())
    act(() => markIncomingSeen())
    expect(result.current).toEqual({ none: true, seen: true })
    act(() => noteIncoming(CONNECTED, START + 2 * HOLD_MS))
    resetIncoming()
    warn()
    expect(renderHook(() => useIncoming()).result.current).toEqual({ none: true, seen: true })
  })

  it('starts the wait over after a peer connected', () => {
    warn()
    noteIncoming(CONNECTED, START + HOLD_MS + 1500)
    noteIncoming(NONE, START + HOLD_MS + 3000)
    noteIncoming(NONE, START + 2 * HOLD_MS)
    expect(renderHook(() => useIncoming()).result.current.none).toBe(false)
  })

  it.each([
    ['no JSON', '{'],
    ['nothing', 'null'],
    ['something else', '7'],
    // Each an hour old, so taken for a wait it would warn at once.
    ['a start that is no number', JSON.stringify({ wait: { since: String(START - HOLD_MS), moved: 0 } })],
    ['an amount that is no number', JSON.stringify({ wait: { since: START - HOLD_MS, moved: null } })],
    ['a word for whether it was seen', JSON.stringify({ seen: 'yes' })],
  ])('starts afresh from a stored value with %s', (_, stored) => {
    localStorage.setItem(INCOMING_STORAGE_KEY, stored)
    noteIncoming(NONE, START)
    expect(renderHook(() => useIncoming()).result.current).toEqual({ none: false, seen: false })
    expect(JSON.parse(localStorage.getItem(INCOMING_STORAGE_KEY)!)).toMatchObject({ wait: { since: START } })
  })

  it('goes on from what another tab kept, at each poll', () => {
    warn()
    const { result } = renderHook(() => useIncoming())
    const wait = { since: START, moved: ENOUGH_BYTES }
    const pollAfter = (kept: object, at: number) => {
      localStorage.setItem(INCOMING_STORAGE_KEY, JSON.stringify(kept))
      act(() => noteIncoming(NONE, at))
      return result.current
    }
    // Its card was on the screen there; then another qBittorrent was saved there; then its wait is an hour old.
    expect(pollAfter({ wait, seen: true }, START + HOLD_MS + 1500)).toEqual({ none: true, seen: true })
    expect(pollAfter({ seen: true }, START + HOLD_MS + 3000)).toEqual({ none: false, seen: true })
    expect(pollAfter({ wait, seen: true }, START + HOLD_MS + 4500)).toEqual({ none: true, seen: true })
  })

  it('tells a follower each change until it leaves', () => {
    const [stays, leaves] = [vi.fn(), vi.fn()]
    const unfollow = [followIncoming(stays), followIncoming(leaves)]
    warn()
    expect(leaves).toHaveBeenCalledOnce()
    unfollow[1]()
    noteIncoming(CONNECTED, START + HOLD_MS + 1500)
    expect(stays).toHaveBeenCalledTimes(2)
    expect(leaves).toHaveBeenCalledOnce()
    unfollow[0]()
  })

  it('starts over for another qBittorrent, whatever it has moved, the warning seen staying so', () => {
    warn()
    markIncomingSeen()
    const { result } = renderHook(() => useIncoming())
    act(() => forgetIncomingWait())
    expect(result.current).toEqual({ none: false, seen: true })
    act(() => noteIncoming({ ...NONE, dl_info_data: 9 * ENOUGH_BYTES }, START + 2 * HOLD_MS))
    expect(result.current).toEqual({ none: false, seen: true })
  })

  it('goes on for the page where the browser takes no more, over what it kept', () => {
    noteIncoming(NONE, START)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    noteIncoming({ ...NONE, dl_info_data: 0 }, START + 1500)
    noteIncoming(NONE, START + HOLD_MS)
    expect(renderHook(() => useIncoming()).result.current.none).toBe(false)
    noteIncoming(NONE, START + HOLD_MS + 1500)
    markIncomingSeen()
    noteIncoming(NONE, START + HOLD_MS + 3000)
    expect(renderHook(() => useIncoming()).result.current).toEqual({ none: true, seen: true })
  })

  it('works for the page where the browser keeps nothing', () => {
    const blocked = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    warn()
    markIncomingSeen()
    expect(renderHook(() => useIncoming()).result.current).toEqual({ none: true, seen: true })
  })

  it('writes nothing while peers connect', () => {
    noteIncoming(CONNECTED, START)
    expect(localStorage.getItem(INCOMING_STORAGE_KEY)).toBeNull()
  })
})
