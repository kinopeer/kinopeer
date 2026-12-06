import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { TORRENTS } from '../src/test/fixtures.ts'
import { dataStores, kinopeerServer, loadStores } from './main.ts'
import { closeServers, fakeQbittorrent } from './test/fakes.ts'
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
  await closeServers()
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

  it("read qBittorrent's version and torrents for the heartbeat through the server's session", async () => {
    const qbt = await fakeQbittorrent()
    vi.mocked(startHeartbeat).mockClear()
    const stores = dataStores(join(root, 'qbittorrent'))
    await loadStores(stores)
    const env = { TMDB_PROXY_URL: '', KINOPEER_AUTH: 'off', QBITTORRENT_URL: qbt.base, QBITTORRENT_USERNAME: 'admin', QBITTORRENT_PASSWORD: 'pass word' }
    const stop = kinopeerServer(env, stores).startJobs()
    const [{ facts }] = vi.mocked(startHeartbeat).mock.calls[0]
    expect(await facts()).toMatchObject({ qbittorrentVersion: 'v5.2.4', torrents: TORRENTS.length })
    await stop()
  })

  it.each([
    ['its address and key', { PROWLARR_URL: 'http://prowlarr.test', PROWLARR_API_KEY: 'k' }, true],
    ['its address alone', { PROWLARR_URL: 'http://prowlarr.test' }, false],
    ['its key alone', { PROWLARR_API_KEY: 'k' }, false],
  ])("read Prowlarr's status for the heartbeat with %s set, and only then", async (_, env, asked) => {
    const fetch = vi.fn(async (url: string | URL | Request) =>
      Response.json(String(url).endsWith('/api/v1/system/status') ? { version: '1.30.2.4939' } : [{ enable: true }]),
    )
    vi.stubGlobal('fetch', fetch)
    vi.mocked(startHeartbeat).mockClear()
    const stores = dataStores(join(root, `prowlarr-${asked}-${Object.keys(env).join('-')}`))
    await loadStores(stores)
    const stop = kinopeerServer({ TMDB_PROXY_URL: '', KINOPEER_AUTH: 'off', ...env }, stores).startJobs()
    const [{ facts }] = vi.mocked(startHeartbeat).mock.calls[0]
    const read = await facts()
    expect(read.prowlarr).toEqual(asked ? { version: '1.30.2.4939', indexers: 1 } : undefined)
    expect(fetch.mock.calls.some(([url]) => new URL(String(url)).host === 'prowlarr.test')).toBe(asked)
    await stop()
  })

  it("start no heartbeat from a checkout's Vite servers", async () => {
    vi.mocked(startHeartbeat).mockClear()
    const stop = kinopeerServer({ TMDB_PROXY_URL: '', KINOPEER_AUTH: 'off' }, dataStores(join(root, 'off')), { heartbeat: false }).startJobs()
    expect(startHeartbeat).not.toHaveBeenCalled()
    await stop()
  })
})
