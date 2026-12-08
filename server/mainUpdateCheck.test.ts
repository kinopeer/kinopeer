import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerSettings } from '../src/api/settings/types.ts'
import { createApp, dataStores, kinopeerServer, loadStores } from './main.ts'
import { updateCheck } from './updateCheck.ts'
import { VERSION } from './version.ts'

// How the jobs start the update check is checked on its start, mocked, so no test asks GitHub; its
// checks are server/updateCheck.test.ts's, through a fake fetch.
vi.mock('./updateCheck.ts', async (actual) => ({
  ...(await actual<typeof import('./updateCheck.ts')>()),
  updateCheck: vi.fn(() => ({ start: startCheck, available: () => found })),
}))
const stopCheck = vi.fn()
const startCheck = vi.fn(() => stopCheck)
let found: string | null = null

let root: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'kinopeer-update-check-'))
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

beforeEach(() => {
  vi.mocked(updateCheck).mockClear()
  startCheck.mockClear()
  stopCheck.mockClear()
  found = null
})

const BASE = { TMDB_PROXY_URL: '', KINOPEER_AUTH: 'off' }

async function settingsOf(env: Record<string, string>, dir: string, options: { checkout?: boolean } = {}): Promise<ServerSettings> {
  const stores = dataStores(join(root, dir))
  await loadStores(stores)
  const app = createApp(root, kinopeerServer({ ...BASE, ...env }, stores, options))
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve))
  try {
    return (await (await fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/api/settings`)).json()) as ServerSettings
  } finally {
    await new Promise((resolve) => app.close(resolve))
  }
}

describe("the server's update check (#715)", () => {
  it('starts with the jobs and stops with them, asking only while the switch is on and settings.json was read', async () => {
    const dir = join(root, 'jobs')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), '{"updateCheck":false}')
    const stores = dataStores(dir)
    const kinopeer = kinopeerServer({ ...BASE, KINOPEER_INSTALL: 'compose' }, stores)
    expect(updateCheck).toHaveBeenCalledOnce()
    const [{ current, allowed }] = vi.mocked(updateCheck).mock.calls[0]
    expect(current).toBe(VERSION)
    // Not read yet: a switch saved off would read as on.
    expect(allowed()).toBe(false)
    await loadStores(stores)
    expect(allowed()).toBe(false)
    await stores.settings.update({ updateCheck: true })
    expect(allowed()).toBe(true)

    expect(startCheck).not.toHaveBeenCalled()
    const stop = kinopeer.startJobs()
    expect(startCheck).toHaveBeenCalledOnce()
    await stop()
    expect(stopCheck).toHaveBeenCalledOnce()
  })

  it('asks nothing while settings.json can’t be read, where a switch saved off would read as on', async () => {
    const dir = join(root, 'unreadable')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), '{ "updateCheck": false, }')
    const stores = dataStores(dir)
    kinopeerServer(BASE, stores)
    const [{ allowed }] = vi.mocked(updateCheck).mock.calls[0]
    await loadStores(stores)
    expect(stores.settings.unreadable).toBe(true)
    expect(allowed()).toBe(false)
  })

  it('follows KINOPEER_UPDATE_CHECK over the switch saved', async () => {
    const stores = dataStores(join(root, 'env'))
    await loadStores(stores)
    kinopeerServer({ ...BASE, KINOPEER_UPDATE_CHECK: 'off' }, stores)
    const [{ allowed }] = vi.mocked(updateCheck).mock.calls[0]
    await stores.settings.update({ updateCheck: true })
    expect(allowed()).toBe(false)
  })

  it('refuses to start with KINOPEER_UPDATE_CHECK set to anything but on or off', () => {
    expect(() => kinopeerServer({ ...BASE, KINOPEER_UPDATE_CHECK: 'disabled' }, dataStores(join(root, 'typo')))).toThrow(/KINOPEER_UPDATE_CHECK/)
  })

  it('says what the check found in the settings, for the image on its own and for Compose', async () => {
    found = '9.0.0'
    expect((await settingsOf({}, 'docker')).updates).toEqual({ check: { on: true, source: null }, install: 'docker', available: '9.0.0' })
    expect((await settingsOf({ KINOPEER_INSTALL: 'compose' }, 'compose')).updates).toEqual({ check: { on: true, source: null }, install: 'compose', available: '9.0.0' })
  })

  it.each([
    ['Umbrel', { KINOPEER_INSTALL: 'umbrel' }],
    ['TrueNAS', { KINOPEER_INSTALL: 'truenas' }],
    ['Unraid', { KINOPEER_INSTALL: 'unraid' }],
    ['an install method it doesn’t know', { KINOPEER_INSTALL: 'nas' }],
    ['an edge build', { KINOPEER_COMMIT: 'abc1234' }],
  ])('makes no check and says none on %s', async (_, env) => {
    expect((await settingsOf(env, `none-${Object.values(env)[0]}`)).updates).toBeUndefined()
    expect(updateCheck).not.toHaveBeenCalled()
  })

  it("starts no check from a checkout's Vite servers, which still show its switch", async () => {
    const stop = kinopeerServer(BASE, dataStores(join(root, 'checkout')), { checkout: true }).startJobs()
    expect(startCheck).not.toHaveBeenCalled()
    await stop()
    expect((await settingsOf({}, 'checkout-settings', { checkout: true })).updates).toMatchObject({ check: { on: true }, install: 'docker' })
  })
})
