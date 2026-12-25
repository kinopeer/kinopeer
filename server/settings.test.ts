import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerSettings } from '../src/api/settings/types.ts'
import {
  SettingsStore,
  TEST_ACTIVITY_KEEP_S,
  prowlarrAddress,
  prowlarrKey,
  qbittorrentAddress,
  qbittorrentCredentials,
  settingsMiddleware,
  tmdbKey,
  type SettingsConfig,
  type StoredLiveActivity,
  type StoredTelegram,
} from './settings.ts'
import type { Container } from './container.ts'
import type { FindSystem } from './find.ts'
import { NO_NETWORKS } from './test/integration.ts'
import { RefusedHosts, allowedHosts } from './hostCheck.ts'
import { FAILURES_PER_LOCK, FIRST_LOCK_MS, LoginThrottle } from './loginThrottle.ts'
import { NOTIFY_DEVICE, NOTIFY_TOKEN, fakeNotifyApp, OTHER_TELEGRAM_TOKEN, RENEWED_TELEGRAM_TOKEN, TELEGRAM_TOKEN, UNKNOWN_TELEGRAM_TOKEN, abandon, closeServers, CLOSED_ADDRESS, sendWithHost, fakeProwlarr, fakeQbittorrent, fakeTelegram, fakeTmdb, listen, serve, settlesWithin, silentService } from './test/fakes.ts'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kinopeer-settings-'))
})

afterEach(async () => {
  await closeServers()
  await rm(dir, { recursive: true, force: true })
})

/** Kinopeer's side: the middleware under test, with the environment a test wants. */
function kinopeer(
  store: SettingsStore,
  options: {
    envKey?: string
    apiBase?: string
    timeoutMs?: number
    checkTimeoutMs?: number
    proxy?: string
    qbittorrentUrl?: string
    envUser?: string
    auth?: SettingsConfig['auth']
    envTelemetry?: SettingsConfig['envTelemetry']
    updates?: SettingsConfig['updates']
    hosts?: SettingsConfig['hosts']
  } = {},
) {
  return serve(
    settingsMiddleware({
      store,
      envTmdbApiKey: options.envKey,
      tmdbApiBase: options.apiBase,
      tmdbTimeoutMs: options.timeoutMs,
      checkTimeoutMs: options.checkTimeoutMs,
      tmdbProxy: options.proxy,
      envQbittorrentUrl: options.qbittorrentUrl,
      envQbittorrent: { username: options.envUser, password: 'adminadmin' },
      auth: options.auth,
      envTelemetry: options.envTelemetry,
      updates: options.updates,
      hosts: options.hosts,
    }),
  )
}

/**
 * Has the server's own limit of `ms` (`AbortSignal.timeout(ms)`) run out once `reached` resolves, not
 * by the clock: a busy machine can use up a short limit before the call has reached the service, which
 * then has no connection to see closed (#841). Vitest puts the real one back after each test.
 */
function limitEndsOnce(reached: Promise<void>, ms: number): void {
  const limit = new AbortController()
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((asked) => (asked === ms ? limit.signal : timeout(asked)))
  void reached.then(() => limit.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')))
}

/** The PUT a browser sends to save `body` in Settings. */
function saving(body: unknown, contentType = 'application/json'): RequestInit {
  return { method: 'PUT', headers: { 'Content-Type': contentType }, body: JSON.stringify(body) }
}

function putKey(app: string, apiKey: unknown, contentType = 'application/json') {
  return fetch(`${app}/api/settings/tmdb`, saving({ apiKey }, contentType))
}

describe('SettingsStore', () => {
  it('starts empty, saves atomically to settings.json readable only by the server, and reads it back', async () => {
    const store = new SettingsStore(join(dir, 'nested'))
    expect(await store.load()).toEqual({})

    await store.update({ tmdbApiKey: 'abc' })

    const path = join(dir, 'nested', 'settings.json')
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ tmdbApiKey: 'abc' })
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect(await new SettingsStore(join(dir, 'nested')).load()).toEqual({ tmdbApiKey: 'abc' })
  })

  it('treats a broken file as empty', async () => {
    await writeFile(join(dir, 'settings.json'), '{ not json')
    expect(await new SettingsStore(dir).load()).toEqual({})
  })
})

describe('tmdbKey', () => {
  it('prefers the saved key over the environment', async () => {
    const store = new SettingsStore(dir)
    await store.load()
    expect(tmdbKey(store, undefined)).toBeUndefined()
    expect(tmdbKey(store, ' env-key ')).toBe('env-key')
    await store.update({ tmdbApiKey: 'saved-key' })
    expect(tmdbKey(store, 'env-key')).toBe('saved-key')
  })
})

describe('qbittorrentCredentials', () => {
  it('prefers the saved login over the environment', async () => {
    const store = new SettingsStore(dir)
    await store.load()
    expect(qbittorrentCredentials(store, {})).toBeUndefined()
    expect(qbittorrentCredentials(store, { username: 'admin', password: 'adminadmin' })).toEqual({
      username: 'admin',
      password: 'adminadmin',
    })
    await store.update({ qbittorrentUsername: 'me', qbittorrentPassword: 'secret' })
    expect(qbittorrentCredentials(store, { username: 'admin', password: 'adminadmin' })).toEqual({
      username: 'me',
      password: 'secret',
    })
  })
})

function putLogin(app: string, body: unknown) {
  return fetch(`${app}/api/settings/qbittorrent`, saving(body))
}

describe('settingsMiddleware: qBittorrent login', () => {
  it('says no username for a login of spaces, which is none', async () => {
    const store = new SettingsStore(dir)
    await store.update({ qbittorrentUsername: '   ', qbittorrentPassword: 'secret' })
    // Behind Kinopeer's login, where a saved one's username is sent.
    const app = await kinopeer(store, { auth: () => ({ enabled: true, source: 'saved' }) })
    expect(((await (await fetch(`${app}/api/settings`)).json()) as ServerSettings).qbittorrent).toEqual({ configured: false, source: null, address: { source: null } })
  })

  it('logs in before saving the login, and never echoes it', async () => {
    const qbt = await fakeQbittorrent()
    const store = new SettingsStore(dir)
    const app = await kinopeer(store, { qbittorrentUrl: `${qbt.base}/`, envUser: 'admin' })
    expect(((await (await fetch(`${app}/api/settings`)).json()) as ServerSettings).qbittorrent).toEqual({ configured: true, source: 'env', address: { source: 'env' } })

    const response = await putLogin(app, { username: ' admin ', password: 'pass word' })

    expect(response.status).toBe(200)
    const text = await response.text()
    // No username with Kinopeer's own login off, where no password form is offered (with it on: › saves
    // qBittorrent’s address with the login it checked there…), and never the environment's (above).
    expect(JSON.parse(text).qbittorrent).toEqual({ configured: true, source: 'saved', address: { source: 'env' } })
    expect(text).not.toContain('pass word')
    expect(qbittorrentCredentials(store, undefined)).toEqual({ username: 'admin', password: 'pass word' })
  })

  it('says why qBittorrent refused, and saves nothing', async () => {
    const qbt = await fakeQbittorrent()
    const store = new SettingsStore(dir)
    const app = await kinopeer(store, { qbittorrentUrl: qbt.base })

    const wrong = await putLogin(app, { username: 'admin', password: 'nope' })
    expect(wrong.status).toBe(422)
    expect(await wrong.json()).toEqual({ error: 'invalid-credentials' })
    const banned = await putLogin(app, { username: 'banned', password: 'x' })
    expect(banned.status).toBe(429)
    expect(await banned.json()).toEqual({ error: 'banned' })
    expect(qbittorrentCredentials(store, undefined)).toBeUndefined()
  })

  it('gives up the login with qBittorrent when the browser gives up on saving it', async () => {
    const qbittorrent = await silentService()
    const app = await kinopeer(new SettingsStore(dir), { qbittorrentUrl: qbittorrent.base })

    await abandon(`${app}/api/settings/qbittorrent`, qbittorrent.received, saving({ username: 'admin', password: 'x' }))

    expect(await settlesWithin(qbittorrent.closed, 1000)).toBe(true)
  })

  it('needs a qBittorrent address and both fields', async () => {
    const store = new SettingsStore(dir)
    expect((await putLogin(await kinopeer(store), { username: 'admin', password: '' })).status).toBe(503)
    const qbt = await fakeQbittorrent()
    const app = await kinopeer(store, { qbittorrentUrl: qbt.base })
    expect((await putLogin(app, { password: 'x' })).status).toBe(400)
    expect((await putLogin(app, { username: 'admin' })).status).toBe(400)
    expect(qbt.logins()).toBe(0)
  })

  it('says when qBittorrent refuses the address’s port before the login (#508)', async () => {
    const qbt = await fakeQbittorrent({ webUiPort: 8080 })
    const store = new SettingsStore(dir)
    const response = await putLogin(await kinopeer(store, { qbittorrentUrl: qbt.base }), { username: 'admin', password: 'pass word' })
    expect([response.status, await response.json()]).toEqual([502, { error: 'host-refused' }])
    expect(qbittorrentCredentials(store, undefined)).toBeUndefined()
  })

  it('says when qBittorrent is unreachable, and why where the server can tell (#508)', async () => {
    const refused = await kinopeer(new SettingsStore(dir), { qbittorrentUrl: CLOSED_ADDRESS })
    const response = await putLogin(refused, { username: 'admin', password: 'x' })
    expect([response.status, await response.json()]).toEqual([502, { error: 'unreachable', failure: 'refused' }])

    // Port 1 is one fetch won't connect to ("bad port"), a failure with no cause to name.
    const unknown = await kinopeer(new SettingsStore(dir), { qbittorrentUrl: 'http://127.0.0.1:1' })
    const blocked = await putLogin(unknown, { username: 'admin', password: 'x' })
    expect([blocked.status, await blocked.json()]).toEqual([502, { error: 'unreachable' }])
  })

  it('gives the check up when qBittorrent takes the connection and doesn’t answer in time (#508)', async () => {
    const qbittorrent = await silentService()
    const app = await kinopeer(new SettingsStore(dir), { qbittorrentUrl: qbittorrent.base, checkTimeoutMs: 50 })
    limitEndsOnce(qbittorrent.received, 50)
    const response = await putLogin(app, { username: '', password: '' })
    expect([response.status, await response.json()]).toEqual([502, { error: 'unreachable', failure: 'timeout' }])
    await qbittorrent.closed
  })
})

describe('settingsMiddleware: qBittorrent’s password (#800)', () => {
  const TEMPORARY = 'tmp9Pq2x'
  const CHOSEN = 'chosen pass'

  /** Kinopeer behind its own login with a saved qBittorrent login, and what reached qBittorrent's preferences. */
  async function withSavedLogin(answer: () => Promise<Response> | Response = () => new Response(''), config: Partial<SettingsConfig> = {}) {
    const store = new SettingsStore(dir)
    await store.update({ qbittorrentUsername: 'admin', qbittorrentPassword: TEMPORARY })
    const sent: string[] = []
    const app = await serve(
      settingsMiddleware({
        store,
        auth: () => ({ enabled: true, source: 'saved' }),
        qbittorrentPassword: {
          post: async (path, form) => {
            sent.push(`${path} ${form.toString()}`)
            return answer()
          },
          // A clock that stands still, so the lock's wait is exact however long the requests take.
          throttle: new LoginThrottle(() => 0),
        },
        ...config,
      }),
    )
    return { store, app, sent }
  }

  const putPassword = (app: string, body: unknown) => fetch(`${app}/api/settings/qbittorrent/password`, saving(body))

  it('sets it in qBittorrent, keeps it as the login, and says neither password', async () => {
    const warn = vi.spyOn(console, 'warn')
    const { store, app, sent } = await withSavedLogin()

    const response = await putPassword(app, { current: TEMPORARY, password: CHOSEN })

    expect(response.status).toBe(200)
    const text = await response.text()
    expect(JSON.parse(text).qbittorrent).toEqual({ configured: true, source: 'saved', address: { source: null }, username: 'admin' })
    expect(text).not.toContain(CHOSEN)
    expect(text).not.toContain(TEMPORARY)
    expect(sent).toEqual([`/api/v2/app/setPreferences ${new URLSearchParams({ json: JSON.stringify({ web_ui_password: CHOSEN }) })}`])
    expect(qbittorrentCredentials(store, undefined)).toEqual({ username: 'admin', password: CHOSEN })
    expect(warn).not.toHaveBeenCalled()
  })

  it('asks for the saved password first, and holds back an address that keeps guessing it', async () => {
    const { store, app, sent } = await withSavedLogin()

    const wrong = await putPassword(app, { current: 'not it', password: CHOSEN })
    expect([wrong.status, await wrong.json()]).toEqual([422, { error: 'invalid-password' }])
    for (let i = 1; i < FAILURES_PER_LOCK - 1; i++) await putPassword(app, { current: 'not it', password: CHOSEN })
    const locking = await putPassword(app, { current: 'not it', password: CHOSEN })
    expect([locking.status, await locking.json()]).toEqual([422, { error: 'invalid-password', retryAfterMs: FIRST_LOCK_MS }])
    // Locked: not even the right one is checked now.
    const held = await putPassword(app, { current: TEMPORARY, password: CHOSEN })
    expect(held.status).toBe(429)
    expect(await held.json()).toEqual({ error: 'throttled', retryAfterMs: FIRST_LOCK_MS })

    expect(sent).toEqual([])
    expect(store.current.qbittorrentPassword).toBe(TEMPORARY)
  })

  it('refuses a body without both passwords, a login of spaces, and a server that can’t reach qBittorrent’s preferences', async () => {
    const { app, store, sent } = await withSavedLogin()
    for (const body of [{ password: CHOSEN }, { current: 7, password: CHOSEN }, { current: TEMPORARY }]) {
      const refused = await putPassword(app, body)
      expect([refused.status, await refused.json()]).toEqual([400, { error: 'bad-request' }])
    }
    await store.update({ qbittorrentUsername: '   ' })
    const spaces = await putPassword(app, { current: TEMPORARY, password: CHOSEN })
    expect([spaces.status, await spaces.json()]).toEqual([409, { error: 'no-saved-login' }])
    expect(sent).toEqual([])

    const unwired = await withSavedLogin(undefined, { qbittorrentPassword: undefined })
    const notConfigured = await putPassword(unwired.app, { current: TEMPORARY, password: CHOSEN })
    expect([notConfigured.status, await notConfigured.json()]).toEqual([503, { error: 'not-configured' }])
  })

  it('takes two changes sent at once one after the other, the second checked against the first’s password', async () => {
    // qBittorrent answers the first only once the second has come: both would pass a check made at once.
    let answerFirst!: () => void
    const firstAnswered = new Promise<Response>((resolve) => (answerFirst = () => resolve(new Response(''))))
    const answers = [() => firstAnswered, () => new Response('')]
    const { store, app, sent } = await withSavedLogin(() => answers.shift()!())

    const first = putPassword(app, { current: TEMPORARY, password: CHOSEN })
    const second = putPassword(app, { current: TEMPORARY, password: 'another pass' })
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    answerFirst()

    expect((await first).status).toBe(200)
    const refused = await second
    expect([refused.status, await refused.json()]).toEqual([422, { error: 'invalid-password' }])
    // qBittorrent and settings.json keep the same one.
    expect(sent).toEqual([`/api/v2/app/setPreferences ${new URLSearchParams({ json: JSON.stringify({ web_ui_password: CHOSEN }) })}`])
    expect(store.current.qbittorrentPassword).toBe(CHOSEN)
  })

  it('takes the next change after one that broke off', async () => {
    // qBittorrent's answer breaks off as it's read, inside the change's turn.
    const brokenAnswer = () => new Response(new ReadableStream({ cancel: () => { throw new Error('broke off') } }))
    const answers = [brokenAnswer, () => new Response('')]
    const { app } = await withSavedLogin(() => answers.shift()!())
    expect((await putPassword(app, { current: TEMPORARY, password: CHOSEN })).status).toBe(500)
    expect((await putPassword(app, { current: TEMPORARY, password: CHOSEN })).status).toBe(200)
  })

  it('refuses at once what reads nothing of the saved login, while a change waits for qBittorrent', async () => {
    const { app, sent } = await withSavedLogin(() => new Promise<Response>(() => {}))
    // Never answered: the server's close at the test's end breaks it off.
    void putPassword(app, { current: TEMPORARY, password: CHOSEN }).catch(() => undefined)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    const short = await putPassword(app, { current: TEMPORARY, password: 'short' })
    expect([short.status, await short.json()]).toEqual([400, { error: 'too-short' }])
  })

  it('counts the guesses again from none once the right password came', async () => {
    const { app } = await withSavedLogin(() => new Response('', { status: 400 }))
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < FAILURES_PER_LOCK - 1; i++) {
        const wrong = await putPassword(app, { current: 'not it', password: CHOSEN })
        expect([wrong.status, await wrong.json()]).toEqual([422, { error: 'invalid-password' }])
      }
      // Right, though qBittorrent refuses the new one: the guesses before it are forgiven.
      expect((await putPassword(app, { current: TEMPORARY, password: CHOSEN })).status).toBe(502)
    }
  })

  it('takes a password as short as qBittorrent 5.2 and later do, counted as they count it', async () => {
    const { app, sent } = await withSavedLogin()
    const short = await putPassword(app, { current: TEMPORARY, password: 'five5' })
    expect([short.status, await short.json()]).toEqual([400, { error: 'too-short' }])
    expect(sent).toEqual([])
    // Two emoji are four UTF-16 units, as qBittorrent's QString counts them.
    expect((await putPassword(app, { current: TEMPORARY, password: 'ab😀😀' })).status).toBe(200)
  })

  it('isn’t offered with the login off, or for a login the app didn’t save', async () => {
    const off = await withSavedLogin(undefined, { auth: () => ({ enabled: false }) })
    const refused = await putPassword(off.app, { current: TEMPORARY, password: CHOSEN })
    expect([refused.status, await refused.json()]).toEqual([409, { error: 'auth-off' }])

    const store = new SettingsStore(dir + '-env')
    await mkdir(dir + '-env')
    const env = await serve(
      settingsMiddleware({
        store,
        auth: () => ({ enabled: true, source: 'saved' }),
        envQbittorrentUrl: 'http://qbittorrent:8080',
        envQbittorrent: { username: 'admin', password: TEMPORARY },
        qbittorrentPassword: { post: () => Promise.reject(new Error('not sent')), throttle: new LoginThrottle() },
      }),
    )
    const fromEnv = await putPassword(env, { current: TEMPORARY, password: CHOSEN })
    expect([fromEnv.status, await fromEnv.json()]).toEqual([409, { error: 'no-saved-login' }])
    await rm(dir + '-env', { recursive: true, force: true })

    expect((await putPassword(off.app, { current: TEMPORARY })).status).toBe(400)
    expect(off.sent).toEqual([])
  })

  it('keeps the login it has when qBittorrent doesn’t take the password', async () => {
    const rejected = await withSavedLogin(() => new Response('Forbidden', { status: 403 }))
    const login = await putPassword(rejected.app, { current: TEMPORARY, password: CHOSEN })
    expect([login.status, await login.json()]).toEqual([409, { error: 'login-rejected' }])
    expect(rejected.store.current.qbittorrentPassword).toBe(TEMPORARY)

    const other = await withSavedLogin(() => new Response('', { status: 500 }))
    const failed = await putPassword(other.app, { current: TEMPORARY, password: CHOSEN })
    expect([failed.status, await failed.json()]).toEqual([502, { error: 'not-taken' }])

    const refusedConnection = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
    const gone = await withSavedLogin(() => Promise.reject(refusedConnection))
    const unreachable = await putPassword(gone.app, { current: TEMPORARY, password: CHOSEN })
    expect([unreachable.status, await unreachable.json()]).toEqual([502, { error: 'unreachable', failure: 'refused' }])
    expect(gone.store.current.qbittorrentPassword).toBe(TEMPORARY)
  })

  it('says when qBittorrent took it but Kinopeer didn’t keep it, and logs no password', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { store, app } = await withSavedLogin()
    vi.spyOn(store, 'updateQbittorrentPassword').mockRejectedValueOnce(new Error('EACCES'))
    const unwritten = await putPassword(app, { current: TEMPORARY, password: CHOSEN })
    expect([unwritten.status, await unwritten.json()]).toEqual([500, { error: 'not-kept' }])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(warn.mock.calls)).not.toContain(CHOSEN)
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TEMPORARY)

    // Another device saved another login while qBittorrent was asked: that one stands.
    const raced = await withSavedLogin(async () => {
      await raced.store.update({ qbittorrentUsername: 'someone', qbittorrentPassword: 'theirs!' })
      return new Response('')
    })
    const overtaken = await putPassword(raced.app, { current: TEMPORARY, password: CHOSEN })
    expect([overtaken.status, await overtaken.json()]).toEqual([500, { error: 'not-kept' }])
    expect(qbittorrentCredentials(raced.store, undefined)).toEqual({ username: 'someone', password: 'theirs!' })

    // Each part changed alone is another login too: the username, the password, the address.
    for (const meanwhile of [{ qbittorrentUsername: 'someone' }, { qbittorrentPassword: 'theirs!' }, { qbittorrentUrl: 'http://qbittorrent.test:8080' }]) {
      const same = await withSavedLogin(async () => {
        await same.store.update(meanwhile)
        return new Response('')
      })
      const kept = await putPassword(same.app, { current: TEMPORARY, password: CHOSEN })
      expect([kept.status, await kept.json()]).toEqual([500, { error: 'not-kept' }])
      expect(same.store.current).toMatchObject({ qbittorrentUsername: 'admin', qbittorrentPassword: TEMPORARY, ...meanwhile })
    }
  })
})

describe('settingsMiddleware', () => {
  it('reports where the TMDB key comes from, never the key', async () => {
    const store = new SettingsStore(dir)
    expect(await (await fetch(`${await kinopeer(store)}/api/settings`)).json()).toEqual({
      tmdb: { configured: false, source: null, fallback: null },
      prowlarr: { configured: false, source: null, serverKey: false, address: { source: null } },
      qbittorrent: { configured: false, source: null, address: { source: null } },
      downloads: null,
      auth: { enabled: false },
      telegram: { bot: null, chat: null, refused: null },
      push: { devices: 0 },
      liveActivity: { device: null, refused: null },
      notifications: false,
      telemetry: { errors: { on: true, source: null }, usage: { on: true, source: null }, installId: null, noticed: false, dismissed: false },
    })

    const withEnv = await kinopeer(store, { envKey: 'env-key' })
    const response = await fetch(`${withEnv}/api/settings`)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const text = await response.text()
    expect(JSON.parse(text)).toEqual({
      tmdb: { configured: true, source: 'env', fallback: 'env' },
      prowlarr: { configured: false, source: null, serverKey: false, address: { source: null } },
      qbittorrent: { configured: false, source: null, address: { source: null } },
      downloads: null,
      auth: { enabled: false },
      telegram: { bot: null, chat: null, refused: null },
      push: { devices: 0 },
      liveActivity: { device: null, refused: null },
      notifications: false,
      telemetry: { errors: { on: true, source: null }, usage: { on: true, source: null }, installId: null, noticed: false, dismissed: false },
    })
    expect(text).not.toContain('env-key')
  })

  it('says whether Kinopeer’s own login is on and where its password comes from', async () => {
    const app = await kinopeer(new SettingsStore(dir), { auth: () => ({ enabled: true, source: 'env' }) })
    expect(await (await fetch(`${app}/api/settings`)).json()).toMatchObject({ auth: { enabled: true, source: 'env' } })
  })

  it('reports Kinopeer’s key while the server has none of its own and a proxy to use', async () => {
    const store = new SettingsStore(dir)
    const app = await kinopeer(store, { proxy: 'https://proxy.test/3' })
    const tmdbStatus = async (url: string) => ((await (await fetch(`${url}/api/settings`)).json()) as { tmdb: unknown }).tmdb

    expect(await tmdbStatus(app)).toEqual({ configured: true, source: 'shared', fallback: 'shared' })
    // A blank key in a hand-edited settings.json isn't used (tmdbKey), so it isn't reported either.
    await store.update({ tmdbApiKey: '  ' })
    expect(await tmdbStatus(app)).toEqual({ configured: true, source: 'shared', fallback: 'shared' })
    expect(await tmdbStatus(await kinopeer(store, { proxy: 'https://proxy.test/3', envKey: 'env-key' }))).toEqual({
      configured: true,
      source: 'env',
      fallback: 'env',
    })
    await store.update({ tmdbApiKey: 'saved-key' })
    expect(await tmdbStatus(app)).toEqual({ configured: true, source: 'saved', fallback: 'shared' })
  })

  describe('forgetting the saved TMDB key', () => {
    const forget = (app: string) =>
      fetch(`${app}/api/settings/tmdb`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })

    it.each([
      ['Kinopeer’s key', { proxy: 'https://proxy.test/3' }, { configured: true, source: 'shared', fallback: 'shared' }],
      ['TMDB_API_KEY, even with the proxy on', { proxy: 'https://proxy.test/3', envKey: 'env-key' }, { configured: true, source: 'env', fallback: 'env' }],
    ] as const)('goes back to %s', async (_name, options, expected) => {
      const store = new SettingsStore(dir)
      await store.update({ tmdbApiKey: 'saved-key', prowlarrApiKey: 'prowlarr-key' })
      const app = await kinopeer(store, options)

      const response = await forget(app)

      expect(response.status).toBe(200)
      expect(((await response.json()) as ServerSettings).tmdb).toEqual(expected)
      expect(store.current).toEqual({ prowlarrApiKey: 'prowlarr-key' })
      expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))).toEqual({ prowlarrApiKey: 'prowlarr-key' })
    })

    it('keeps the saved key when nothing else would serve TMDB', async () => {
      const store = new SettingsStore(dir)
      await store.update({ tmdbApiKey: 'saved-key' })
      // A blank TMDB_API_KEY and the proxy turned off (TMDB_PROXY_URL set empty) are no fallback.
      const app = await kinopeer(store, { envKey: '  ', proxy: '' })
      expect((((await (await fetch(`${app}/api/settings`)).json()) as ServerSettings).tmdb)).toEqual({
        configured: true,
        source: 'saved',
        fallback: null,
      })

      const response = await forget(app)

      expect(response.status).toBe(409)
      expect(await response.json()).toEqual({ error: 'no-server-key' })
      expect(tmdbKey(store, undefined)).toBe('saved-key')
    })

    it('forgets the key only on a request marked as JSON', async () => {
      const store = new SettingsStore(dir)
      await store.update({ tmdbApiKey: 'saved-key' })
      const app = await kinopeer(store, { envKey: 'env-key' })

      expect((await fetch(`${app}/api/settings/tmdb`, { method: 'DELETE' })).status).toBe(415)
      expect(tmdbKey(store, 'env-key')).toBe('saved-key')
    })
  })

  it('checks a new key with TMDB before saving it', async () => {
    const tmdb = await fakeTmdb()
    const store = new SettingsStore(dir)
    const app = await kinopeer(store, { envKey: 'env-key', apiBase: tmdb.apiBase })

    const response = await putKey(app, ' good-key ')

    expect(response.status).toBe(200)
    expect(((await response.json()) as ServerSettings).tmdb).toEqual({ configured: true, source: 'saved', fallback: 'env' })
    expect(tmdb.seen.map((request) => request.url)).toEqual(['/3/authentication?api_key=good-key'])
    expect(tmdbKey(store, 'env-key')).toBe('good-key')
  })

  it('accepts a v4 read access token', async () => {
    const tmdb = await fakeTmdb()
    const store = new SettingsStore(dir)
    const app = await kinopeer(store, { apiBase: tmdb.apiBase })

    expect((await putKey(app, 'eyJgood')).status).toBe(200)
    expect(tmdbKey(store, undefined)).toBe('eyJgood')
  })

  it('refuses a key TMDB rejects and keeps the old one', async () => {
    const tmdb = await fakeTmdb()
    const store = new SettingsStore(dir)
    await store.update({ tmdbApiKey: 'old-key' })
    const app = await kinopeer(store, { apiBase: tmdb.apiBase })

    const response = await putKey(app, 'wrong-key')

    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({ error: 'invalid-key' })
    expect(tmdbKey(store, undefined)).toBe('old-key')
  })

  it('says when TMDB is unreachable', async () => {
    const app = await kinopeer(new SettingsStore(dir), { apiBase: 'http://127.0.0.1:1/3' })
    const response = await putKey(app, 'good-key')
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'unreachable' })
  })

  it('gives up checking the key with TMDB when the browser gives up on saving it', async () => {
    const tmdb = await silentService()
    const app = await kinopeer(new SettingsStore(dir), { apiBase: `${tmdb.base}/3` })

    await abandon(`${app}/api/settings/tmdb`, tmdb.received, saving({ apiKey: 'good-key' }))

    expect(await settlesWithin(tmdb.closed, 1000)).toBe(true)
  })

  it('says TMDB is unreachable when it doesn’t answer the key check in time, and gives the check up', async () => {
    const tmdb = await silentService()
    const app = await kinopeer(new SettingsStore(dir), { apiBase: `${tmdb.base}/3`, timeoutMs: 50 })
    limitEndsOnce(tmdb.received, 50)

    const response = await putKey(app, 'good-key')

    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'unreachable' })
    await tmdb.closed
  })

  it('rejects malformed requests', async () => {
    const tmdb = await fakeTmdb()
    const app = await kinopeer(new SettingsStore(dir), { apiBase: tmdb.apiBase })

    expect((await putKey(app, '')).status).toBe(400)
    expect((await putKey(app, 42)).status).toBe(400)
    expect((await putKey(app, 'two words')).status).toBe(400)
    expect((await putKey(app, 'good-key', 'application/x-www-form-urlencoded')).status).toBe(415)
    expect((await fetch(`${app}/api/settings/tmdb`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{' })).status).toBe(400)
    expect((await fetch(`${app}/api/settings/other`)).status).toBe(404)
    expect(tmdb.seen.map((request) => request.url)).toEqual([])
  })

  it('leaves other paths alone', async () => {
    const app = await kinopeer(new SettingsStore(dir))
    expect(await (await fetch(`${app}/api/settingsx`)).text()).toBe('fallback')
    expect(await (await fetch(`${app}/settings`)).text()).toBe('fallback')
  })
})

function patchDownloads(app: string, body: unknown, contentType = 'application/json') {
  return fetch(`${app}/api/settings/downloads`, {
    method: 'PATCH',
    headers: { 'Content-Type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('settingsMiddleware: download defaults', () => {
  it('saves only the defaults sent, so changes from two devices both stay', async () => {
    const store = new SettingsStore(dir)
    const app = await kinopeer(store)

    const first = await patchDownloads(app, { movieCategory: 'Movies', startPaused: true })
    expect(first.status).toBe(200)
    expect(((await first.json()) as ServerSettings).downloads).toEqual({ movieCategory: 'Movies', startPaused: true })

    await patchDownloads(app, { sequential: true, firstLastPieces: true, movieCategory: null })

    const settings = (await (await fetch(`${app}/api/settings`)).json()) as ServerSettings
    expect(settings.downloads).toEqual({ movieCategory: null, startPaused: true, sequential: true, firstLastPieces: true })
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))).toEqual({
      downloads: { movieCategory: null, startPaused: true, sequential: true, firstLastPieces: true },
    })
  })

  it('keeps Notify when finished among them, and refuses one that isn’t on or off', async () => {
    const store = new SettingsStore(dir)
    const app = await kinopeer(store)
    expect((await patchDownloads(app, { notify: 'yes' })).status).toBe(400)
    const saved = await patchDownloads(app, { notify: true })
    expect(((await saved.json()) as ServerSettings).downloads).toEqual({ notify: true })
    expect(store.current.downloads).toEqual({ notify: true })
  })

  it('keeps Name files for a media server among them, and refuses one that isn’t on or off', async () => {
    const store = new SettingsStore(dir)
    const app = await kinopeer(store)
    expect((await patchDownloads(app, { mediaNames: 'yes' })).status).toBe(400)
    const saved = await patchDownloads(app, { mediaNames: true })
    expect(((await saved.json()) as ServerSettings).downloads).toEqual({ mediaNames: true })
    expect(store.current.downloads).toEqual({ mediaNames: true })
  })

  it('keeps the TMDB id in folder names among them, and refuses one that isn’t on or off', async () => {
    const store = new SettingsStore(dir)
    const app = await kinopeer(store)
    expect((await patchDownloads(app, { tmdbIds: 'yes' })).status).toBe(400)
    const saved = await patchDownloads(app, { tmdbIds: true })
    expect(((await saved.json()) as ServerSettings).downloads).toEqual({ tmdbIds: true })
    expect(store.current.downloads).toEqual({ tmdbIds: true })
  })

  it('keeps the secrets next to them', async () => {
    const store = new SettingsStore(dir)
    await store.update({ tmdbApiKey: 'abc' })
    const app = await kinopeer(store)

    await patchDownloads(app, { tvCategory: 'TV Shows' })

    expect(tmdbKey(store, undefined)).toBe('abc')
    expect(store.current.downloads).toEqual({ tvCategory: 'TV Shows' })
  })

  it('rejects unknown fields, wrong types and other methods, and saves nothing', async () => {
    const store = new SettingsStore(dir)
    const app = await kinopeer(store)

    for (const body of [
      { theme: 'dark' },
      { startPaused: 'yes' },
      { sequential: null },
      { firstLastPieces: 'true' },
      { movieCategory: '' },
      { movieCategory: 42 },
      { tvCategory: 'x'.repeat(257) },
      ['startPaused'],
      null,
      '{',
    ]) {
      expect((await patchDownloads(app, body)).status).toBe(400)
    }
    expect((await patchDownloads(app, { startPaused: true }, 'text/plain')).status).toBe(415)
    expect((await fetch(`${app}/api/settings/downloads`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(404)
    expect((await fetch(`${app}/api/settings/tmdb`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(404)
    expect(store.current).toEqual({})
  })

  it('says when the data directory is not writable', async () => {
    await writeFile(join(dir, 'file'), '')
    const app = await kinopeer(new SettingsStore(join(dir, 'file', 'nested')))
    const response = await patchDownloads(app, { startPaused: true })
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'storage' })
  })
})

describe('prowlarrKey', () => {
  it('takes the saved key, else the variable, else the one in config.xml', async () => {
    const store = new SettingsStore(dir)
    await store.load()
    const configXml = join(dir, 'config.xml')
    await writeFile(configXml, '<Config><ApiKey>file-key</ApiKey></Config>')

    expect(await prowlarrKey(store, undefined, undefined)).toBeUndefined()
    expect(await prowlarrKey(store, undefined, join(dir, 'missing.xml'))).toBeUndefined()
    expect(await prowlarrKey(store, undefined, configXml)).toBe('file-key')
    expect(await prowlarrKey(store, ' env-key ', configXml)).toBe('env-key')
    await store.update({ prowlarrApiKey: 'saved-key' })
    expect(await prowlarrKey(store, 'env-key', configXml)).toBe('saved-key')
  })
})

describe('settingsMiddleware: Prowlarr key', () => {
  function app(store: SettingsStore, options: { url?: string; envKey?: string; configXml?: string; checkTimeoutMs?: number } = {}) {
    return serve(
      settingsMiddleware({
        store,
        envProwlarrUrl: options.url,
        envProwlarrApiKey: options.envKey,
        prowlarrConfigXml: options.configXml,
        checkTimeoutMs: options.checkTimeoutMs,
      }),
    )
  }

  function put(base: string, apiKey: unknown) {
    return fetch(`${base}/api/settings/prowlarr`, saving({ apiKey }))
  }

  function forget(base: string) {
    return fetch(`${base}/api/settings/prowlarr`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })
  }

  it('gives up checking the key with Prowlarr when the browser gives up on saving it', async () => {
    const prowlarr = await silentService()
    const base = await app(new SettingsStore(dir), { url: prowlarr.base })

    await abandon(`${base}/api/settings/prowlarr`, prowlarr.received, saving({ apiKey: 'key' }))

    expect(await settlesWithin(prowlarr.closed, 1000)).toBe(true)
  })

  async function prowlarrStatus(base: string) {
    return ((await (await fetch(`${base}/api/settings`)).json()) as ServerSettings).prowlarr
  }

  it("reports a key from the variable or Prowlarr's config.xml as the server's, never the key", async () => {
    const store = new SettingsStore(dir)
    const configXml = join(dir, 'config.xml')
    await writeFile(configXml, '<Config><ApiKey>file-key</ApiKey></Config>')

    expect(await prowlarrStatus(await app(store, { configXml: join(dir, 'missing.xml') }))).toEqual({ configured: false, source: null, serverKey: false, address: { source: null } })
    expect(await prowlarrStatus(await app(store, { envKey: 'env-key' }))).toEqual({ configured: true, source: 'env', serverKey: true, address: { source: null } })
    const withFile = await app(store, { configXml })
    expect(await prowlarrStatus(withFile)).toEqual({ configured: true, source: 'env', serverKey: true, address: { source: null } })
    expect(await (await fetch(`${withFile}/api/settings`)).text()).not.toContain('file-key')
  })

  it('checks a new key with Prowlarr before saving it', async () => {
    const prowlarr = await fakeProwlarr({ apiKey: 'good-key' })
    const store = new SettingsStore(dir)
    const base = await app(store, { url: `${prowlarr.base}/`, envKey: 'env-key' })

    const response = await put(base, ' good-key ')

    expect(response.status).toBe(200)
    expect(((await response.json()) as ServerSettings).prowlarr).toEqual({ configured: true, source: 'saved', serverKey: true, address: { source: 'env' } })
    expect(prowlarr.seen.map((request) => request.url)).toEqual(['/api/v1/system/status'])
    expect(await prowlarrKey(store, 'env-key', undefined)).toBe('good-key')
  })

  it('refuses a key Prowlarr rejects and keeps the old one', async () => {
    const prowlarr = await fakeProwlarr({ apiKey: 'good-key' })
    const store = new SettingsStore(dir)
    await store.update({ prowlarrApiKey: 'old-key' })
    const base = await app(store, { url: prowlarr.base })

    const response = await put(base, 'wrong-key')

    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({ error: 'invalid-key' })
    expect(await prowlarrKey(store, undefined, undefined)).toBe('old-key')
  })

  it('says when Prowlarr is unreachable or not set up', async () => {
    const unreachable = await put(await app(new SettingsStore(dir), { url: CLOSED_ADDRESS }), 'good-key')
    expect(unreachable.status).toBe(502)
    expect(await unreachable.json()).toEqual({ error: 'unreachable', failure: 'refused' })

    const noUrl = await put(await app(new SettingsStore(dir)), 'good-key')
    expect(noUrl.status).toBe(503)
    expect(await noUrl.json()).toEqual({ error: 'not-configured' })
  })

  it('gives the check up when Prowlarr takes the connection and doesn’t answer in time (#508)', async () => {
    const prowlarr = await silentService()
    limitEndsOnce(prowlarr.received, 50)
    const response = await put(await app(new SettingsStore(dir), { url: prowlarr.base, checkTimeoutMs: 50 }), 'good-key')
    expect([response.status, await response.json()]).toEqual([502, { error: 'unreachable', failure: 'timeout' }])
    await prowlarr.closed
  })

  it('forgets a saved key, so the one in config.xml applies again', async () => {
    const store = new SettingsStore(dir)
    await store.update({ prowlarrApiKey: 'saved-key' })
    const configXml = join(dir, 'config.xml')
    await writeFile(configXml, '<Config><ApiKey>file-key</ApiKey></Config>')
    const base = await app(store, { configXml })

    const response = await forget(base)

    expect(response.status).toBe(200)
    expect(((await response.json()) as ServerSettings).prowlarr).toEqual({ configured: true, source: 'env', serverKey: true, address: { source: null } })
    expect(await prowlarrKey(store, undefined, configXml)).toBe('file-key')
  })

  it('keeps a saved key when the server has none of its own to fall back on', async () => {
    const store = new SettingsStore(dir)
    await store.update({ prowlarrApiKey: 'saved-key' })
    const base = await app(store, { configXml: join(dir, 'missing.xml') })
    expect(await prowlarrStatus(base)).toEqual({ configured: true, source: 'saved', serverKey: false, address: { source: null } })

    const response = await forget(base)

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'no-server-key' })
    expect(await prowlarrKey(store, undefined, undefined)).toBe('saved-key')
  })

  it('forgets a key only on a request marked as JSON', async () => {
    const store = new SettingsStore(dir)
    await store.update({ prowlarrApiKey: 'saved-key' })
    const base = await app(store, { envKey: 'env-key' })

    expect((await fetch(`${base}/api/settings/prowlarr`, { method: 'DELETE' })).status).toBe(415)
    expect(await prowlarrKey(store, 'env-key', undefined)).toBe('saved-key')
  })

  it("doesn't save a key when the address answers but isn't Prowlarr", async () => {
    // A proxy's login page or an app's index.html answers 200 to any path and any key.
    const notProwlarr = await serve((_request, response) => {
      response.setHeader('Content-Type', 'text/html')
      response.end('<!doctype html><title>Sign in</title>')
    })
    const store = new SettingsStore(dir)
    const base = await app(store, { url: notProwlarr })

    const response = await put(base, 'any-key')

    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'not-prowlarr' })
    expect(store.current.prowlarrApiKey).toBeUndefined()
  })

  it('rejects malformed keys without asking Prowlarr', async () => {
    const prowlarr = await fakeProwlarr()
    const base = await app(new SettingsStore(dir), { url: prowlarr.base })

    expect((await put(base, '')).status).toBe(400)
    expect((await put(base, 42)).status).toBe(400)
    expect((await put(base, 'two words')).status).toBe(400)
    expect(prowlarr.seen).toEqual([])
  })
})

describe('settingsMiddleware: hints for Kinopeer in a container (#509)', () => {
  const SOURCE = { address: '172.18.0.5', subnet: '172.18.0.0/16' }

  /**
   * A container whose host is `hostAddress` (null: unknown), from where qBittorrent sees Kinopeer at
   * SOURCE; `fails` has both hints throw.
   */
  function inContainer(hostAddress: string | null = 'host.docker.internal', { fails = false } = {}): Container & { asked: string[] } {
    const asked: string[] = []
    return {
      asked,
      hostAddress: async () => {
        if (fails) throw new Error('no answer')
        return hostAddress ?? undefined
      },
      sourceFor: async (host) => {
        asked.push(host)
        if (fails) throw new Error('no answer')
        return SOURCE
      },
    }
  }

  function app(container: Container | undefined) {
    return serve(settingsMiddleware({ store: new SettingsStore(dir), auth: () => ({ enabled: true, source: 'saved' }), container }))
  }

  /** Something on the address that answers, but not as qBittorrent or Prowlarr: Kinopeer itself, say. */
  const notTheService = () => listen((_request, response) => response.end('<!doctype html>'))

  it('offers the host for qBittorrent on localhost that doesn’t answer, the port and path kept', async () => {
    const closed = CLOSED_ADDRESS
    const port = new URL(closed).port
    const response = await putLogin(await app(inContainer()), { url: closed.replace('127.0.0.1', 'localhost') + '/qbt', username: '', password: '' })
    expect(await response.json()).toEqual({
      error: 'unreachable',
      failure: 'refused',
      container: { hostAddress: `http://host.docker.internal:${port}/qbt` },
    })
  })

  it('offers the host for qBittorrent on localhost where something else answers', async () => {
    const other = await notTheService()
    const response = await putLogin(await app(inContainer('172.17.0.1')), { url: other, username: '', password: '' })
    expect(await response.json()).toEqual({ error: 'not-qbittorrent', container: { hostAddress: other.replace('127.0.0.1', '172.17.0.1') } })
  })

  it('still says localhost is the container when the host’s address isn’t known', async () => {
    const response = await putLogin(await app(inContainer(null)), { url: CLOSED_ADDRESS, username: '', password: '' })
    expect(await response.json()).toEqual({ error: 'unreachable', failure: 'refused', container: {} })
  })

  it('answers as without a hint when the hint can’t be had', async () => {
    const container = inContainer('host.docker.internal', { fails: true })
    const unreachable = await putLogin(await app(container), { url: CLOSED_ADDRESS, username: '', password: '' })
    expect([unreachable.status, await unreachable.json()]).toEqual([502, { error: 'unreachable', failure: 'refused', container: {} }])
    const qbt = await fakeQbittorrent()
    const noLogin = await putLogin(await app(container), { url: qbt.base, username: '', password: '' })
    expect([noLogin.status, await noLogin.json()]).toEqual([422, { error: 'invalid-credentials' }])
  })

  it('offers nothing for an address that isn’t localhost, or outside a container', async () => {
    const elsewhere = await putLogin(await app(inContainer()), { url: 'http://qbittorrent.invalid:8080', username: '', password: '' })
    expect(await elsewhere.json()).toEqual({ error: 'unreachable', failure: 'name' })
    const outside = await putLogin(await app(undefined), { url: CLOSED_ADDRESS, username: '', password: '' })
    expect(await outside.json()).toEqual({ error: 'unreachable', failure: 'refused' })
  })

  it('offers the host for Prowlarr on localhost that doesn’t answer, or where something else answers', async () => {
    const closed = CLOSED_ADDRESS
    const unreachable = await fetch(`${await app(inContainer())}/api/settings/prowlarr`, saving({ url: closed, apiKey: 'key' }))
    expect(await unreachable.json()).toEqual({
      error: 'unreachable',
      failure: 'refused',
      container: { hostAddress: closed.replace('127.0.0.1', 'host.docker.internal') },
    })
    const other = await notTheService()
    const notProwlarr = await fetch(`${await app(inContainer())}/api/settings/prowlarr`, saving({ url: other, apiKey: 'key' }))
    expect(await notProwlarr.json()).toEqual({ error: 'not-prowlarr', container: { hostAddress: other.replace('127.0.0.1', 'host.docker.internal') } })
  })

  it('says where qBittorrent sees Kinopeer when it asks for a login none was sent for', async () => {
    const qbt = await fakeQbittorrent()
    const container = inContainer()
    const response = await putLogin(await app(container), { url: qbt.base, username: ' ', password: '' })
    expect([response.status, await response.json()]).toEqual([422, { error: 'invalid-credentials', source: SOURCE }])
    expect(container.asked).toEqual(['127.0.0.1'])
  })

  it('says nothing of where Kinopeer comes from for a wrong login, or outside a container', async () => {
    const qbt = await fakeQbittorrent()
    const container = inContainer()
    const wrong = await putLogin(await app(container), { url: qbt.base, username: 'admin', password: 'nope' })
    expect(await wrong.json()).toEqual({ error: 'invalid-credentials' })
    expect(container.asked).toEqual([])
    const outside = await putLogin(await app(undefined), { url: qbt.base, username: '', password: '' })
    expect(await outside.json()).toEqual({ error: 'invalid-credentials' })
  })
})

describe('settingsMiddleware: Find (#511)', () => {
  const LOGIN_ON = () => ({ enabled: true, source: 'saved' }) as const

  /** A system with no networks that records the hosts tried and the signal they were tried with. */
  function recording({ stall = false } = {}): FindSystem & { tried: string[]; signals: AbortSignal[] } {
    const tried: string[] = []
    const signals: AbortSignal[] = []
    return {
      tried,
      signals,
      interfaces: () => ({}),
      resolve: async () => undefined,
      opens: (host, port, _ms, signal) => {
        tried.push(`${host}:${port}`)
        signals.push(signal)
        if (!stall) return Promise.resolve(false)
        return new Promise((resolve) => signal.addEventListener('abort', () => resolve(false)))
      },
      identifies: async () => false,
    }
  }

  function app(options: Partial<SettingsConfig> = {}) {
    return serve(settingsMiddleware({ store: new SettingsStore(dir), auth: LOGIN_ON, ...options }))
  }

  const find = (base: string, service: string, init: RequestInit = {}) =>
    fetch(`${base}/api/settings/${service}/find`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', ...init })

  it('lists where qBittorrent and Prowlarr answer, on this machine outside a container', async () => {
    const qbt = await fakeQbittorrent()
    const prowlarr = await fakeProwlarr()
    const ports = { qbittorrent: [Number(new URL(qbt.base).port)], prowlarr: [Number(new URL(prowlarr.base).port)] }
    const base = await app({ find: { system: NO_NETWORKS, ports } })

    const qbittorrent = await find(base, 'qbittorrent')
    expect([qbittorrent.status, await qbittorrent.json()]).toEqual([200, { addresses: [qbt.base] }])
    const found = await find(base, 'prowlarr')
    expect([found.status, await found.json()]).toEqual([200, { addresses: [prowlarr.base] }])
    // Prowlarr is told by its sign-in page, never sent a key.
    expect(prowlarr.seen).toEqual([{ url: '/login', key: undefined }])
  })

  it('answers an empty list where nothing answers', async () => {
    const response = await find(await app({ find: { system: recording() } }), 'qbittorrent')
    expect([response.status, await response.json()]).toEqual([200, { addresses: [] }])
  })

  it.each([
    ['the host’s address in a container', { hostAddress: async () => '172.17.0.1', sourceFor: async () => undefined }, ['prowlarr:9696', 'host.docker.internal:9696', '172.17.0.1:9696']],
    ['no host’s address in a container whose lookup throws', { hostAddress: () => Promise.reject(new Error('no answer')), sourceFor: async () => undefined }, ['prowlarr:9696', 'host.docker.internal:9696']],
    ['this machine outside a container, by its address, which needs no lookup (#820)', undefined, ['prowlarr:9696', '127.0.0.1:9696']],
  ] as [string, Container | undefined, string[]][])('looks at %s', async (_, container, tried) => {
    const system = recording()
    await find(await app({ container, find: { system, ports: { prowlarr: [9696] } } }), 'prowlarr')
    expect(system.tried).toEqual(tried)
  })

  it('tries nothing when the browser leaves while the host’s address is looked up', async () => {
    let lookedUp: () => void = () => {}
    let answer: (address: string) => void = () => {}
    const asked = new Promise<void>((resolve) => (lookedUp = resolve))
    const container: Container = {
      hostAddress: () => {
        lookedUp()
        return new Promise((resolve) => (answer = resolve))
      },
      sourceFor: async () => undefined,
    }
    const system = recording()
    let closed: () => void = () => {}
    const gone = new Promise<void>((resolve) => (closed = resolve))
    const middleware = settingsMiddleware({ store: new SettingsStore(dir), auth: LOGIN_ON, container, find: { system, ports: { prowlarr: [9696] } } })
    const base = await serve((request, response, next) => {
      response.once('close', closed)
      middleware(request, response, next)
    })
    const controller = new AbortController()
    const sent = find(base, 'prowlarr', { signal: controller.signal }).catch(() => undefined)
    await asked
    controller.abort()
    await sent
    await gone
    answer('172.17.0.1')
    // The search after the lookup: it would try something by now, as the test before it does.
    await new Promise((resolve) => setImmediate(resolve))
    expect(system.tried).toEqual([])
  })

  it('stops looking once the browser has gone', async () => {
    const system = recording({ stall: true })
    const base = await app({ find: { system, ports: { prowlarr: [9696] } } })
    const controller = new AbortController()
    const sent = find(base, 'prowlarr', { signal: controller.signal }).catch(() => undefined)
    await vi.waitFor(() => expect(system.signals).toHaveLength(2))
    controller.abort()
    await sent
    await vi.waitFor(() => expect(system.signals.every((signal) => signal.aborted)).toBe(true))
  })

  it('refuses to look where an address can’t be saved from the app, or for a body that isn’t JSON', async () => {
    for (const [service, options, error] of [
      ['qbittorrent', { envQbittorrentUrl: 'http://env.test:8080' }, 'env-address'],
      ['prowlarr', { envProwlarrUrl: 'http://env.test:9696' }, 'env-address'],
      ['qbittorrent', { auth: undefined }, 'auth-off'],
      ['prowlarr', { auth: () => ({ enabled: false }) as const }, 'auth-off'],
    ] as const) {
      const system = recording()
      const response = await find(await app({ ...options, find: { system } }), service)
      expect([response.status, await response.json()]).toEqual([409, { error }])
      expect(system.tried).toEqual([])
    }
    const system = recording()
    const form = await find(await app({ find: { system } }), 'qbittorrent', { headers: { 'Content-Type': 'text/plain' } })
    expect(form.status).toBe(415)
    expect(system.tried).toEqual([])
  })
})

describe('settingsMiddleware: addresses', () => {
  const LOGIN_ON = () => ({ enabled: true, source: 'saved' }) as const

  /** Kinopeer's side, Kinopeer's own login on unless a test says otherwise. */
  function app(store: SettingsStore, options: { envQbittorrentUrl?: string; envProwlarrUrl?: string; auth?: SettingsConfig['auth'] } = {}) {
    return serve(settingsMiddleware({ store, auth: LOGIN_ON, ...options }))
  }

  async function addresses(base: string) {
    const settings = (await (await fetch(`${base}/api/settings`)).json()) as ServerSettings
    return { qbittorrent: settings.qbittorrent.address, prowlarr: settings.prowlarr.address }
  }

  it('saves qBittorrent’s address with the login it checked there, and says it in full', async () => {
    const qbt = await fakeQbittorrent()
    const store = new SettingsStore(dir)
    const base = await app(store)
    expect(await addresses(base)).toEqual({ qbittorrent: { source: null }, prowlarr: { source: null } })

    const response = await putLogin(base, { url: ` ${qbt.base}/ `, username: 'admin', password: 'pass word' })

    expect(response.status).toBe(200)
    expect(((await response.json()) as ServerSettings).qbittorrent).toEqual({
      configured: true,
      source: 'saved',
      address: { source: 'saved', url: qbt.base },
      username: 'admin',
    })
    expect(qbittorrentAddress(store, undefined)).toBe(qbt.base)
    expect(qbittorrentCredentials(store, undefined)).toEqual({ username: 'admin', password: 'pass word' })
    // Logged in, then asked for the version with that session.
    expect(qbt.logins()).toBe(1)
    expect(qbt.seen).toEqual([expect.objectContaining({ url: '/api/v2/app/version', cookie: 'SID=sid1' })])
    expect(await addresses(base)).toEqual({ qbittorrent: { source: 'saved', url: qbt.base }, prowlarr: { source: null } })
  })

  it('saves qBittorrent’s address with no login when its auth bypass lets the server in, and forgets a saved login', async () => {
    const qbt = await fakeQbittorrent({ authBypass: true })
    const store = new SettingsStore(dir)
    await store.update({ qbittorrentUsername: 'old', qbittorrentPassword: 'old one' })
    const base = await app(store)

    const response = await putLogin(base, { url: qbt.base, username: ' ', password: '' })

    expect(response.status).toBe(200)
    expect(((await response.json()) as ServerSettings).qbittorrent).toEqual({
      configured: false,
      source: null,
      address: { source: 'saved', url: qbt.base },
    })
    expect(qbt.logins()).toBe(0)
    expect(qbt.seen).toEqual([expect.objectContaining({ url: '/api/v2/app/version', cookie: undefined })])
    expect(qbittorrentCredentials(store, undefined)).toBeUndefined()
  })

  it('refuses no login when qBittorrent asks for one, and saves nothing', async () => {
    const qbt = await fakeQbittorrent()
    const store = new SettingsStore(dir)
    const base = await app(store)

    const response = await putLogin(base, { url: qbt.base, username: '', password: '' })

    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({ error: 'invalid-credentials' })
    expect(store.current.qbittorrentUrl).toBeUndefined()
  })

  it('says an address that answers isn’t qBittorrent, with a login or without, and saves nothing', async () => {
    // A proxy's sign-in page or another app answers 200 to any path.
    const page = await serve((_request, response) => {
      response.setHeader('Content-Type', 'text/html')
      response.end('<!doctype html><title>Sign in</title>')
    })
    const missing = await serve((_request, response) => {
      response.statusCode = 404
      response.end('Not found')
    })
    const store = new SettingsStore(dir)
    const base = await app(store)

    for (const body of [
      { url: page, username: 'admin', password: 'x' },
      { url: page, username: '', password: '' },
      { url: missing, username: 'admin', password: 'x' },
      { url: missing, username: '', password: '' },
    ]) {
      const response = await putLogin(base, body)
      expect(response.status, JSON.stringify(body)).toBe(502)
      expect(await response.json()).toEqual({ error: 'not-qbittorrent' })
    }
    expect(store.current).toEqual({})
  })

  it('never sends the login on where the address redirects, and says it isn’t qBittorrent', async () => {
    let reached = 0
    const elsewhere = await serve((_request, response) => {
      reached++
      response.end('Ok.')
    })
    const redirecting = await serve((request, response) => {
      response.statusCode = 307
      response.setHeader('Location', `${elsewhere}${request.url}`)
      response.end()
    })
    const store = new SettingsStore(dir)

    const response = await putLogin(await app(store), { url: redirecting, username: 'admin', password: 'pass word' })

    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'not-qbittorrent' })
    expect(reached).toBe(0)
    expect(store.current).toEqual({})
  })

  it('saves Prowlarr’s address with the key it checked there', async () => {
    const prowlarr = await fakeProwlarr({ apiKey: 'good-key' })
    const store = new SettingsStore(dir)
    const base = await app(store)

    const response = await fetch(`${base}/api/settings/prowlarr`, saving({ apiKey: ' good-key ', url: `${prowlarr.base}/` }))

    expect(response.status).toBe(200)
    expect(((await response.json()) as ServerSettings).prowlarr).toEqual({
      configured: true,
      source: 'saved',
      serverKey: false,
      address: { source: 'saved', url: prowlarr.base },
    })
    expect(prowlarr.seen.map((request) => request.url)).toEqual(['/api/v1/system/status'])
    expect(store.current).toEqual({ prowlarrApiKey: 'good-key', prowlarrUrl: prowlarr.base })
  })

  it('says an address that answers with a client error isn’t Prowlarr, as another app on that port does, and saves nothing', async () => {
    const answering = (status: number) =>
      serve((_request, response) => {
        response.statusCode = status
        response.end()
      })
    const store = new SettingsStore(dir)
    const base = await app(store)
    const save = async (status: number) => fetch(`${base}/api/settings/prowlarr`, saving({ apiKey: 'good-key', url: await answering(status) }))

    for (const status of [400, 404, 499]) {
      const response = await save(status)
      expect(response.status, String(status)).toBe(502)
      expect(await response.json()).toEqual({ error: 'not-prowlarr' })
    }
    // A server error is Prowlarr's own, as before, and a timeout or a rate limit one to try again.
    for (const status of [408, 429, 500]) expect(await (await save(status)).json(), String(status)).toEqual({ error: 'unreachable' })
    expect(store.current).toEqual({})
  })

  it('keeps a saved address when a key or a login is saved without one', async () => {
    const qbt = await fakeQbittorrent()
    const prowlarr = await fakeProwlarr({ apiKey: 'good-key' })
    const store = new SettingsStore(dir)
    await store.update({ qbittorrentUrl: qbt.base, prowlarrUrl: prowlarr.base })
    const base = await app(store)

    expect((await putLogin(base, { username: 'admin', password: 'pass word' })).status).toBe(200)
    expect((await fetch(`${base}/api/settings/prowlarr`, saving({ apiKey: 'good-key' }))).status).toBe(200)

    expect(store.current).toMatchObject({ qbittorrentUrl: qbt.base, prowlarrUrl: prowlarr.base })
  })

  it('never saves the environment’s address as the app’s when a login or a key is saved', async () => {
    const qbt = await fakeQbittorrent()
    const prowlarr = await fakeProwlarr({ apiKey: 'good-key' })
    const store = new SettingsStore(dir)
    const base = await app(store, { envQbittorrentUrl: qbt.base, envProwlarrUrl: prowlarr.base })

    expect((await putLogin(base, { username: 'admin', password: 'pass word' })).status).toBe(200)
    expect((await fetch(`${base}/api/settings/prowlarr`, saving({ apiKey: 'good-key' }))).status).toBe(200)

    // Taken out of the environment later, it leaves no address behind.
    expect(store.current).toEqual({ qbittorrentUsername: 'admin', qbittorrentPassword: 'pass word', prowlarrApiKey: 'good-key' })
  })

  it('says an address the environment sets without its value, and uses it over a saved one', async () => {
    const store = new SettingsStore(dir)
    await store.update({ qbittorrentUrl: 'http://saved.test:8080', prowlarrUrl: 'http://saved.test:9696' })
    const base = await app(store, { envQbittorrentUrl: 'http://env.test:8080', envProwlarrUrl: 'http://env.test:9696/' })

    expect(await addresses(base)).toEqual({ qbittorrent: { source: 'env' }, prowlarr: { source: 'env' } })
    expect(await (await fetch(`${base}/api/settings`)).text()).not.toContain('env.test')
    expect(qbittorrentAddress(store, 'http://env.test:8080')).toBe('http://env.test:8080')
    expect(prowlarrAddress(store, 'http://env.test:9696/')).toBe('http://env.test:9696')
  })

  describe.each([
    ['qBittorrent', 'qbittorrent', { username: 'admin', password: 'pass word' }],
    ['Prowlarr', 'prowlarr', { apiKey: 'good-key' }],
  ] as const)('%s', (_, path, fields) => {
    const put = (base: string, url: unknown) => fetch(`${base}/api/settings/${path}`, saving({ ...fields, url }))

    it('refuses an address while the environment sets one, before calling it', async () => {
      const service = await silentService()
      const store = new SettingsStore(dir)
      const base = await app(store, { envQbittorrentUrl: 'http://env.test:8080', envProwlarrUrl: 'http://env.test:9696' })

      const response = await put(base, service.base)

      expect(response.status).toBe(409)
      expect(await response.json()).toEqual({ error: 'env-address' })
      expect(await settlesWithin(service.received, 100)).toBe(false)
      expect(store.current).toEqual({})
    })

    it('refuses an address with Kinopeer’s own login off, before calling it', async () => {
      const service = await silentService()
      const store = new SettingsStore(dir)
      for (const auth of [undefined, () => ({ enabled: false }) as const]) {
        const response = await put(await app(store, { auth }), service.base)
        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({ error: 'auth-off' })
      }
      expect(await settlesWithin(service.received, 100)).toBe(false)
      expect(store.current).toEqual({})
    })

    it('refuses what isn’t an address, before calling anything', async () => {
      const store = new SettingsStore(dir)
      const base = await app(store)
      for (const url of ['ftp://qbt.test', 'http://admin:x@qbt.test', 'qbt.test:8080', 42, null]) {
        const response = await put(base, url)
        expect(response.status, String(url)).toBe(400)
        expect(await response.json()).toEqual({ error: 'invalid-address' })
      }
      expect(store.current).toEqual({})
    })

    it('says when the address sent doesn’t answer, and saves nothing', async () => {
      const store = new SettingsStore(dir)
      const response = await put(await app(store), 'http://127.0.0.1:1')
      expect(response.status).toBe(502)
      expect(await response.json()).toEqual({ error: 'unreachable' })
      expect(store.current).toEqual({})
    })
  })
})

describe('settingsMiddleware: Telegram', () => {
  async function setUp(stored?: StoredTelegram, notifications?: () => boolean) {
    const telegram = await fakeTelegram()
    const store = new SettingsStore(dir)
    if (stored) await store.update({ telegram: stored })
    const app = await serve(settingsMiddleware({ store, telegram: { base: telegram.base }, notifications }))
    const send = (method: string, path: string, body?: unknown) =>
      fetch(`${app}/api/settings/telegram${path}`, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    const status = async () => ((await (await fetch(`${app}/api/settings`)).json()) as ServerSettings).telegram
    return { telegram, store, app, send, status }
  }
  const chat = { id: 42, name: 'Alex', type: 'private' } as const
  const connected: StoredTelegram = { token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot', chat, language: 'ru' }

  it('checks a token with Telegram, saves it with the bot’s name, and never answers with it', async () => {
    const { send, store, status } = await setUp()
    const response = await send('PUT', '', { token: ` ${TELEGRAM_TOKEN} ` })
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).not.toContain(TELEGRAM_TOKEN.split(':')[1])
    expect((JSON.parse(text) as ServerSettings).telegram).toEqual({ bot: 'kinopeer_home_bot', chat: null, refused: null })
    expect(store.current.telegram).toEqual({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot' })
    expect(await status()).toEqual({ bot: 'kinopeer_home_bot', chat: null, refused: null })
  })

  it('refuses a token Telegram doesn’t know, and one that isn’t a token without asking it', async () => {
    const { send, store, telegram } = await setUp()
    const unknown = await send('PUT', '', { token: UNKNOWN_TELEGRAM_TOKEN })
    expect([unknown.status, await unknown.json()]).toEqual([422, { error: 'invalid-key' }])
    const asked = telegram.seen.length
    for (const token of ['', 'not a token', 123, '123:abc/../x']) {
      expect((await send('PUT', '', { token })).status).toBe(400)
    }
    expect(telegram.seen).toHaveLength(asked)
    expect(store.current.telegram).toBeUndefined()
  })

  it('says when Telegram is unreachable, and saves nothing', async () => {
    const { send, store, telegram } = await setUp()
    telegram.state.down = true
    const response = await send('PUT', '', { token: TELEGRAM_TOKEN })
    expect([response.status, await response.json()]).toEqual([502, { error: 'unreachable' }])
    expect(store.current.telegram).toBeUndefined()
  })

  it('keeps the chat for a renewed token of the same bot, and drops it for another bot', async () => {
    const { send, store } = await setUp({ ...connected, token: RENEWED_TELEGRAM_TOKEN, refused: 'token' })
    await send('PUT', '', { token: TELEGRAM_TOKEN })
    expect(store.current.telegram).toEqual({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot', chat, language: 'ru' })

    // Another bot's chat, refused or not, isn't this bot's.
    await store.update({ telegram: { ...connected, token: OTHER_TELEGRAM_TOKEN, refused: 'chat' } })
    await send('PUT', '', { token: TELEGRAM_TOKEN })
    expect(store.current.telegram).toEqual({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot' })
  })

  it('keeps a chat Telegram refused for a renewed token of the same bot, since the token doesn’t unblock it', async () => {
    const { send, store } = await setUp({ ...connected, token: RENEWED_TELEGRAM_TOKEN, refused: 'chat' })
    await send('PUT', '', { token: TELEGRAM_TOKEN })
    expect(store.current.telegram).toEqual({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot', chat, language: 'ru', refused: 'chat' })
  })

  it('finds the chat that sent /start last without saving it', async () => {
    const { send, store, telegram } = await setUp({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot' })
    telegram.state.started = [{ id: 42, type: 'private', first_name: 'Alex' }, { id: -7, type: 'group', title: 'Home' }]
    const response = await send('GET', '/chat')
    expect([response.status, await response.json()]).toEqual([200, { id: -7, name: 'Home', type: 'group' }])
    expect(store.current.telegram?.chat).toBeUndefined()
  })

  it('says when no chat sent /start, and when there’s no token yet', async () => {
    const { send, telegram } = await setUp({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot' })
    telegram.state.started = []
    const none = await send('GET', '/chat')
    expect([none.status, await none.json()]).toEqual([404, { error: 'no-chat' }])

    const empty = await setUp()
    const noToken = await empty.send('GET', '/chat')
    expect([noToken.status, await noToken.json()]).toEqual([409, { error: 'not-configured' }])
  })

  it('saves a chat that sent /start, with Telegram’s name for it and the language', async () => {
    const { send, store } = await setUp({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot', refused: 'chat' })
    const response = await send('PUT', '/chat', { id: 42, language: 'ru' })
    expect(response.status).toBe(200)
    expect(((await response.json()) as ServerSettings).telegram).toEqual({ bot: 'kinopeer_home_bot', chat: { name: 'Alex', type: 'private' }, refused: null })
    expect(store.current.telegram).toEqual(connected)
  })

  it('refuses a chat that didn’t send /start, and a body it can’t read', async () => {
    const { send, store } = await setUp({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot' })
    const stranger = await send('PUT', '/chat', { id: 99, language: 'en' })
    expect([stranger.status, await stranger.json()]).toEqual([404, { error: 'no-chat' }])
    for (const body of [{ id: '42', language: 'en' }, { id: 42, language: 'de' }, { id: 4.2, language: 'en' }, null]) {
      expect((await send('PUT', '/chat', body)).status).toBe(400)
    }
    expect(store.current.telegram?.chat).toBeUndefined()
  })

  it('doesn’t save a chat over a token changed while Telegram was asked', async () => {
    const { send, store, telegram } = await setUp({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot' })
    const other = { token: OTHER_TELEGRAM_TOKEN, bot: 'other_bot' }
    let answer!: () => void
    telegram.state.hold = new Promise((resolve) => (answer = resolve))
    const saving = send('PUT', '/chat', { id: 42, language: 'en' })
    await vi.waitFor(() => expect(telegram.seen).toHaveLength(1))
    await store.update({ telegram: other })
    answer()
    expect((await saving).status).toBe(200)
    expect(store.current.telegram).toEqual(other)
  })

  it('sends a test message in the language asked, and clears what Telegram refused before', async () => {
    const { send, store, telegram } = await setUp({ ...connected, refused: 'chat' })
    const response = await send('POST', '/test', { language: 'en' })
    expect(response.status).toBe(200)
    expect(((await response.json()) as ServerSettings).telegram?.refused).toBeNull()
    expect(telegram.sent()).toEqual([
      { chat_id: 42, text: 'Kinopeer is connected. A message comes here when a download finishes.', link_preview_options: { is_disabled: true } },
    ])
    expect(store.current.telegram?.refused).toBeUndefined()
  })

  it.each([
    ['the chat, when the bot can’t write to it', { ...connected, chat: { ...chat, id: 7 } }, 'chat-rejected', 'chat'],
    ['the token, when Telegram no longer knows it', { ...connected, token: UNKNOWN_TELEGRAM_TOKEN }, 'token-rejected', 'token'],
  ] as const)('says a test message was refused for %s, and keeps it', async (_name, stored, error, refused) => {
    const { send, store, status } = await setUp(stored)
    const response = await send('POST', '/test', { language: 'en' })
    expect([response.status, await response.json()]).toEqual([422, { error }])
    expect(store.current.telegram?.refused).toBe(refused)
    expect((await status())?.refused).toBe(refused)
  })

  it('needs a chat before a test, and a language it writes in', async () => {
    const { send } = await setUp({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot' })
    expect((await send('POST', '/test', { language: 'en' })).status).toBe(409)
    expect((await send('POST', '/test', { language: 'xx' })).status).toBe(400)
  })

  it('says when Telegram doesn’t answer a test', async () => {
    const { send, telegram } = await setUp(connected)
    telegram.state.down = true
    const response = await send('POST', '/test', { language: 'en' })
    expect([response.status, await response.json()]).toEqual([502, { error: 'unreachable' }])
  })

  it('checks the connection with the bot’s name, or says what’s wrong', async () => {
    const { send, store, telegram } = await setUp(connected)
    const ok = await send('GET', '/check')
    expect([ok.status, await ok.json()]).toEqual([200, { bot: 'kinopeer_home_bot' }])

    telegram.state.down = true
    expect((await send('GET', '/check')).status).toBe(502)
    telegram.state.down = false

    await store.update({ telegram: { ...connected, token: UNKNOWN_TELEGRAM_TOKEN } })
    const rejected = await send('GET', '/check')
    expect([rejected.status, await rejected.json()]).toEqual([422, { error: 'token-rejected' }])

    await store.update({ telegram: undefined })
    expect((await send('GET', '/check')).status).toBe(409)
  })

  it('forgets the bot', async () => {
    const { send, store } = await setUp(connected)
    const response = await send('DELETE', '', {})
    expect(((await response.json()) as ServerSettings).telegram).toEqual({ bot: null, chat: null, refused: null })
    expect(store.current.telegram).toBeUndefined()
  })

  it('changes the bot only on a request marked as JSON', async () => {
    const { app, store } = await setUp(connected)
    for (const [method, path] of [['PUT', ''], ['DELETE', ''], ['PUT', '/chat'], ['POST', '/test']]) {
      const response = await fetch(`${app}/api/settings/telegram${path}`, { method, headers: { 'Content-Type': 'text/plain' }, body: '{}' })
      expect(response.status, `${method} ${path}`).toBe(415)
    }
    expect(store.current.telegram).toEqual(connected)
  })

  // `false`, `0` and `""` are JSON that isn't an object, which once went unanswered (#748), and
  // `null` is read as no fields.
  it.each(
    [
      ['PUT', ''],
      ['PUT', '/chat'],
      ['POST', '/test'],
    ].flatMap(([method, path]) => ['{', 'false', '0', '""', 'null'].map((body) => [method, path, body])),
  )('answers 400 to %s %s with the body %s', async (method, path, body) => {
    const { app, store } = await setUp(connected)
    const response = await fetch(`${app}/api/settings/telegram${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(2000),
    })
    expect([response.status, await response.json()]).toEqual([400, { error: 'bad-request' }])
    expect(store.current.telegram).toEqual(connected)
  })

  it.each([
    ['finding', 'GET', '/chat', undefined],
    ['saving', 'PUT', '/chat', { id: 42, language: 'en' }],
  ] as const)('says when Telegram no longer knows the token, or doesn’t answer, while %s the chat', async (_name, method, path, body) => {
    const revoked = { token: UNKNOWN_TELEGRAM_TOKEN, bot: 'kinopeer_home_bot' }
    const { send, store, telegram } = await setUp(revoked)
    const rejected = await send(method, path, body)
    expect([rejected.status, await rejected.json()]).toEqual([422, { error: 'token-rejected' }])

    await store.update({ telegram: { token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot' } })
    telegram.state.down = true
    const down = await send(method, path, body)
    expect([down.status, await down.json()]).toEqual([502, { error: 'unreachable' }])
    expect(store.current.telegram?.chat).toBeUndefined()
  })

  it.each([
    ['finding', 'GET', '/chat', undefined],
    ['saving', 'PUT', '/chat', { id: 42, language: 'en' }],
  ] as const)('says when another program takes the bot’s updates while %s the chat', async (_name, method, path, body) => {
    const { send, store, telegram } = await setUp({ token: TELEGRAM_TOKEN, bot: 'kinopeer_home_bot' })
    telegram.state.conflict = true
    const response = await send(method, path, body)
    expect([response.status, await response.json()]).toEqual([409, { error: 'bot-in-use' }])
    expect(store.current.telegram?.chat).toBeUndefined()
  })

  it('keeps what a test message was refused for only for the bot and chat it was sent to', async () => {
    const { send, store, telegram } = await setUp({ ...connected, chat: { ...chat, id: 7 } })
    let answer!: () => void
    telegram.state.hold = new Promise((resolve) => (answer = resolve))
    const testing = send('POST', '/test', { language: 'en' })
    await vi.waitFor(() => expect(telegram.seen).toHaveLength(1))
    // Saved while the test was on its way: a renewed token of the same bot, the same chat.
    const renewed = { ...connected, token: RENEWED_TELEGRAM_TOKEN, chat: { ...chat, id: 7 } }
    await store.update({ telegram: renewed })
    answer()
    expect((await testing).status).toBe(422)
    expect(store.current.telegram).toEqual(renewed)

    // And another chat of the same bot.
    const other = { ...connected, chat: { ...chat, id: 8 } }
    await store.update({ telegram: { ...connected, chat: { ...chat, id: 7 } } })
    telegram.state.hold = new Promise((resolve) => (answer = resolve))
    const again = send('POST', '/test', { language: 'en' })
    await vi.waitFor(() => expect(telegram.seen).toHaveLength(3))
    await store.update({ telegram: other })
    answer()
    expect((await again).status).toBe(422)
    expect(store.current.telegram).toEqual(other)
  })

  it('says whether some channel sends notifications', async () => {
    const { status, app } = await setUp(connected, () => true)
    expect(await status()).toEqual({ bot: 'kinopeer_home_bot', chat: { name: 'Alex', type: 'private' }, refused: null })
    expect(((await (await fetch(`${app}/api/settings`)).json()) as ServerSettings).notifications).toBe(true)
  })
})

describe('settingsMiddleware: Live Activity', () => {
  async function setUp(stored?: StoredLiveActivity) {
    const notify = await fakeNotifyApp()
    const store = new SettingsStore(dir)
    if (stored) await store.update({ liveActivity: stored })
    const liveActivities = { endAll: vi.fn(async () => {}), liftWait: vi.fn() }
    const app = await serve(settingsMiddleware({ store, notifyApp: { base: notify.base }, liveActivities }))
    const send = (method: string, path: string, body?: unknown) =>
      fetch(`${app}/api/settings/live-activity${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    const status = async () => ((await (await fetch(`${app}/api/settings`)).json()) as ServerSettings).liveActivity
    return { app, notify, store, send, status, liveActivities }
  }
  const saved: StoredLiveActivity = { device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'ru' }
  const body = { device: ` ${NOTIFY_DEVICE} `, token: ` ${NOTIFY_TOKEN} `, language: 'en' }

  it('checks the device and token with Notify!, saves them, and never answers with the token', async () => {
    const { send, store, status, notify } = await setUp()
    const response = await send('PUT', '', body)
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).not.toContain(NOTIFY_TOKEN)
    expect((JSON.parse(text) as ServerSettings).liveActivity).toEqual({ device: NOTIFY_DEVICE, refused: null })
    expect(store.current.liveActivity).toEqual({ device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en' })
    expect(notify.seen).toEqual([expect.objectContaining({ method: 'GET', id: NOTIFY_DEVICE })])
    // Nothing was started by checking.
    expect(notify.activities.size).toBe(0)
    expect(await status()).toEqual({ device: NOTIFY_DEVICE, refused: null })
  })

  it('refuses a token Notify! doesn’t know, saving nothing', async () => {
    const { send, store } = await setUp()
    const response = await send('PUT', '', { ...body, token: 'Zq7Rt1Vw4Xy8Bc2' })
    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({ error: 'invalid-key' })
    expect(store.current.liveActivity).toBeUndefined()
  })

  it('says Notify! didn’t answer, saving nothing', async () => {
    const { send, store, notify } = await setUp()
    notify.state.down = true
    const response = await send('PUT', '', body)
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'unreachable' })
    expect(store.current.liveActivity).toBeUndefined()
  })

  it.each([
    ['a device ID that would steer the path', { ...body, device: 'IO/../x' }],
    ['a token that would add to the query', { ...body, token: 'Ab3&new=1' }],
    ['no language', { device: NOTIFY_DEVICE, token: NOTIFY_TOKEN }],
    ['nothing', {}],
  ])('refuses %s, asking Notify! nothing', async (_name, sent) => {
    const { send, notify } = await setUp()
    const response = await send('PUT', '', sent)
    expect(response.status).toBe(400)
    expect(notify.seen).toEqual([])
  })

  // `false`, `0` and `""` are JSON that isn't an object, which once went unanswered (#748); `1`,
  // `true` and `[]` once started a test, reading no language in them.
  it.each(
    [
      ['PUT', ''],
      ['POST', '/test'],
    ].flatMap(([method, path]) => ['{', 'false', '0', '""', '1', 'true', '[]'].map((body) => [method, path, body])),
  )('answers 400 to %s %s with the body %s, asking Notify! nothing', async (method, path, body) => {
    const { app, store, notify } = await setUp(saved)
    const response = await fetch(`${app}/api/settings/live-activity${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(2000),
    })
    expect([response.status, await response.json()]).toEqual([400, { error: 'bad-request' }])
    expect(notify.seen).toEqual([])
    expect(store.current.liveActivity).toEqual(saved)
  })

  it('gives up checking the device with Notify! when the browser gives up on saving it', async () => {
    const silent = await silentService()
    const app = await serve(settingsMiddleware({ store: new SettingsStore(dir), notifyApp: { base: silent.base } }))
    await abandon(`${app}/api/settings/live-activity`, silent.received, saving(body))
    expect(await settlesWithin(silent.closed, 1000)).toBe(true)
  })

  it('ends the test’s activity even when the browser leaves before Notify! answers its start', async () => {
    const store = new SettingsStore(dir)
    await store.update({ liveActivity: saved })
    let answer!: () => void
    const held = new Promise<void>((resolve) => (answer = resolve))
    let receive!: () => void
    const received = new Promise<void>((resolve) => (receive = resolve))
    const methods: (string | undefined)[] = []
    const notify = await listen(async (request, response) => {
      methods.push(request.method)
      if (request.method === 'POST') {
        receive()
        await held
      }
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ success: true, activityId: 'LA7Q2ZKM' }))
    })
    const app = await serve(settingsMiddleware({ store, notifyApp: { base: notify } }))
    await abandon(`${app}/api/settings/live-activity/test`, received, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: 'en' }) })
    answer()
    await vi.waitFor(() => expect(methods).toEqual(['POST', 'DELETE']))
  })

  it('lifts the downloads’ start wait once a test goes through, and not when Notify! refused it', async () => {
    const { send, notify, liveActivities } = await setUp(saved)
    notify.state.answers.push({ status: 409, body: { error: 'Conflict' } })
    expect((await send('POST', '/test', { language: 'en' })).status).toBe(422)
    expect(liveActivities.liftWait).not.toHaveBeenCalled()
    expect((await send('POST', '/test', { language: 'en' })).status).toBe(200)
    expect(liveActivities.liftWait).toHaveBeenCalledTimes(1)
  })

  it.each([{}, null])('writes the test in the saved device’s language when none is asked, with the body %j', async (body) => {
    const { send, notify } = await setUp(saved)
    expect((await send('POST', '/test', body)).status).toBe(200)
    expect(notify.seen[0].body.body).toBe('Live Activity включены. Здесь будет виден ход загрузки, для которой включено «Уведомить о завершении».')
  })

  it('keeps the activities when the same device is saved again, in another language', async () => {
    const { send, liveActivities, store } = await setUp(saved)
    await send('PUT', '', body)
    expect(liveActivities.endAll).not.toHaveBeenCalled()
    expect(store.current.liveActivity?.language).toBe('en')
  })

  it('keeps the activities when the device Notify! refused isn’t saved', async () => {
    const { send, liveActivities } = await setUp(saved)
    expect((await send('PUT', '', { ...body, device: 'ABC12345' })).status).toBe(422)
    expect(liveActivities.endAll).not.toHaveBeenCalled()
  })

  it('ends the activities when a new token is saved, once it’s saved, so one starting meanwhile sees it and ends too', async () => {
    const { send, liveActivities, store } = await setUp({ ...saved, token: 'Zq7Rt1Vw4Xy8Bc2' })
    const saved_ = vi.fn(() => store.current.liveActivity?.token)
    liveActivities.endAll.mockImplementation(async () => void saved_())
    await send('PUT', '', body)
    expect(liveActivities.endAll).toHaveBeenCalledTimes(1)
    expect(saved_).toHaveReturnedWith(NOTIFY_TOKEN)
  })

  it('starts afresh for another device saved with the same token: the old one’s activities end and its refusal goes', async () => {
    const { send, store, notify, liveActivities } = await setUp({ ...saved, device: 'ABC12345', refused: 'device' })
    notify.state.answers.push({ status: 200, body: { activities: [] } })
    expect((await send('PUT', '', body)).status).toBe(200)
    expect(store.current.liveActivity).toEqual({ device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en' })
    expect(liveActivities.endAll).toHaveBeenCalledTimes(1)
  })

  it('keeps the activities when the new device couldn’t be saved', async () => {
    const { send, store, liveActivities } = await setUp({ ...saved, token: 'Zq7Rt1Vw4Xy8Bc2' })
    vi.spyOn(store, 'updateLiveActivity').mockRejectedValueOnce(new Error('read-only'))
    expect((await send('PUT', '', body)).status).toBe(500)
    expect(liveActivities.endAll).not.toHaveBeenCalled()
  })

  it('lifts a refused token when the same one is saved again and Notify! knows it, keeping a refused device', async () => {
    const { send, store } = await setUp({ ...saved, refused: 'token' })
    await send('PUT', '', body)
    expect(store.current.liveActivity).toEqual({ device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en' })
    await store.update({ liveActivity: { ...saved, refused: 'device' } })
    await send('PUT', '', body)
    expect(store.current.liveActivity).toEqual({ device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en', refused: 'device' })
  })

  it('starts a test activity in the language asked and ends it, kept on the Lock Screen a minute', async () => {
    const { send, notify, status } = await setUp({ ...saved, refused: 'device' })
    const response = await send('POST', '/test', { language: 'en' })
    expect(response.status).toBe(200)
    expect(notify.seen.map(({ method, id }) => `${method} ${id}`)).toEqual([`POST ${NOTIFY_DEVICE}`, 'DELETE LA000001'])
    expect(notify.seen[0].body).toEqual({
      title: 'Kinopeer',
      body: 'Live Activities are on. A download with Notify when finished shows its progress here.',
      symbol: 'checkmark.circle.fill',
      tint: '#2CC5CC',
    })
    expect(notify.seen[1].body).toEqual({ keepFor: TEST_ACTIVITY_KEEP_S })
    // What Notify! answered now replaces what it answered the downloads' activities.
    expect(await status()).toEqual({ device: NOTIFY_DEVICE, refused: null })
  })

  it.each([
    ['the token', 403, 'token-rejected', 'token'],
    ['the device', 409, 'device-rejected', 'device'],
  ] as const)('says when Notify! refused %s, and keeps it, with nothing to end', async (_name, answered, error, refused) => {
    const { send, notify, store } = await setUp(saved)
    notify.state.answers.push({ status: answered, body: { error: 'Refused' } })
    const response = await send('POST', '/test', { language: 'en' })
    expect(response.status).toBe(422)
    expect(await response.json()).toEqual({ error })
    expect(store.current.liveActivity?.refused).toBe(refused)
    expect(notify.seen).toHaveLength(1)
  })

  it('counts the test as shown once it started, when Notify! doesn’t answer its end, and says so in the log', async () => {
    const { send, notify } = await setUp(saved)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    notify.state.answers.push({ status: 200, body: { success: true, activityId: 'LA7Q2ZKM', expiresAt: '2026-08-21T06:40:00.000Z' } }, { status: 503, body: { error: 'Down' } })
    const response = await send('POST', '/test', { language: 'en' })
    expect(response.status).toBe(200)
    expect(warn).toHaveBeenCalledWith('[kinopeer] Notify! didn’t end the test Live Activity')
  })

  it('says how long Apple holds starts back on the device', async () => {
    const { send, notify, store } = await setUp(saved)
    notify.state.answers.push({ status: 429, body: { error: 'Too Many Requests', retryAfterSeconds: 1043, unansweredStarts: 2 } })
    const response = await send('POST', '/test', { language: 'en' })
    expect(response.status).toBe(429)
    expect(await response.json()).toEqual({ error: 'rate-limited', retryAfterMs: 1_043_000 })
    expect(store.current.liveActivity?.refused).toBeUndefined()
  })

  it('says Notify! didn’t answer the test when Notify! itself asks to wait, not that Apple holds starts back', async () => {
    const { send, notify } = await setUp(saved)
    notify.state.answers.push({ status: 503, body: { error: 'Service Unavailable' }, headers: { 'Retry-After': '30' } })
    const response = await send('POST', '/test', { language: 'en' })
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'unreachable' })
  })

  it('says Notify! didn’t answer the test when Apple holds it back without saying for how long', async () => {
    const { send, notify } = await setUp(saved)
    notify.state.answers.push({ status: 429, body: { error: 'Too Many Requests' } })
    const response = await send('POST', '/test', { language: 'en' })
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'unreachable' })
  })

  it('logs nothing when the test’s activity ends as asked', async () => {
    const { send } = await setUp(saved)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await send('POST', '/test', { language: 'en' })).status).toBe(200)
    expect(warn).not.toHaveBeenCalled()
  })

  it('says in the log when Notify! refuses to end the test’s activity', async () => {
    const { send, notify } = await setUp(saved)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    notify.state.answers.push({ status: 200, body: { success: true, activityId: 'LA7Q2ZKM', expiresAt: '2026-08-21T06:40:00.000Z' } }, { status: 409, body: { error: 'Conflict' } })
    expect((await send('POST', '/test', { language: 'en' })).status).toBe(200)
    expect(warn).toHaveBeenCalledWith('[kinopeer] Notify! refused to end the test Live Activity: the device')
  })

  it('says Notify! didn’t answer the test', async () => {
    const { send, notify } = await setUp(saved)
    notify.state.down = true
    const response = await send('POST', '/test', { language: 'en' })
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'unreachable' })
  })

  it('has nothing to test without a device', async () => {
    const { send } = await setUp()
    const response = await send('POST', '/test', { language: 'en' })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'not-configured' })
  })

  it('ends the activities and forgets the device when turned off, forgotten first, so one starting meanwhile ends too', async () => {
    const { send, store, liveActivities } = await setUp(saved)
    const seen = vi.fn(() => store.current.liveActivity)
    liveActivities.endAll.mockImplementation(async () => void seen())
    const response = await send('DELETE', '')
    expect(response.status).toBe(200)
    expect(((await response.json()) as ServerSettings).liveActivity).toEqual({ device: null, refused: null })
    expect(store.current.liveActivity).toBeUndefined()
    expect(liveActivities.endAll).toHaveBeenCalledTimes(1)
    expect(seen).toHaveReturnedWith(undefined)
  })

  it('forgets the device even when the activities couldn’t be ended, and says so in the log', async () => {
    const { send, store, liveActivities } = await setUp(saved)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    liveActivities.endAll.mockRejectedValueOnce(new Error('down'))
    expect((await send('DELETE', '')).status).toBe(200)
    expect(store.current.liveActivity).toBeUndefined()
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('[kinopeer] could not end the Live Activities'))
  })

  it('lifts a refused device when a new token is saved for it', async () => {
    const { send, store } = await setUp({ ...saved, token: 'Zq7Rt1Vw4Xy8Bc2', refused: 'device' })
    await send('PUT', '', body)
    expect(store.current.liveActivity).toEqual({ device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en' })
  })

  it('writes nothing when a test answers as the last one did', async () => {
    const { send, store } = await setUp(saved)
    const before = store.current
    expect((await send('POST', '/test', { language: 'en' })).status).toBe(200)
    expect(store.current).toBe(before)
  })

  it.each([
    ['another token', { ...saved, token: 'Zq7Rt1Vw4Xy8Bc2' }],
    ['another device', { ...saved, device: 'ABC12345' }],
  ])('doesn’t keep a test’s refusal for %s saved while it was on its way', async (_name, other) => {
    const store = new SettingsStore(dir)
    await store.update({ liveActivity: saved })
    const notify = await listen(async (_request, response) => {
      await store.update({ liveActivity: other })
      response.statusCode = 403
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ error: 'Forbidden' }))
    })
    const app = await serve(settingsMiddleware({ store, notifyApp: { base: notify } }))
    const response = await fetch(`${app}/api/settings/live-activity/test`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(response.status).toBe(422)
    expect(store.current.liveActivity).toEqual(other)
  })
})

function patchTelemetry(app: string, body: unknown, contentType = 'application/json') {
  return fetch(`${app}/api/settings/telemetry`, {
    method: 'PATCH',
    headers: { 'Content-Type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('settingsMiddleware: telemetry switches', () => {
  it('says the install ID kept, and forgets it for a new random one on DELETE, keeping the rest (#642)', async () => {
    const store = new SettingsStore(dir)
    await store.update({ telemetry: { usage: false }, installId: 'c0ffee00-0000-4000-8000-000000000000' })
    const app = await kinopeer(store)
    const settings = (await (await fetch(`${app}/api/settings`)).json()) as ServerSettings
    expect(settings.telemetry?.installId).toBe('c0ffee00-0000-4000-8000-000000000000')

    const reset = await fetch(`${app}/api/settings/telemetry/install-id`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })
    expect(reset.status).toBe(200)
    const installId = ((await reset.json()) as ServerSettings).telemetry?.installId
    expect(installId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(installId).not.toBe('c0ffee00-0000-4000-8000-000000000000')
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))).toEqual({ telemetry: { usage: false }, installId })
  })

  it('refuses to reset the install ID while settings.json can’t be read, which the write would replace', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), '{ "telemetry": { "errors": false }, }')
    const app = await kinopeer(new SettingsStore(dir))
    const reset = await fetch(`${app}/api/settings/telemetry/install-id`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })
    expect([reset.status, await reset.json()]).toEqual([409, { error: 'unreadable' }])
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('{ "telemetry": { "errors": false }, }')
  })

  it('keeps the install told about telemetry on PUT, not the line dismissed, keeping the rest', async () => {
    const store = new SettingsStore(dir)
    await store.update({ telemetry: { usage: false } })
    const app = await kinopeer(store)
    const noticed = await fetch(`${app}/api/settings/telemetry/noticed`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(noticed.status).toBe(200)
    expect(((await noticed.json()) as ServerSettings).telemetry).toMatchObject({ usage: { on: false }, noticed: true, dismissed: false })
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))).toEqual({ telemetry: { usage: false }, telemetryNoticed: true })
  })

  it('keeps Downloads’ line about telemetry dismissed on PUT, and the install told with it, keeping the rest (#679)', async () => {
    const store = new SettingsStore(dir)
    await store.update({ telemetry: { usage: false } })
    const app = await kinopeer(store)
    const dismissed = await fetch(`${app}/api/settings/telemetry/dismissed`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(dismissed.status).toBe(200)
    expect(((await dismissed.json()) as ServerSettings).telemetry).toMatchObject({ usage: { on: false }, noticed: true, dismissed: true })
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))).toEqual({ telemetry: { usage: false }, telemetryNoticed: true, telemetryDismissed: true })
  })

  it('refuses to keep the line dismissed while settings.json can’t be read, and leaves a kept one as it is', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), '{ "telemetry": { "errors": false }, }')
    const put = async () => fetch(`${await kinopeer(new SettingsStore(dir))}/api/settings/telemetry/dismissed`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const refused = await put()
    expect([refused.status, await refused.json()]).toEqual([409, { error: 'unreadable' }])
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('{ "telemetry": { "errors": false }, }')
    // Told by the line shown, not dismissed, or a hand-edited file dismissed but not told: written whole.
    for (const before of ['{"telemetryNoticed":true}', '{"telemetryDismissed":true}']) {
      await writeFile(join(dir, 'settings.json'), before)
      expect([(await put()).status, JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))], before).toEqual([200, { telemetryNoticed: true, telemetryDismissed: true }])
    }
    // Both kept already: nothing to write, so the file stays as it was written.
    await writeFile(join(dir, 'settings.json'), '{"telemetryNoticed":true,"telemetryDismissed":true}')
    const kept = await put()
    expect([kept.status, ((await kept.json()) as ServerSettings).telemetry?.dismissed]).toEqual([200, true])
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('{"telemetryNoticed":true,"telemetryDismissed":true}')
  })

  it('refuses to keep the notice while settings.json can’t be read, which the write would replace, and leaves a kept one as it is', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), '{ "telemetry": { "errors": false }, }')
    const put = async () => fetch(`${await kinopeer(new SettingsStore(dir))}/api/settings/telemetry/noticed`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const refused = await put()
    expect([refused.status, await refused.json()]).toEqual([409, { error: 'unreadable' }])
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('{ "telemetry": { "errors": false }, }')
    // Kept already: nothing to write, so the file stays as it was written.
    await writeFile(join(dir, 'settings.json'), '{"telemetryNoticed":true}')
    const kept = await put()
    expect([kept.status, ((await kept.json()) as ServerSettings).telemetry?.noticed]).toEqual([200, true])
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('{"telemetryNoticed":true}')
  })

  it('says both on by default, as no one has set them', async () => {
    const app = await kinopeer(new SettingsStore(dir))
    const settings = (await (await fetch(`${app}/api/settings`)).json()) as ServerSettings
    expect(settings.telemetry).toEqual({ errors: { on: true, source: null }, usage: { on: true, source: null }, installId: null, noticed: false, dismissed: false })
  })

  it('says nothing of the switches while settings.json can’t be read, so the senders send nothing, until a save writes it anew', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), '{ "telemetry": { "errors": false }, }')
    const app = await kinopeer(new SettingsStore(dir))
    const settings = (await (await fetch(`${app}/api/settings`)).json()) as ServerSettings
    expect(settings.telemetry).toBeUndefined()
    const saved = (await (await patchTelemetry(app, { errors: false })).json()) as ServerSettings
    expect(saved.telemetry).toEqual({ errors: { on: false, source: 'saved' }, usage: { on: true, source: null }, installId: null, noticed: false, dismissed: false })
  })

  it('saves only the switches sent, so changes from two devices both stay', async () => {
    const store = new SettingsStore(dir)
    const app = await kinopeer(store)

    const first = await patchTelemetry(app, { usage: false })
    expect(first.status).toBe(200)
    expect(((await first.json()) as ServerSettings).telemetry).toEqual({ errors: { on: true, source: null }, usage: { on: false, source: 'saved' }, installId: null, noticed: false, dismissed: false })

    await patchTelemetry(app, { errors: false })
    await patchTelemetry(app, { errors: true })

    const settings = (await (await fetch(`${app}/api/settings`)).json()) as ServerSettings
    expect(settings.telemetry).toEqual({ errors: { on: true, source: 'saved' }, usage: { on: false, source: 'saved' }, installId: null, noticed: false, dismissed: false })
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))).toEqual({ telemetry: { errors: true, usage: false } })
  })

  it('says a switch the environment sets, over the one saved, and refuses to change it, saving nothing', async () => {
    const store = new SettingsStore(dir)
    await store.update({ telemetry: { errors: true, usage: true } })
    const app = await kinopeer(store, { envTelemetry: { errors: false } })

    const settings = (await (await fetch(`${app}/api/settings`)).json()) as ServerSettings
    expect(settings.telemetry).toEqual({ errors: { on: false, source: 'env' }, usage: { on: true, source: 'saved' }, installId: null, noticed: false, dismissed: false })

    const refused = await patchTelemetry(app, { errors: true, usage: false })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({ error: 'env-telemetry' })
    expect(store.current.telemetry).toEqual({ errors: true, usage: true })
    // The other switch is still the app's.
    expect((await patchTelemetry(app, { usage: false })).status).toBe(200)
    expect(store.current.telemetry).toEqual({ errors: true, usage: false })
  })

  it('rejects unknown fields, values that aren’t on or off and bodies that aren’t JSON, and saves nothing', async () => {
    const store = new SettingsStore(dir)
    const app = await kinopeer(store)
    for (const body of [{ crashes: false }, { errors: 'off' }, { usage: null }, ['errors'], null, '{']) {
      expect((await patchTelemetry(app, body)).status).toBe(400)
    }
    expect((await patchTelemetry(app, { errors: false }, 'text/plain')).status).toBe(415)
    expect(store.current.telemetry).toBeUndefined()
  })
})


function patchUpdates(app: string, body: unknown, contentType = 'application/json') {
  return fetch(`${app}/api/settings/updates`, {
    method: 'PATCH',
    headers: { 'Content-Type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('settingsMiddleware: the update check (#715)', () => {
  const updates = (available: string | null = '1.5.0', env?: boolean): SettingsConfig['updates'] => ({ install: 'compose', env, available: () => available })
  const read = async (app: string) => ((await (await fetch(`${app}/api/settings`)).json()) as ServerSettings).updates

  it('says nothing of it where the server checks for no updates, and refuses its switch there', async () => {
    const app = await kinopeer(new SettingsStore(dir))
    expect(await read(app)).toBeUndefined()
    const refused = await patchUpdates(app, { check: false })
    expect([refused.status, await refused.json()]).toEqual([404, { error: 'not-found' }])
  })

  it('says the switch on by default, the install and the newer version found', async () => {
    const app = await kinopeer(new SettingsStore(dir), { updates: updates() })
    expect(await read(app)).toEqual({ check: { on: true, source: null }, install: 'compose', available: '1.5.0' })
  })

  it('turns the check off and on, saving it, and says no version while it’s off', async () => {
    const store = new SettingsStore(dir)
    await store.update({ telemetry: { usage: false } })
    const app = await kinopeer(store, { updates: updates() })

    const off = await patchUpdates(app, { check: false })
    expect(off.status).toBe(200)
    expect(((await off.json()) as ServerSettings).updates).toEqual({ check: { on: false, source: 'saved' }, install: 'compose', available: null })
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))).toEqual({ telemetry: { usage: false }, updateCheck: false })

    const on = await patchUpdates(app, { check: true })
    expect(((await on.json()) as ServerSettings).updates).toEqual({ check: { on: true, source: 'saved' }, install: 'compose', available: '1.5.0' })
  })

  it.each([{}, { check: 'off' }, { check: null }, { check: false, available: '9.9.9' }, [false], 'false', null, '{"check":'])('refuses the body %j, saving nothing', async (body) => {
    const store = new SettingsStore(dir)
    const app = await kinopeer(store, { updates: updates() })
    const refused = await patchUpdates(app, body === null ? 'null' : body)
    expect([refused.status, await refused.json()]).toEqual([400, { error: 'bad-request' }])
    expect(store.current.updateCheck).toBeUndefined()
  })

  it('refuses a body that isn’t JSON, which another site’s form could send', async () => {
    const app = await kinopeer(new SettingsStore(dir), { updates: updates() })
    expect((await patchUpdates(app, '{"check":false}', 'text/plain')).status).toBe(415)
  })

  it('says the switch the environment sets, over the one saved, and refuses to change it, saving nothing', async () => {
    const store = new SettingsStore(dir)
    await store.update({ updateCheck: true })
    const app = await kinopeer(store, { updates: updates('1.5.0', false) })
    expect(await read(app)).toEqual({ check: { on: false, source: 'env' }, install: 'compose', available: null })
    const refused = await patchUpdates(app, { check: true })
    expect([refused.status, await refused.json()]).toEqual([409, { error: 'env-update-check' }])
    expect(store.current.updateCheck).toBe(true)
  })

  it('says nothing of it while settings.json can’t be read, where a switch saved off would read as on', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), '{ "updateCheck": false, }')
    const app = await kinopeer(new SettingsStore(dir), { updates: updates() })
    expect(await read(app)).toBeUndefined()
  })

  it('refuses the switch while settings.json can’t be read, which the write would replace', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), '{ "updateCheck": false, "tmdbApiKey": "kept", }')
    const app = await kinopeer(new SettingsStore(dir), { updates: updates() })
    const refused = await patchUpdates(app, { check: true })
    expect([refused.status, await refused.json()]).toEqual([409, { error: 'unreadable' }])
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('{ "updateCheck": false, "tmdbApiKey": "kept", }')
  })
})

function patchHosts(app: string, body: unknown, contentType = 'application/json') {
  return fetch(`${app}/api/settings/allowed-hosts`, {
    method: 'PATCH',
    headers: { 'Content-Type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('settingsMiddleware: allowed addresses (#745)', () => {
  const hosts = (env?: string, refused = new RefusedHosts(() => 1000)): SettingsConfig['hosts'] => ({ env: allowedHosts(env).allowed, refused })
  const read = async (app: string) => ((await (await fetch(`${app}/api/settings`)).json()) as ServerSettings).allowedHosts

  it('says nothing of them where the server has no host check, and refuses a change there', async () => {
    const app = await kinopeer(new SettingsStore(dir))
    expect(await read(app)).toBeUndefined()
    const refused = await patchHosts(app, { add: 'kino.example.com' })
    expect([refused.status, await refused.json()]).toEqual([404, { error: 'not-found' }])
  })

  it('says the environment’s entries, the saved ones and the names refused lately but not allowed since', async () => {
    const store = new SettingsStore(dir)
    await store.update({ allowedHosts: ['.tail1234.ts.net', '*'] })
    const refused = new RefusedHosts(() => 1000)
    for (const name of ['rebound.example', 'machine.tail1234.ts.net', 'kino.example.com']) refused.record(name)
    const app = await kinopeer(store, { hosts: hosts('kino.example.com, .proxy.example', refused) })

    expect(await read(app)).toEqual({
      any: false,
      env: ['kino.example.com', '.proxy.example'],
      saved: ['.tail1234.ts.net'],
      refused: [{ name: 'rebound.example', at: 1000 }],
    })
  })

  it('says when the environment lets every address in', async () => {
    const app = await kinopeer(new SettingsStore(dir), { hosts: hosts('*') })
    expect(await read(app)).toEqual({ any: true, env: [], saved: [], refused: [] })
  })

  it('adds an entry as the check reads it, keeping the others, and adds one there already only once', async () => {
    const store = new SettingsStore(dir)
    await store.update({ tmdbApiKey: 'kept', allowedHosts: ['kino.example.com'] })
    const app = await kinopeer(store, { hosts: hosts() })

    const added = await patchHosts(app, { add: '*.Tail1234.ts.net' })
    expect(added.status).toBe(200)
    expect(((await added.json()) as ServerSettings).allowedHosts?.saved).toEqual(['kino.example.com', '.tail1234.ts.net'])
    // One there already writes nothing.
    const before = store.current
    await patchHosts(app, { add: '.tail1234.ts.net' })
    expect(store.current).toBe(before)
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))).toEqual({ tmdbApiKey: 'kept', allowedHosts: ['kino.example.com', '.tail1234.ts.net'] })
  })

  it('removes an entry, the others staying, and answers as well for one that isn’t there', async () => {
    const store = new SettingsStore(dir)
    await store.update({ allowedHosts: ['kino.example.com', '.tail1234.ts.net'] })
    const app = await kinopeer(store, { hosts: hosts() })

    const removed = await patchHosts(app, { remove: 'Kino.Example.com' })
    expect(removed.status).toBe(200)
    expect(((await removed.json()) as ServerSettings).allowedHosts?.saved).toEqual(['.tail1234.ts.net'])
    const absent = await patchHosts(app, { remove: 'other.example.com' })
    expect(absent.status).toBe(200)
    expect(store.current.allowedHosts).toEqual(['.tail1234.ts.net'])
  })

  it.each([
    [{ add: '.lan' }, 422, 'too-broad'],
    [{ add: 'umbrel.local' }, 422, 'always-allowed'],
    [{ add: '192.168.1.5' }, 422, 'always-allowed'],
    [{ add: '*' }, 400, 'invalid-host'],
    [{ add: 'http://kino.example.com/x' }, 400, 'invalid-host'],
    [{ remove: 'a.example b.example' }, 400, 'invalid-host'],
    [{ add: 42 }, 400, 'bad-request'],
    [{}, 400, 'bad-request'],
    [{ add: 'kino.example.com', remove: 'other.example.com' }, 400, 'bad-request'],
    [{ add: 'kino.example.com', more: true }, 400, 'bad-request'],
    [['kino.example.com'], 400, 'bad-request'],
    ['{"add":', 400, 'bad-request'],
    // JSON that isn't an object (#748).
    ['false', 400, 'bad-request'],
    ['0', 400, 'bad-request'],
    ['""', 400, 'bad-request'],
  ])('refuses %j with %i %s, saving nothing', async (body, status, error) => {
    const store = new SettingsStore(dir)
    const app = await kinopeer(store, { hosts: hosts() })
    const refused = await patchHosts(app, body)
    expect([refused.status, await refused.json()]).toEqual([status, { error }])
    expect(store.current.allowedHosts).toBeUndefined()
  })

  it('refuses a body that isn’t JSON, which another site’s form could send', async () => {
    const app = await kinopeer(new SettingsStore(dir), { hosts: hosts() })
    expect((await patchHosts(app, '{"add":"kino.example.com"}', 'text/plain')).status).toBe(415)
  })

  it('refuses to remove the entry the page is open at, which would lock it out, but not one the environment allows too', async () => {
    const store = new SettingsStore(dir)
    await store.update({ allowedHosts: ['.tail1234.ts.net', 'kino.example.com'] })
    const app = await kinopeer(store, { hosts: hosts('kino.example.com') })
    const remove = (entry: string, headers: Record<string, string>) => sendWithHost(app, '/api/settings/allowed-hosts', headers, 'PATCH', { remove: entry })

    const locked = await remove('.tail1234.ts.net', { host: 'machine.tail1234.ts.net:8797' })
    expect([locked.status, JSON.parse(locked.body)]).toEqual([409, { error: 'in-use' }])
    // Behind a proxy that names the page's host in X-Forwarded-Host.
    const behindProxy = await remove('.tail1234.ts.net', { host: '127.0.0.1', 'x-forwarded-host': 'machine.tail1234.ts.net' })
    expect(behindProxy.status).toBe(409)
    expect(store.current.allowedHosts).toEqual(['.tail1234.ts.net', 'kino.example.com'])

    // Another saved entry, while one left lets the page in.
    expect((await remove('kino.example.com', { host: 'machine.tail1234.ts.net' })).status).toBe(200)
    await store.updateAllowedHosts({ add: 'kino.example.com' }, () => true)
    expect((await remove('kino.example.com', { host: 'kino.example.com' })).status).toBe(200)
    expect((await remove('.tail1234.ts.net', { host: '192.168.1.5:8797' })).status).toBe(200)
    expect(store.current.allowedHosts).toEqual([])
  })

  it('removes one of two entries sent at once from the same page and refuses the other, which would lock the page out', async () => {
    const store = new SettingsStore(dir)
    await store.update({ allowedHosts: ['machine.tail1234.ts.net', '.tail1234.ts.net'] })
    const app = await kinopeer(store, { hosts: hosts() })
    const remove = (entry: string) => sendWithHost(app, '/api/settings/allowed-hosts', { host: 'machine.tail1234.ts.net' }, 'PATCH', { remove: entry })

    const answers = await Promise.all([remove('machine.tail1234.ts.net'), remove('.tail1234.ts.net')])

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(store.current.allowedHosts).toHaveLength(1)
  })

  it('says when the write fails, and logs it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = new SettingsStore(dir)
    vi.spyOn(store, 'change').mockRejectedValueOnce(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }))
    const app = await kinopeer(store, { hosts: hosts() })
    const response = await patchHosts(app, { add: 'kino.example.com' })
    expect([response.status, await response.json()]).toEqual([500, { error: 'storage' }])
    expect(warn).toHaveBeenCalledWith('[kinopeer] could not write settings.json; is the data directory writable?')
  })

  it('writes nothing for a removal of an entry that isn’t there, with none saved', async () => {
    const store = new SettingsStore(dir)
    await store.update({ tmdbApiKey: 'kept' })
    const app = await kinopeer(store, { hosts: hosts() })
    const before = store.current
    expect((await patchHosts(app, { remove: 'other.example.com' })).status).toBe(200)
    expect(store.current).toBe(before)
  })

  it('says nothing of them while settings.json can’t be read, so Settings offers no change that would fail', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), '{ "allowedHosts": [], }')
    const app = await kinopeer(new SettingsStore(dir), { hosts: hosts() })
    expect(await read(app)).toBeUndefined()
  })

  it('refuses a change while settings.json can’t be read, which the write would replace', async () => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), '{ "allowedHosts": [], "tmdbApiKey": "kept", }')
    const app = await kinopeer(new SettingsStore(dir), { hosts: hosts() })
    const refused = await patchHosts(app, { add: 'kino.example.com' })
    expect([refused.status, await refused.json()]).toEqual([409, { error: 'unreadable' }])
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('{ "allowedHosts": [], "tmdbApiKey": "kept", }')
  })
})
