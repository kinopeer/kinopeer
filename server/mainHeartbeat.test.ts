import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { TORRENTS } from '../src/test/fixtures.ts'
import { dataStores, kinopeerServer, loadStores } from './main.ts'
import { closeServers, fakeQbittorrent } from './test/fakes.ts'
import { serverHeartbeat } from './usage.ts'

// How the jobs start the heartbeat is checked on its start, mocked, so no test sends to Kinopeer's
// PostHog project; its checks and sends are server/usage.test.ts's, through a fake fetch.
vi.mock('./usage.ts', async (actual) => ({
  ...(await actual<typeof import('./usage.ts')>()),
  serverHeartbeat: vi.fn(() => ({ start: startHeartbeat, shown: vi.fn() })),
}))
// The update check's start is mainUpdateCheck.test.ts's, where it's mocked too, so no test here asks GitHub.
vi.mock('./updateCheck.ts', async (actual) => ({
  ...(await actual<typeof import('./updateCheck.ts')>()),
  updateCheck: () => ({ start: () => () => {}, available: () => null }),
}))
const stopHeartbeat = vi.fn()
const startHeartbeat = vi.fn(() => stopHeartbeat)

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
    const kinopeer = kinopeerServer({ TMDB_PROXY_URL: '', KINOPEER_AUTH: 'off', KINOPEER_INSTALL: 'umbrel' }, stores, { official: true })
    expect(serverHeartbeat).toHaveBeenCalledOnce()
    expect(vi.mocked(serverHeartbeat).mock.calls[0][0].silent).toBe(false)
    expect(startHeartbeat).not.toHaveBeenCalled()
    const stop = kinopeer.startJobs()
    expect(startHeartbeat).toHaveBeenCalledOnce()
    const [{ consent, facts }] = vi.mocked(serverHeartbeat).mock.calls[0]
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
    vi.mocked(serverHeartbeat).mockClear()
    startHeartbeat.mockClear()
    const stores = dataStores(join(root, 'qbittorrent'))
    await loadStores(stores)
    const env = { TMDB_PROXY_URL: '', KINOPEER_AUTH: 'off', QBITTORRENT_URL: qbt.base, QBITTORRENT_USERNAME: 'admin', QBITTORRENT_PASSWORD: 'pass word' }
    const stop = kinopeerServer(env, stores).startJobs()
    const [{ facts }] = vi.mocked(serverHeartbeat).mock.calls[0]
    expect(await facts()).toMatchObject({ qbittorrentVersion: '5.2.4', torrents: TORRENTS.length })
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
    vi.mocked(serverHeartbeat).mockClear()
    startHeartbeat.mockClear()
    const stores = dataStores(join(root, `prowlarr-${asked}-${Object.keys(env).join('-')}`))
    await loadStores(stores)
    const stop = kinopeerServer({ TMDB_PROXY_URL: '', KINOPEER_AUTH: 'off', ...env }, stores).startJobs()
    const [{ facts }] = vi.mocked(serverHeartbeat).mock.calls[0]
    const read = await facts()
    // Every list answers one enabled indexer, so the proxies' and statuses' lists hold nothing FlareSolverr's.
    const flaresolverr = { proxy: false, needing: 0, untagged: 0, untaggedOnHold: 0 }
    expect(read.prowlarr).toEqual(asked ? { version: '1.30.2.4939', indexers: 1, flaresolverr } : undefined)
    expect(fetch.mock.calls.some(([url]) => new URL(String(url)).host === 'prowlarr.test')).toBe(asked)
    await stop()
  })

  it("start no heartbeat where the build isn't an official one (#838)", async () => {
    vi.mocked(serverHeartbeat).mockClear()
    startHeartbeat.mockClear()
    const stop = kinopeerServer({ TMDB_PROXY_URL: '', KINOPEER_AUTH: 'off' }, dataStores(join(root, 'off'))).startJobs()
    // Told to be silent, so its start starts no checks and Settings shows none as going (server/usage.test.ts).
    expect(vi.mocked(serverHeartbeat).mock.calls[0][0].silent).toBe(true)
    await stop()
  })
})
