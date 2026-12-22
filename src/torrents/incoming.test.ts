import { describe, expect, it } from 'vitest'
import type { ServerState } from '../api/qbittorrent'
import { ENOUGH_BYTES, HOLD_MS, nextWait, noneIncoming } from './incoming'

const NOW = Date.UTC(2026, 11, 22, 12)

/** What a poll says of a qBittorrent no peer has connected to, which has moved this much. */
const none = (down: number, up = 0): Partial<ServerState> => ({ connection_status: 'firewalled', dl_info_data: down, up_info_data: up })

describe('nextWait', () => {
  it('starts with the first poll that says no peer connected, with what the run downloaded and uploaded', () => {
    expect(nextWait(undefined, none(300, 20), NOW)).toEqual({ since: NOW, moved: 320 })
  })

  it('goes on from its start while the polls say the same', () => {
    expect(nextWait({ since: NOW - 60_000, moved: 320 }, none(300, 20), NOW)).toEqual({ since: NOW - 60_000, moved: 320 })
    expect(nextWait({ since: NOW - 60_000, moved: 320 }, none(900, 20), NOW)).toEqual({ since: NOW - 60_000, moved: 920 })
  })

  it('starts over when the counters went down, since qBittorrent was restarted', () => {
    expect(nextWait({ since: NOW - 60_000, moved: 320 }, none(300, 19), NOW)).toEqual({ since: NOW, moved: 319 })
  })

  it('starts over when the clock was set back before its start', () => {
    expect(nextWait({ since: NOW + 1, moved: 320 }, none(320), NOW)).toEqual({ since: NOW, moved: 320 })
  })

  it.each<[string, Partial<ServerState>]>([
    ['a peer connected', { ...none(300), connection_status: 'connected' }],
    ['qBittorrent isn’t listening at all', { ...none(300), connection_status: 'disconnected' }],
    ['qBittorrent says no status', { dl_info_data: 300, up_info_data: 0 }],
    ['it says no download counter', { connection_status: 'firewalled', up_info_data: 0 }],
    ['it says no upload counter', { connection_status: 'firewalled', dl_info_data: 300 }],
  ])('ends when %s', (_, server) => {
    expect(nextWait({ since: NOW - 60_000, moved: 300 }, server, NOW)).toBeUndefined()
  })
})

describe('noneIncoming', () => {
  it('is evidence after an hour in a run that has moved 1 GiB', () => {
    expect(HOLD_MS).toBe(3_600_000)
    expect(ENOUGH_BYTES).toBe(1_073_741_824)
    expect(noneIncoming({ since: NOW - HOLD_MS, moved: ENOUGH_BYTES }, NOW)).toBe(true)
  })

  it.each([
    ['a run that started lately', { since: NOW - HOLD_MS + 1, moved: 100 * ENOUGH_BYTES }],
    ['an idle one, however long', { since: NOW - 100 * HOLD_MS, moved: ENOUGH_BYTES - 1 }],
    ['no wait', undefined],
  ])('is none for %s', (_, wait) => {
    expect(noneIncoming(wait, NOW)).toBe(false)
  })
})
