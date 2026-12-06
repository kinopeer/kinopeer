import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { dataStores, kinopeerServer, loadStores } from './main.ts'
import { startHeartbeat } from './usage.ts'

// The heartbeat sends nothing without Kinopeer's PostHog key, which the repository doesn't have
// yet (#668), so how the jobs start it is checked on its start, apart from the other server tests.
vi.mock('./usage.ts', async (actual) => ({ ...(await actual<typeof import('./usage.ts')>()), startHeartbeat: vi.fn(() => stopHeartbeat) }))
const stopHeartbeat = vi.fn()

let root: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'kinopeer-heartbeat-'))
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe("the server's jobs", () => {
  it('start the usage heartbeat with the telemetry consent and the facts of this install, and stop it', async () => {
    const stores = dataStores(join(root, 'on'))
    await loadStores(stores)
    const kinopeer = kinopeerServer({ TMDB_PROXY_URL: '', KINOPEER_AUTH: 'off', KINOPEER_INSTALL: 'umbrel' }, stores)
    const stop = kinopeer.startJobs()
    expect(startHeartbeat).toHaveBeenCalledOnce()
    const [{ consent, facts }] = vi.mocked(startHeartbeat).mock.calls[0]
    expect(consent).toBe(kinopeer.telemetry.consent)
    // qBittorrent and Prowlarr have no address here: only what the server knows by itself.
    const read = await facts()
    expect(read).toMatchObject({ installMethod: 'umbrel', qbittorrentVersion: undefined, torrents: undefined, prowlarr: undefined })
    expect(read.settings?.tmdb).toEqual({ configured: false, source: null, fallback: null })
    await stop()
    expect(stopHeartbeat).toHaveBeenCalledOnce()
  })

  it("start no heartbeat from a checkout's Vite servers", async () => {
    vi.mocked(startHeartbeat).mockClear()
    const stop = kinopeerServer({ TMDB_PROXY_URL: '', KINOPEER_AUTH: 'off' }, dataStores(join(root, 'off')), { heartbeat: false }).startJobs()
    expect(startHeartbeat).not.toHaveBeenCalled()
    await stop()
  })
})
