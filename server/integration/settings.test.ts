import { afterEach, describe, expect, it, vi } from 'vitest'
import { SettingsError, changeAllowedHosts, findAddresses, forgetInstallId, getServerSettings, saveDownloadDefaults, forgetProwlarrKey, forgetTmdbKey, dismissTelemetry, noticeTelemetry, saveProwlarrKey, saveQbittorrentLogin, saveTelemetry, setQbittorrentPassword, saveTmdbKey, saveUpdateCheck } from '../../src/api/settings/client.ts'
import { setUpPassword } from '../../src/api/auth/index.ts'
import { resetTelemetry } from '../../src/api/settings/telemetryState.ts'
import { getProwlarrStatus } from '../../src/api/prowlarr/client.ts'
import { NoAddressError, getAppVersion } from '../../src/api/qbittorrent/client.ts'
import { MIN_QBITTORRENT_PASSWORD_LENGTH } from '../../src/api/settings/types.ts'
import { MIN_QBITTORRENT_PASSWORD_LENGTH as SERVER_MIN_QBITTORRENT_PASSWORD_LENGTH } from '../settings.ts'
import { fakeProwlarr, fakeQbittorrent } from '../test/fakes.ts'
import { NO_NETWORKS, startKinopeer, stopKinopeer } from '../test/integration.ts'

afterEach(async () => {
  await stopKinopeer()
})

describe('settings client through /api/settings', () => {
  it('reads where each secret comes from, never the secret', async () => {
    const { responses } = await startKinopeer()
    await expect(getServerSettings()).resolves.toEqual({
      tmdb: { configured: true, source: 'env', fallback: 'env' },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: null,
      auth: { enabled: false },
      telegram: { bot: null, chat: null, refused: null },
      push: { devices: 0 },
      liveActivity: { device: null, refused: null },
      notifications: false,
      incoming: { hidden: false, publishedPort: null },
      telemetry: { errors: { on: true, source: null }, usage: { on: true, source: null }, installId: null, noticed: false, dismissed: false },
      updates: { check: { on: true, source: null }, install: 'docker', available: null },
      allowedHosts: { any: false, env: [], saved: [], refused: [] },
    })
    expect(await responses[0].text()).not.toMatch(/good-key|pass word/)
  })

  it('saves a TMDB key the server has checked with TMDB', async () => {
    const { tmdb, stores } = await startKinopeer({ env: { TMDB_API_KEY: undefined } })
    await expect(saveTmdbKey('good-key')).resolves.toMatchObject({ tmdb: { configured: true, source: 'saved', fallback: null } })
    expect(tmdb.seen).toEqual([{ url: '/3/authentication?api_key=good-key', authorization: undefined, cookie: undefined }])
    expect(stores.settings.current.tmdbApiKey).toBe('good-key')
    await expect(getServerSettings()).resolves.toMatchObject({ tmdb: { configured: true, source: 'saved', fallback: null } })
  })

  it('keeps a saved TMDB key when nothing else would serve TMDB', async () => {
    const { stores } = await startKinopeer({ env: { TMDB_API_KEY: undefined } })
    await saveTmdbKey('good-key')

    await expect(forgetTmdbKey()).rejects.toMatchObject({ status: 409, code: 'no-server-key' })
    expect(stores.settings.current.tmdbApiKey).toBe('good-key')
  })

  it('saves a Prowlarr key that then wins over a stale PROWLARR_API_KEY', async () => {
    const { prowlarr, stores } = await startKinopeer({ env: { PROWLARR_API_KEY: 'stale-key' } })
    await expect(getProwlarrStatus()).rejects.toThrow()
    await expect(saveProwlarrKey('wrong-key')).rejects.toMatchObject({ status: 422, code: 'invalid-key' })

    await expect(saveProwlarrKey(prowlarr.apiKey)).resolves.toMatchObject({ prowlarr: { configured: true, source: 'saved', serverKey: true } })
    expect(stores.settings.current.prowlarrApiKey).toBe(prowlarr.apiKey)
    await expect(getProwlarrStatus()).resolves.toMatchObject({ indexers: expect.any(Number) })

    await expect(forgetProwlarrKey()).resolves.toMatchObject({ prowlarr: { source: 'env' } })
    expect(stores.settings.current.prowlarrApiKey).toBeUndefined()
    await expect(getProwlarrStatus()).rejects.toThrow()
  })

  it('passes on why the server refused a key', async () => {
    const { stores } = await startKinopeer()
    await expect(saveTmdbKey('bad-key')).rejects.toMatchObject({ status: 422, code: 'invalid-key' })
    expect(stores.settings.current.tmdbApiKey).toBeUndefined()

    await startKinopeer({ env: { TMDB_API_URL: 'http://127.0.0.1:9/3' } })
    await expect(saveTmdbKey('good-key')).rejects.toMatchObject({ status: 502, code: 'unreachable' })
  })

  it('saves a qBittorrent login the server has tried, and passes refusals on', async () => {
    const { qbittorrent, stores, responses } = await startKinopeer({ env: { QBITTORRENT_USERNAME: undefined, QBITTORRENT_PASSWORD: undefined } })
    await expect(saveQbittorrentLogin('admin', 'pass word')).resolves.toMatchObject({ qbittorrent: { configured: true, source: 'saved' } })
    expect(qbittorrent.logins()).toBe(1)
    expect(stores.settings.current).toMatchObject({ qbittorrentUsername: 'admin', qbittorrentPassword: 'pass word' })
    expect(await responses[0].text()).not.toContain('pass word')

    await expect(saveQbittorrentLogin('banned', 'x')).rejects.toMatchObject({ status: 429, code: 'banned' })
    await expect(saveQbittorrentLogin('admin', 'wrong')).rejects.toMatchObject({ status: 422, code: 'invalid-credentials' })
    expect(stores.settings.current.qbittorrentPassword).toBe('pass word')

    await startKinopeer({ env: { QBITTORRENT_URL: undefined } })
    await expect(saveQbittorrentLogin('admin', 'x')).rejects.toMatchObject({ status: 503, code: 'not-configured' })
  })

  it('sets qBittorrent’s own password, so the server still signs in once qBittorrent restarts (#800)', async () => {
    const { qbittorrent, stores, responses } = await startKinopeer({ env: { KINOPEER_AUTH: undefined, QBITTORRENT_USERNAME: undefined, QBITTORRENT_PASSWORD: undefined } })
    await setUpPassword('correct horse')
    await saveQbittorrentLogin('admin', 'pass word')
    expect(MIN_QBITTORRENT_PASSWORD_LENGTH).toBe(SERVER_MIN_QBITTORRENT_PASSWORD_LENGTH)

    await expect(setQbittorrentPassword('pass word', 'x'.repeat(MIN_QBITTORRENT_PASSWORD_LENGTH - 1))).rejects.toMatchObject({ status: 400, code: 'too-short' })
    await expect(setQbittorrentPassword('wrong', 'chosen pass')).rejects.toMatchObject({ status: 422, code: 'invalid-password' })
    await setQbittorrentPassword('pass word', 'chosen pass')
    expect(qbittorrent.password()).toBe('chosen pass')
    expect(stores.settings.current.qbittorrentPassword).toBe('chosen pass')
    expect(await responses.at(-1)!.text()).not.toContain('chosen pass')

    // qBittorrent restarted: its sessions are gone, and the server signs in with the new password.
    qbittorrent.sessions.clear()
    const logins = qbittorrent.logins()
    await expect(getAppVersion()).resolves.toBe('5.2.4')
    expect(qbittorrent.logins()).toBe(logins + 1)
  })

  it('says when qBittorrent refuses the address’s port, and saves nothing (#508)', async () => {
    // Its Web UI on 8080, published on the fake's own port: Host header validation refuses the login.
    const { stores } = await startKinopeer({ qbittorrent: { webUiPort: 8080 }, env: { QBITTORRENT_USERNAME: undefined, QBITTORRENT_PASSWORD: undefined } })
    await expect(saveQbittorrentLogin('admin', 'pass word')).rejects.toMatchObject({ status: 502, code: 'host-refused' })
    expect(stores.settings.current.qbittorrentPassword).toBeUndefined()
  })

  it('patches only the download defaults given, so two devices’ changes both stay', async () => {
    const { stores } = await startKinopeer()
    await expect(saveDownloadDefaults({ startPaused: true, movieCategory: null })).resolves.toMatchObject({
      downloads: { startPaused: true, movieCategory: null },
    })
    await expect(saveDownloadDefaults({ sequential: true })).resolves.toMatchObject({
      downloads: { startPaused: true, movieCategory: null, sequential: true },
    })
    expect(stores.settings.current.downloads).toEqual({ startPaused: true, movieCategory: null, sequential: true })
  })

  it('turns the update check off and on (#715), refusing it while the environment sets it', async () => {
    const { stores } = await startKinopeer()
    await expect(saveUpdateCheck(false)).resolves.toMatchObject({ updates: { check: { on: false, source: 'saved' }, install: 'docker', available: null } })
    expect(stores.settings.current.updateCheck).toBe(false)
    await expect(saveUpdateCheck(true)).resolves.toMatchObject({ updates: { check: { on: true, source: 'saved' } } })
    await stopKinopeer()
    await startKinopeer({ env: { KINOPEER_UPDATE_CHECK: 'off' } })
    await expect(saveUpdateCheck(true)).rejects.toMatchObject({ status: 409, code: 'env-update-check' })
  })

  it('adds and removes an allowed address, and names the refusal of one it can’t take (#745)', async () => {
    const { stores } = await startKinopeer()
    await expect(changeAllowedHosts({ add: 'machine.tail1234.ts.net' })).resolves.toMatchObject({ allowedHosts: { saved: ['machine.tail1234.ts.net'] } })
    expect(stores.settings.current.allowedHosts).toEqual(['machine.tail1234.ts.net'])
    await expect(changeAllowedHosts({ add: '.lan' })).rejects.toMatchObject({ status: 422, code: 'too-broad' })
    await expect(changeAllowedHosts({ remove: 'machine.tail1234.ts.net' })).resolves.toMatchObject({ allowedHosts: { saved: [] } })
  })

  it('turns a telemetry switch off, refusing one the environment sets (#641)', async () => {
    const { stores } = await startKinopeer({ env: { KINOPEER_ERROR_REPORTS: 'on' } })
    await expect(saveTelemetry({ usage: false })).resolves.toMatchObject({
      telemetry: { errors: { on: true, source: 'env' }, usage: { on: false, source: 'saved' }, installId: null, noticed: false, dismissed: false },
    })
    await expect(saveTelemetry({ errors: false })).rejects.toMatchObject({ status: 409, code: 'env-telemetry' })
    expect(stores.settings.current.telemetry).toEqual({ usage: false })
  })

  it('resets the install ID for a new one the server keeps, refusing while it can’t read settings.json (#642)', async () => {
    const { stores } = await startKinopeer()
    const settings = await forgetInstallId()
    expect(settings.telemetry?.installId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(stores.settings.current.installId).toBe(settings.telemetry?.installId)

    await startKinopeer({ settingsFile: '{ "telemetry": { "errors": false }, }' })
    const error = await forgetInstallId().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(SettingsError)
    expect(error).toMatchObject({ status: 409, code: 'unreadable' })
  })

  it('keeps the install told about telemetry, which the settings then say, refusing while it can’t read settings.json (#641)', async () => {
    const { stores } = await startKinopeer()
    await noticeTelemetry()
    expect(stores.settings.current.telemetryNoticed).toBe(true)
    await expect(getServerSettings()).resolves.toMatchObject({ telemetry: { noticed: true } })

    // Another visit: this one has told the install already, and asks no more.
    resetTelemetry()
    await startKinopeer({ settingsFile: '{ "telemetry": { "errors": false }, }' })
    const error = await noticeTelemetry().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(SettingsError)
    expect(error).toMatchObject({ status: 409, code: 'unreadable' })
  })

  it('keeps Downloads’ line about telemetry dismissed and the install told, which the settings then say (#679)', async () => {
    const { stores } = await startKinopeer()
    await dismissTelemetry()
    expect(stores.settings.current).toMatchObject({ telemetryNoticed: true, telemetryDismissed: true })
    await expect(getServerSettings()).resolves.toMatchObject({ telemetry: { noticed: true, dismissed: true } })
  })

  it('says qBittorrent has no address, then saves the ones the app sends with a login and a key', async () => {
    // Beyond Umbrel: the login on, and no address in the environment. qBittorrent's auth bypass lets
    // the server in without a login, as a Compose install seeds it.
    const { qbittorrent, prowlarr, stores } = await startKinopeer({
      env: { KINOPEER_AUTH: undefined, QBITTORRENT_URL: undefined, PROWLARR_URL: undefined },
      qbittorrent: { authBypass: true },
    })
    await setUpPassword('correct horse')
    await expect(getAppVersion()).rejects.toBeInstanceOf(NoAddressError)
    await expect(getServerSettings()).resolves.toMatchObject({ qbittorrent: { address: { source: null } }, prowlarr: { address: { source: null } } })

    await expect(saveQbittorrentLogin('', '', `${qbittorrent.base}/`)).resolves.toMatchObject({
      qbittorrent: { address: { source: 'saved', url: qbittorrent.base } },
    })
    await expect(getAppVersion()).resolves.toBe('5.2.4')
    await expect(saveProwlarrKey(prowlarr.apiKey, prowlarr.base)).resolves.toMatchObject({
      prowlarr: { configured: true, source: 'saved', address: { source: 'saved', url: prowlarr.base } },
    })
    await expect(getProwlarrStatus()).resolves.toMatchObject({ indexers: expect.any(Number) })
    expect(stores.settings.current).toMatchObject({ qbittorrentUrl: qbittorrent.base, prowlarrUrl: prowlarr.base })
    // A save without an address leaves the saved one as it is.
    await saveProwlarrKey(prowlarr.apiKey)
    expect(stores.settings.current.prowlarrUrl).toBe(prowlarr.base)
  })

  it('says when the data directory is not writable', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await startKinopeer({ writableData: false })
    const error = await saveDownloadDefaults({ sequential: true }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(SettingsError)
    expect(error).toMatchObject({ status: 500, code: 'storage' })
  })
})

describe('Find through the real server (#511)', () => {
  const port = (base: string) => Number(new URL(base).port)

  it('finds qBittorrent and Prowlarr on their ports where the app can save an address', async () => {
    const [qbittorrent, prowlarr] = await Promise.all([fakeQbittorrent(), fakeProwlarr()])
    await startKinopeer({
      env: { KINOPEER_AUTH: undefined, QBITTORRENT_URL: undefined, PROWLARR_URL: undefined },
      find: { system: NO_NETWORKS, ports: { qbittorrent: [port(qbittorrent.base)], prowlarr: [port(prowlarr.base)] } },
    })
    await setUpPassword('correct horse')
    await expect(findAddresses('qbittorrent')).resolves.toEqual([qbittorrent.base.replace('127.0.0.1', 'localhost')])
    await expect(findAddresses('prowlarr')).resolves.toEqual([prowlarr.base.replace('127.0.0.1', 'localhost')])
  })

  it('refuses where the environment sets the address', async () => {
    await startKinopeer({ env: { KINOPEER_AUTH: undefined } })
    await setUpPassword('correct horse')
    await expect(findAddresses('qbittorrent')).rejects.toMatchObject({ status: 409, code: 'env-address' })
  })
})
