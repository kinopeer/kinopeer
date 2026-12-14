import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerSettings } from '../api/settings/types'
import { DEFAULT_SETTINGS } from '../settings/settings'
import { FACT_TIMEOUT_MS, factOf, heartbeatDue, sameUtcDay, heartbeatProperties, indexerBucket, torrentBucket } from './heartbeat'
import { allowedProperties } from './usageEvents'
import { timeoutReason } from './withTimeout'

/** An install with nothing set up: Kinopeer's shared TMDB key, no channel, no login, no default saved. */
const BARE: ServerSettings = {
  tmdb: { configured: true, source: 'shared', fallback: null },
  prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
  qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
  downloads: null,
}

/** Everything set up and every default on. */
const FULL: ServerSettings = {
  ...BARE,
  tmdb: { configured: true, source: 'saved', fallback: 'shared' },
  downloads: { movieCategory: 'Movies', tvCategory: 'TV', startPaused: true, sequential: true, firstLastPieces: true, notify: true, mediaNames: true, tmdbIds: true },
  auth: { enabled: true, source: 'saved' },
  telegram: { bot: 'kinopeer_bot', chat: { name: 'Home', type: 'private' }, refused: null },
  push: { devices: 2 },
  liveActivity: { device: 'device-1', refused: null },
  telemetry: { errors: { on: true, source: null }, usage: { on: true, source: null }, installId: '6f1c1c0e-2b1a-4c55-9a43-0d3a3f0b9e11', noticed: true, dismissed: true },
}

describe('torrentBucket', () => {
  it.each([
    [0, '0'],
    [1, '1-10'],
    [10, '1-10'],
    [11, '11-100'],
    [100, '11-100'],
    [101, '101+'],
  ])('puts %i torrents in %s', (count, bucket) => {
    expect(torrentBucket(count)).toBe(bucket)
  })
})

describe('indexerBucket', () => {
  it.each([
    [0, '0'],
    [1, '1'],
    [2, '2-5'],
    [5, '2-5'],
    [6, '6-10'],
    [10, '6-10'],
    [11, '11+'],
  ])('puts %i indexers in %s', (count, bucket) => {
    expect(indexerBucket(count)).toBe(bucket)
  })
})

describe('heartbeatProperties', () => {
  it('says how the install is set up, with every count as a range', () => {
    expect(heartbeatProperties({ installMethod: 'umbrel', settings: FULL, qbittorrentVersion: '5.1.2', prowlarr: { version: '1.30.2.4939', indexers: 7 }, torrents: 42 })).toEqual({
      install_method: 'umbrel',
      qbittorrent_version: '5.1.2',
      prowlarr_version: '1.30.2.4939',
      indexers: '6-10',
      torrents: '11-100',
      own_tmdb_key: true,
      telegram: true,
      push: true,
      live_activities: true,
      kinopeer_login: true,
      error_reports: true,
      start_paused: true,
      sequential: true,
      first_last_pieces: true,
      notify_by_default: true,
      media_names: true,
      tmdb_ids: true,
    })
  })

  it("says FlareSolverr's facts with each count as a range, when Prowlarr's proxies and statuses were read", () => {
    const flaresolverr = { proxy: true, needing: 3, untagged: 2, untaggedOnHold: 1 }
    expect(heartbeatProperties({ installMethod: 'compose', prowlarr: { version: '2.0.5.5160', indexers: 4, flaresolverr } })).toEqual({
      install_method: 'compose',
      prowlarr_version: '2.0.5.5160',
      indexers: '2-5',
      flaresolverr_proxy: true,
      flaresolverr_indexers: '2-5',
      flaresolverr_untagged: '2-5',
      flaresolverr_untagged_on_hold: '1',
    })
  })

  it("leaves FlareSolverr's facts out when only Prowlarr's version and indexers were read", () => {
    expect(Object.keys(heartbeatProperties({ installMethod: 'docker', prowlarr: { version: '2.0.5.5160', indexers: 0 } }))).toEqual(['install_method', 'prowlarr_version', 'indexers'])
  })

  it('says no for each switch an install with nothing set up has', () => {
    const properties = heartbeatProperties({ installMethod: 'docker', settings: BARE })
    expect(Object.entries(properties).filter(([, value]) => value !== false)).toEqual([['install_method', 'docker']])
  })

  it("counts TMDB_API_KEY as a key of the user's own, and Kinopeer's shared key not", () => {
    expect(heartbeatProperties({ installMethod: 'docker', settings: { ...BARE, tmdb: { configured: true, source: 'env', fallback: null } } }).own_tmdb_key).toBe(true)
    expect(heartbeatProperties({ installMethod: 'docker', settings: { ...BARE, tmdb: { configured: false, source: null, fallback: null } } }).own_tmdb_key).toBe(false)
  })

  it('says Telegram is set up only once a chat is chosen, push only with a device, and the rest only when on', () => {
    const properties = heartbeatProperties({
      installMethod: 'docker',
      settings: {
        ...BARE,
        telegram: { bot: 'kinopeer_bot', chat: null, refused: null },
        push: { devices: 0 },
        liveActivity: { device: null, refused: null },
        auth: { enabled: false },
        telemetry: { ...FULL.telemetry!, errors: { on: false, source: 'saved' } },
      },
    })
    expect([properties.telegram, properties.push, properties.live_activities, properties.kinopeer_login, properties.error_reports]).toEqual([false, false, false, false, false])
  })

  const DEFAULTS = [
    ['startPaused', 'start_paused'],
    ['sequential', 'sequential'],
    ['firstLastPieces', 'first_last_pieces'],
    ['notify', 'notify_by_default'],
    ['mediaNames', 'media_names'],
    ['tmdbIds', 'tmdb_ids'],
  ] as const

  it.each(DEFAULTS)('says each download default on its own: %s alone on is %s alone', (field, property) => {
    const properties = heartbeatProperties({ installMethod: 'docker', settings: { ...BARE, downloads: { [field]: true } } })
    const on = DEFAULTS.map(([, each]) => each).filter((each) => properties[each])
    expect(on).toEqual([property])
  })

  it('says no torrents as a range of its own', () => {
    expect(heartbeatProperties({ installMethod: 'docker', torrents: 0 }).torrents).toBe('0')
  })

  it('leaves out what the sender could not read', () => {
    expect(heartbeatProperties({ installMethod: 'webui' })).toStrictEqual({ install_method: 'webui' })
  })

  it("starts each download default where the app's do, off", () => {
    const defaults = [DEFAULT_SETTINGS.startPaused, DEFAULT_SETTINGS.sequential, DEFAULT_SETTINGS.firstLastPieces, DEFAULT_SETTINGS.notify, DEFAULT_SETTINGS.mediaNames, DEFAULT_SETTINGS.tmdbIds]
    expect(defaults).toEqual([false, false, false, false, false, false])
  })

  it('gives only what the event contract allows, each as it is', () => {
    const properties = heartbeatProperties({ installMethod: 'umbrel', settings: FULL, qbittorrentVersion: '5.1.2', prowlarr: { version: '1.30.2.4939', indexers: 7 }, torrents: 42 })
    expect(allowedProperties('heartbeat', properties)).toEqual(properties)
  })
})

describe('factOf', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('gives what the read answers', async () => {
    await expect(factOf(async () => '5.1.2')).resolves.toBe('5.1.2')
  })

  it('gives nothing for a read that fails', async () => {
    await expect(factOf(() => Promise.reject(new Error('no address')))).resolves.toBeUndefined()
  })

  it('gives the read up for time with a TimeoutError, so the call it aborts reads as a timeout', async () => {
    let given: AbortSignal | undefined
    void factOf((signal) => {
      given = signal
      return new Promise<string>(() => {})
    })
    await vi.advanceTimersByTimeAsync(FACT_TIMEOUT_MS)
    expect(given?.reason).toMatchObject({ name: 'TimeoutError', message: timeoutReason().message })
  })

  it('gives nothing for a read that takes longer than the time', async () => {
    const fact = factOf(() => new Promise<string>(() => {}))
    await vi.advanceTimersByTimeAsync(FACT_TIMEOUT_MS)
    await expect(fact).resolves.toBeUndefined()
  })

  it("aborts the read's requests once the time is up, not before (round 1)", async () => {
    let given: AbortSignal | undefined
    void factOf((signal) => {
      given = signal
      return new Promise<string>(() => {})
    })
    await vi.advanceTimersByTimeAsync(FACT_TIMEOUT_MS - 1)
    expect(given?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(given?.aborted).toBe(true)
  })

  it('waits for a read up to the time', async () => {
    const fact = factOf(() => new Promise<string>((resolve) => setTimeout(() => resolve('late'), FACT_TIMEOUT_MS - 1)))
    await vi.advanceTimersByTimeAsync(FACT_TIMEOUT_MS - 1)
    await expect(fact).resolves.toBe('late')
  })
})

describe('heartbeatDue', () => {
  const NOW = Date.UTC(2026, 11, 6, 12)

  it('is due with no stamp, or one from an earlier UTC day, however close', () => {
    expect(heartbeatDue(undefined, NOW)).toBe(true)
    expect(heartbeatDue(Date.UTC(2026, 11, 5, 23, 59, 59, 999), Date.UTC(2026, 11, 6))).toBe(true)
  })

  it('is not due on the same UTC day, a stamp a little ahead of this clock included', () => {
    expect(heartbeatDue(Date.UTC(2026, 11, 6), NOW)).toBe(false)
    expect(heartbeatDue(NOW + 60_000, NOW)).toBe(false)
  })

  it('is due when the stamp is from a later UTC day, a clock set wrong', () => {
    expect(heartbeatDue(Date.UTC(2026, 11, 7), NOW)).toBe(true)
  })
})

describe('sameUtcDay', () => {
  it('tells days apart at UTC midnight', () => {
    expect(sameUtcDay(Date.UTC(2026, 11, 6), Date.UTC(2026, 11, 6, 23, 59, 59, 999))).toBe(true)
    expect(sameUtcDay(Date.UTC(2026, 11, 6), Date.UTC(2026, 11, 5, 23, 59, 59, 999))).toBe(false)
  })
})
