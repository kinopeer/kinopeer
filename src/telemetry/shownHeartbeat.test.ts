import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as qbittorrent from '../api/qbittorrent'
import type { ShownEvent } from '../logic/usageCapture'
import { getShownHeartbeat } from '../api/settings/shownHeartbeat'
import { FACT_TIMEOUT_MS } from '../logic/heartbeat'
import { loadShownHeartbeat } from './shownHeartbeat'
import { captureUsage, forgetShownUsage, startUsageStatistics } from './usage'
import { readWebuiHeartbeatFacts } from './webuiHeartbeat'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof qbittorrent>()),
  getAppVersion: vi.fn(async () => '5.1.2'),
  getTorrents: vi.fn(async () => [{}, {}, {}]),
}))
vi.mock('../api/settings/shownHeartbeat', () => ({ getShownHeartbeat: vi.fn() }))
vi.mock('./webuiHeartbeat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./webuiHeartbeat')>()),
  readWebuiHeartbeatFacts: vi.fn(async (qbittorrentVersion: string | undefined, torrents: number | undefined) => ({
    installMethod: 'webui',
    qbittorrentVersion,
    torrents,
  })),
}))

const INSTALL_ID = '6f1c1c0e-2b1a-4c55-9a43-0d3a3f0b9e11'
const SHOWN: ShownEvent = {
  event: { event: 'heartbeat', distinct_id: INSTALL_ID, timestamp: '2026-12-06T10:00:00.000Z', properties: { install_method: 'docker' } },
  sentAt: '2026-12-06T10:00:05.000Z',
}

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

/** The page's usage statistics started, with usage statistics on or off. */
function startUsage(usage = true) {
  const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
  onTestFinished(startUsageStatistics({ consent: { current: () => ({ usage, installId: INSTALL_ID }), follow: () => () => {} }, apiKey: 'phc_test', fetch: send }))
  return send
}

// What one test's page sent isn't shown in the next's.
beforeEach(() => {
  forgetShownUsage()
})

describe("loadShownHeartbeat in the server's build", () => {
  it('has the server say it, as the sheet asks it', async () => {
    vi.mocked(getShownHeartbeat).mockResolvedValueOnce(SHOWN)
    const controller = new AbortController()
    expect(await loadShownHeartbeat({ torrents: () => 1 }, controller.signal)).toEqual(SHOWN)
    expect(getShownHeartbeat).toHaveBeenCalledWith(controller.signal)
    expect(readWebuiHeartbeatFacts).not.toHaveBeenCalled()
  })
})

describe('loadShownHeartbeat in the WebUI build', () => {
  beforeEach(() => {
    vi.stubGlobal('__WEBUI__', true)
  })

  it("shows the page's own heartbeat, waiting or sent, asking nothing", async () => {
    startUsage()
    captureUsage('heartbeat', { install_method: 'webui', torrents: '0' })
    expect(await loadShownHeartbeat()).toEqual({ event: expect.objectContaining({ event: 'heartbeat' }) })
    expect(readWebuiHeartbeatFacts).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("makes one from the facts read now, with the poll's count, as it would go", async () => {
    startUsage(false)
    const shown = await loadShownHeartbeat({ torrents: () => 12 })
    expect(readWebuiHeartbeatFacts).toHaveBeenCalledWith('5.1.2', 12)
    expect(qbittorrent.getTorrents).not.toHaveBeenCalled()
    expect(shown).toEqual({
      event: expect.objectContaining({ distinct_id: INSTALL_ID, properties: expect.objectContaining({ install_method: 'webui', qbittorrent_version: '5.1.2', torrents: '11-100' }) }),
    })
  })

  it("counts qBittorrent's torrents itself when no poll has answered", async () => {
    startUsage()
    await loadShownHeartbeat({ torrents: () => undefined })
    expect(readWebuiHeartbeatFacts).toHaveBeenCalledWith('5.1.2', 3)
  })

  it('leaves a fact out that could not be read, as the heartbeat would', async () => {
    startUsage()
    vi.mocked(qbittorrent.getAppVersion).mockRejectedValueOnce(new Error('no answer'))
    await loadShownHeartbeat({ torrents: () => 1 })
    expect(readWebuiHeartbeatFacts).toHaveBeenCalledWith(undefined, 1)
  })

  it('is nothing where the page sends no usage statistics at all, asking nothing', async () => {
    expect(await loadShownHeartbeat({ torrents: () => undefined })).toBeUndefined()
    expect(qbittorrent.getTorrents).not.toHaveBeenCalled()
    expect(readWebuiHeartbeatFacts).not.toHaveBeenCalled()
  })

  it("gives qBittorrent's list up as the sheet closes, and reads no more facts for it", async () => {
    startUsage()
    const controller = new AbortController()
    let listSignal: AbortSignal | undefined
    vi.mocked(qbittorrent.getTorrents).mockImplementationOnce((_, signal) => {
      listSignal = signal
      return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
    })
    const loading = loadShownHeartbeat({ torrents: () => undefined }, controller.signal)
    await vi.waitFor(() => expect(listSignal).toBeDefined())
    controller.abort()
    await expect(loading).rejects.toHaveProperty('name', 'AbortError')
    expect(listSignal?.aborted).toBe(true)
    expect(listSignal?.reason).toBe(controller.signal.reason)
    expect(readWebuiHeartbeatFacts).not.toHaveBeenCalled()
  })

  it("sends qBittorrent's list already given up for a sheet closed before it was asked", async () => {
    startUsage()
    const controller = new AbortController()
    controller.abort()
    let abortedAtCall: boolean | undefined
    vi.mocked(qbittorrent.getTorrents).mockImplementationOnce(async (_, signal) => {
      abortedAtCall = signal?.aborted
      throw new DOMException('Aborted', 'AbortError')
    })
    await expect(loadShownHeartbeat({ torrents: () => undefined }, controller.signal)).rejects.toHaveProperty('name', 'AbortError')
    expect(abortedAtCall).toBe(true)
  })

  it("gives qBittorrent's list up by the facts' time limit, with the sheet open", async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    startUsage()
    let listSignal: AbortSignal | undefined
    vi.mocked(qbittorrent.getTorrents).mockImplementationOnce((_, signal) => {
      listSignal = signal
      return new Promise(() => {})
    })
    const loading = loadShownHeartbeat({ torrents: () => undefined }, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(FACT_TIMEOUT_MS)
    await loading
    expect(listSignal?.aborted).toBe(true)
    // The facts' limit's own reason, so the call reads as a timeout rather than a cancel.
    expect(listSignal?.reason).toMatchObject({ name: 'TimeoutError' })
    expect(readWebuiHeartbeatFacts).toHaveBeenCalledWith('5.1.2', undefined)
  })
})
