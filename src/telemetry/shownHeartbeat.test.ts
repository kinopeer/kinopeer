import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as qbittorrent from '../api/qbittorrent'
import type { ShownEvent } from '../logic/usageCapture'
import { SHOWN_HEARTBEAT_PATH } from '../logic/heartbeat'
import { HeartbeatUnavailableError, loadShownHeartbeat } from './shownHeartbeat'
import { captureUsage, forgetShownUsage, startUsageStatistics } from './usage'
import { readWebuiHeartbeatFacts } from './webuiHeartbeat'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof qbittorrent>()),
  getAppVersion: vi.fn(async () => '5.1.2'),
  getTorrents: vi.fn(async () => [{}, {}, {}]),
}))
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
  it('reads what the server says it sent or would send', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(SHOWN))
    expect(await loadShownHeartbeat()).toEqual(SHOWN)
    expect(String(fetchMock.mock.calls[0][0])).toBe(SHOWN_HEARTBEAT_PATH)
  })

  it('is nothing where the server sends none (a checkout, no project key)', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(null))
    expect(await loadShownHeartbeat()).toBeUndefined()
  })

  it.each([
    ['a failure', () => Response.json({ error: 'unknown' }, { status: 500 })],
    ['an answer that is no JSON (the app answered for a server without the route)', () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })],
  ])('says Kinopeer did not answer with it on %s', async (_, answer) => {
    fetchMock.mockResolvedValueOnce(answer())
    await expect(loadShownHeartbeat()).rejects.toBeInstanceOf(HeartbeatUnavailableError)
  })

  it('says Kinopeer did not answer when nothing answered', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(loadShownHeartbeat()).rejects.toBeInstanceOf(HeartbeatUnavailableError)
  })

  it('gives up as the sheet closes, rather than saying Kinopeer did not answer', async () => {
    const controller = new AbortController()
    fetchMock.mockImplementationOnce((_, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))))
    const loading = loadShownHeartbeat({}, controller.signal)
    controller.abort()
    await expect(loading).rejects.toHaveProperty('name', 'AbortError')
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

  it("gives qBittorrent's list up as the sheet closes", async () => {
    startUsage()
    const controller = new AbortController()
    await loadShownHeartbeat({ torrents: () => undefined }, controller.signal)
    expect(vi.mocked(qbittorrent.getTorrents).mock.calls[0][1]).toBe(controller.signal)
  })
})
