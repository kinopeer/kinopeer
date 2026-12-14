import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { statusDirect } from '../api/prowlarr/direct'
import { loadClientData, storeClientData } from '../api/qbittorrent/webui'
import { getServerSettings, type ServerSettings } from '../api/settings'
import { FACT_TIMEOUT_MS, HEARTBEAT_CHECK_MS } from '../logic/heartbeat'
import { sharedRequests } from '../logic/sharedRequests'
import { captureUsage, usageAllowed } from './usage'
import { HEARTBEAT_STAMP_KEY, readWebuiHeartbeatFacts, startWebuiHeartbeat } from './webuiHeartbeat'

vi.mock('./usage', () => ({ captureUsage: vi.fn(), usageAllowed: vi.fn() }))
vi.mock('../api/qbittorrent/webui', async (original) => ({ ...(await original()), loadClientData: vi.fn(), storeClientData: vi.fn() }))
vi.mock('../api/prowlarr/direct', async (original) => ({ ...(await original()), statusDirect: vi.fn() }))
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
  qbittorrent_version: '5.2.0',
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
  // Queued only while allowed, as the page's capture does.
  vi.mocked(captureUsage).mockReset().mockImplementation(() => vi.mocked(usageAllowed)())
  vi.mocked(loadClientData).mockReset().mockImplementation(async () => (stamp === undefined ? {} : { [HEARTBEAT_STAMP_KEY]: stamp }))
  vi.mocked(storeClientData).mockReset().mockImplementation(async (data) => {
    stamp = data[HEARTBEAT_STAMP_KEY]
  })
  vi.mocked(getServerSettings).mockReset().mockResolvedValue(SETTINGS)
  vi.mocked(statusDirect).mockReset().mockResolvedValue({ version: '1.30.2.4939', indexers: 7 })
})

afterEach(() => {
  vi.useRealTimers()
})

/** A heartbeat over a poll whose answers the test hands out (`answer`), 42 torrents each unless given. */
function setup(answered = true) {
  let listener = () => {}
  let torrents: number | undefined = answered ? 42 : undefined
  const unwatch = vi.fn()
  const count = vi.fn(() => torrents)
  const stop = startWebuiHeartbeat({
    watch: (next) => {
      listener = next
      return unwatch
    },
    torrents: count,
    qbittorrentVersion: '5.2.0',
  })
  onTestFinished(stop)
  const answer = async (count = 42) => {
    torrents = count
    listener()
    await vi.advanceTimersByTimeAsync(0)
  }
  return { stop, unwatch, answer, count }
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
    // Given up with the fact, so Prowlarr's requests don't stay open past its time (round 1).
    expect(statusDirect).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), { flaresolverr: true })
  })

  it('stamps only once the event is queued, so a heartbeat the capture dropped leaves no stamp', async () => {
    setup()
    await vi.advanceTimersByTimeAsync(0)
    const [captured] = vi.mocked(captureUsage).mock.invocationCallOrder
    const [stored] = vi.mocked(storeClientData).mock.invocationCallOrder
    expect(captured).toBeLessThan(stored)
  })

  it('reads the stamp no more that UTC day once this page sent one, and again the next', async () => {
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(captureUsage).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(Date.UTC(2026, 11, 7) - 1 - NOW)
    await answer()
    expect(loadClientData).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await answer()
    expect(loadClientData).toHaveBeenCalledTimes(2)
  })

  it("reads the stamp no more that UTC day once it finds another browser's of today (round 2)", async () => {
    stamp = Date.UTC(2026, 11, 6, 9)
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    await answer()
    expect(loadClientData).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(Date.UTC(2026, 11, 7) - NOW - HEARTBEAT_CHECK_MS)
    await answer()
    expect(loadClientData).toHaveBeenCalledTimes(2)
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('stamps the time the event is dated, so facts that come past UTC midnight keep both on one day (round 2)', async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 6, 23, 59, 59))
    vi.mocked(getServerSettings).mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(SETTINGS), 2000)))
    setup()
    await vi.advanceTimersByTimeAsync(2000)
    expect(storeClientData).toHaveBeenCalledExactlyOnceWith({ [HEARTBEAT_STAMP_KEY]: Date.UTC(2026, 11, 7, 0, 0, 1) })
  })

  it("waits from the day the event is dated, so a stamp not kept past UTC midnight brings no second that day (round 3)", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.setSystemTime(Date.UTC(2026, 11, 6, 23, 59, 59))
    vi.mocked(getServerSettings).mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(SETTINGS), 2000)))
    vi.mocked(storeClientData).mockRejectedValueOnce(new Error('store full'))
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_CHECK_MS)
    await answer()
    expect(captureUsage).toHaveBeenCalledTimes(1)
    expect(loadClientData).toHaveBeenCalledTimes(1)
  })

  // Which stamp is due is heartbeatDue's (src/logic/heartbeat.test.ts); this is the page's own
  // hourly check, which midnight cuts short.
  it('checks at once past UTC midnight, rather than an hour after the last check', async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 6, 23, 50))
    stamp = Date.UTC(2026, 11, 6, 9)
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(captureUsage).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    await answer()
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  // Not the day's edge, which heartbeatDue's tests hold: that a stamp not due reads nothing more.
  it('sends nothing on the UTC day of the last, and reads no facts for it', async () => {
    stamp = Date.UTC(2026, 11, 6, 9)
    setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(loadClientData).toHaveBeenCalledExactlyOnceWith([HEARTBEAT_STAMP_KEY])
    expect(getServerSettings).not.toHaveBeenCalled()
    expect(statusDirect).not.toHaveBeenCalled()
    expect(storeClientData).not.toHaveBeenCalled()
    expect(captureUsage).not.toHaveBeenCalled()
  })

  it('sends on a day the WebUI is opened for half an hour, a little before the time of the last (round 1)', async () => {
    stamp = Date.UTC(2026, 11, 5, 9)
    vi.setSystemTime(Date.UTC(2026, 11, 6, 8, 58))
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    for (let minute = 0; minute < 30; minute += 1) {
      await vi.advanceTimersByTimeAsync(60_000)
      await answer()
    }
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('takes a stamp that is no number as none, text of a time today included (round 2)', async () => {
    stamp = String(NOW)
    setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('checks again at most every hour while the poll goes on', async () => {
    // A stamp that can't be read sends nothing, so each check is the gate's to let through.
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(loadClientData).mockRejectedValue(new Error('no answer'))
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

  it('checks again at once when the clock was set back, however little', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(loadClientData).mockRejectedValue(new Error('no answer'))
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    vi.setSystemTime(NOW - 1)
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
    vi.mocked(usageAllowed).mockReturnValue(true)
    await answer()
    expect(storeClientData).toHaveBeenCalledTimes(1)
    expect(captureUsage).toHaveLastReturnedWith(true)
  })

  it('keeps the event queued when the stamp is not kept, says so in the log, and sends no second from this page that day', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(storeClientData).mockRejectedValueOnce(new Error('store full'))
    const { answer } = setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(captureUsage).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("didn't keep its stamp"), expect.any(Error))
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
    vi.mocked(statusDirect).mockRejectedValue(new Error('no address'))
    vi.mocked(getServerSettings).mockRejectedValue(new Error('no answer'))
    setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('heartbeat', { install_method: 'webui', qbittorrent_version: '5.2.0', torrents: '11-100' })
  })

  it('counts the torrents only for a check that runs, not on each of the poll\'s answers', async () => {
    stamp = NOW
    const { answer, count } = setup()
    await vi.advanceTimersByTimeAsync(0)
    await answer()
    await answer()
    expect(count).toHaveBeenCalledTimes(1)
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
    expect(statusDirect).not.toHaveBeenCalled()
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

describe('readWebuiHeartbeatFacts', () => {
  it("gives up the settings' shared request to qBittorrent with the fact it leaves out for time (#760)", async () => {
    sharedRequests.clear()
    onTestFinished(() => sharedRequests.clear())
    const signals: AbortSignal[] = []
    vi.mocked(getServerSettings).mockImplementation((signal) => {
      if (signal) signals.push(signal)
      return new Promise(() => {})
    })
    const facts = readWebuiHeartbeatFacts('5.2.0', 42)
    await vi.advanceTimersByTimeAsync(FACT_TIMEOUT_MS - 1)
    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect((await facts).settings).toBeUndefined()
    // The heartbeat was its last waiter, so the request stops, read as given up for time…
    expect(signals[0]?.aborted).toBe(true)
    expect(signals[0]?.reason).toMatchObject({ name: 'TimeoutError' })
    // …and the key forgets it: the next read asks qBittorrent anew.
    void readWebuiHeartbeatFacts('5.2.0', 42)
    await vi.advanceTimersByTimeAsync(0)
    expect(getServerSettings).toHaveBeenCalledTimes(2)
  })
})
