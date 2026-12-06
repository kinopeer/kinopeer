import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { getProwlarrStatus } from '../api/prowlarr'
import { loadClientData, storeClientData } from '../api/qbittorrent/webui'
import { getServerSettings, type ServerSettings } from '../api/settings'
import { HEARTBEAT_CHECK_MS, HEARTBEAT_EVERY_MS } from '../logic/heartbeat'
import { captureUsage, usageAllowed } from './usage'
import { HEARTBEAT_STAMP_KEY, startWebuiHeartbeat } from './webuiHeartbeat'

vi.mock('./usage', () => ({ captureUsage: vi.fn(), usageAllowed: vi.fn() }))
vi.mock('../api/qbittorrent/webui', async (original) => ({ ...(await original()), loadClientData: vi.fn(), storeClientData: vi.fn() }))
vi.mock('../api/prowlarr', async (original) => ({ ...(await original()), getProwlarrStatus: vi.fn() }))
vi.mock('../api/settings', async (original) => ({ ...(await original()), getServerSettings: vi.fn() }))

const NOW = Date.UTC(2026, 11, 6, 12)

/** The WebUI build's settings as qBittorrent keeps them: the user's own TMDB key, sequential download on. */
const SETTINGS = {
  tmdb: { configured: true, source: 'saved', fallback: null },
  prowlarr: { configured: true, source: 'saved', serverKey: false, address: { source: 'saved' } },
  qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
  downloads: { sequential: true },
  telemetry: { errors: { on: true, source: 'saved' }, usage: { on: true, source: 'saved' } },
} as unknown as ServerSettings

/** What the heartbeat says with those settings, 42 torrents, qBittorrent 5.2.0 and Prowlarr's 7 indexers. */
const PROPERTIES = {
  install_method: 'webui',
  qbittorrent_version: 'v5.2.0',
  prowlarr_version: '1.30.2.4939',
  indexers: '6-10',
  torrents: '11-100',
  own_tmdb_key: true,
  telegram: false,
  push: false,
  live_activities: false,
  kinopeer_login: false,
  error_reports: true,
  start_paused: false,
  sequential: true,
  first_last_pieces: false,
  notify_by_default: false,
  media_names: false,
  tmdb_ids: false,
}

let stamp: unknown

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  stamp = undefined
  vi.mocked(usageAllowed).mockReset().mockReturnValue(true)
  vi.mocked(captureUsage).mockReset()
  vi.mocked(loadClientData).mockReset().mockImplementation(async () => (stamp === undefined ? {} : { [HEARTBEAT_STAMP_KEY]: stamp }))
  vi.mocked(storeClientData).mockReset().mockImplementation(async (data) => {
    stamp = data[HEARTBEAT_STAMP_KEY]
  })
  vi.mocked(getServerSettings).mockReset().mockResolvedValue(SETTINGS)
  vi.mocked(getProwlarrStatus).mockReset().mockResolvedValue({ version: '1.30.2.4939', indexers: 7 })
})

afterEach(() => {
  vi.useRealTimers()
})

/** A heartbeat over a poll whose answers the test hands out (`answer`), 42 torrents each unless given. */
function setup(answered = true) {
  let listener = () => {}
  let torrents: number | undefined = answered ? 42 : undefined
  const unwatch = vi.fn()
  const stop = startWebuiHeartbeat({
    watch: (next) => {
      listener = next
      return unwatch
    },
    torrents: () => torrents,
    qbittorrentVersion: 'v5.2.0',
  })
  onTestFinished(stop)
  const answer = async (count = 42) => {
    torrents = count
    listener()
    await vi.advanceTimersByTimeAsync(0)
  }
  return { stop, unwatch, answer }
}

describe('startWebuiHeartbeat', () => {
  it("sends the heartbeat once the poll has answered, stamped in qBittorrent's store", async () => {
    const { answer } = setup(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(loadClientData).not.toHaveBeenCalled()
    await answer()
    expect(loadClientData).toHaveBeenCalledExactlyOnceWith([HEARTBEAT_STAMP_KEY])
    expect(storeClientData).toHaveBeenCalledExactlyOnceWith({ [HEARTBEAT_STAMP_KEY]: NOW })
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('heartbeat', PROPERTIES)
  })

  it('stamps before it queues the event, so another browser checking meanwhile finds the stamp', async () => {
    let stored: () => void = () => {}
    vi.mocked(storeClientData).mockImplementation(() => new Promise((resolve) => (stored = () => resolve())))
    setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(storeClientData).toHaveBeenCalled()
    expect(captureUsage).not.toHaveBeenCalled()
    stored()
    await vi.advanceTimersByTimeAsync(0)
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('sends nothing within a day of the last, and reads no facts for it', async () => {
    stamp = NOW - HEARTBEAT_EVERY_MS + 1
    setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(getServerSettings).not.toHaveBeenCalled()
    expect(getProwlarrStatus).not.toHaveBeenCalled()
    expect(storeClientData).not.toHaveBeenCalled()
    expect(captureUsage).not.toHaveBeenCalled()
  })

  it('sends once the last is a day old', async () => {
    stamp = NOW - HEARTBEAT_EVERY_MS
    setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('takes a stamp that is no time as none', async () => {
    stamp = 'yesterday'
    setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('checks again at most every hour while the poll goes on', async () => {
    stamp = NOW
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    await answer()
    expect(loadClientData).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS - 1)
    await answer()
    expect(loadClientData).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await answer()
    expect(loadClientData).toHaveBeenCalledTimes(2)
  })

  it('checks again at once when the clock was set back', async () => {
    stamp = NOW
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    vi.setSystemTime(NOW - HEARTBEAT_CHECK_MS)
    await answer()
    expect(loadClientData).toHaveBeenCalledTimes(2)
  })

  it('checks nothing while usage statistics may not be sent, and checks at the next answer once they may', async () => {
    vi.mocked(usageAllowed).mockReturnValue(false)
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(loadClientData).not.toHaveBeenCalled()
    vi.mocked(usageAllowed).mockReturnValue(true)
    await answer()
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('stamps and sends nothing when they stop being allowed while the facts are read, and checks again at once when they may', async () => {
    let settings: (value: ServerSettings) => void = () => {}
    vi.mocked(getServerSettings).mockImplementationOnce(() => new Promise((resolve) => (settings = resolve)))
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    vi.mocked(usageAllowed).mockReturnValue(false)
    settings(SETTINGS)
    await vi.advanceTimersByTimeAsync(0)
    expect(storeClientData).not.toHaveBeenCalled()
    expect(captureUsage).not.toHaveBeenCalled()
    vi.mocked(usageAllowed).mockReturnValue(true)
    await answer()
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the stamp is not kept, says so in the log, and tries again an hour later', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(storeClientData).mockRejectedValueOnce(new Error('store full'))
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(captureUsage).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    await answer()
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the stamp cannot be read, and says so in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(loadClientData).mockRejectedValueOnce(new Error('no answer'))
    setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(storeClientData).not.toHaveBeenCalled()
    expect(captureUsage).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('goes without what it cannot read: Prowlarr not set up, the settings not answering', async () => {
    vi.mocked(getProwlarrStatus).mockRejectedValue(new Error('no address'))
    vi.mocked(getServerSettings).mockRejectedValue(new Error('no answer'))
    setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('heartbeat', { install_method: 'webui', qbittorrent_version: 'v5.2.0', torrents: '11-100' })
  })

  it("counts the poll's torrents as they are at the check", async () => {
    const { answer } = setup(false)
    await answer(0)
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('heartbeat', expect.objectContaining({ torrents: '0' }))
  })

  it('starts no second check while one is on its way', async () => {
    vi.mocked(loadClientData).mockImplementationOnce(() => new Promise(() => {}))
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    await answer()
    expect(loadClientData).toHaveBeenCalledTimes(1)
  })

  it('queues nothing once stopped, not even for a check that answers after, and stops following the poll', async () => {
    let load: (data: Record<string, unknown>) => void = () => {}
    vi.mocked(loadClientData).mockImplementationOnce(() => new Promise((resolve) => (load = resolve)))
    const { stop, unwatch } = setup()
    await vi.advanceTimersByTimeAsync(0)
    stop()
    load({})
    await vi.advanceTimersByTimeAsync(0)
    // Nor asks Prowlarr or the store for the facts.
    expect(getProwlarrStatus).not.toHaveBeenCalled()
    expect(storeClientData).not.toHaveBeenCalled()
    expect(captureUsage).not.toHaveBeenCalled()
    expect(unwatch).toHaveBeenCalledTimes(1)
  })

  it('stamps and queues nothing when stopped while the facts are read', async () => {
    let settings: (value: ServerSettings) => void = () => {}
    vi.mocked(getServerSettings).mockImplementationOnce(() => new Promise((resolve) => (settings = resolve)))
    const { stop } = setup()
    await vi.advanceTimersByTimeAsync(0)
    stop()
    settings(SETTINGS)
    await vi.advanceTimersByTimeAsync(0)
    expect(storeClientData).not.toHaveBeenCalled()
    expect(captureUsage).not.toHaveBeenCalled()
  })
})
