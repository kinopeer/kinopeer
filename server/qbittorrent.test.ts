import { request as httpRequest } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { baseOf } from './address.ts'
import type { Container } from './container.ts'
import { SOURCE_HEADER, checkQbittorrent, qbittorrentBridge, qbittorrentMiddleware, type QbittorrentConfig } from './qbittorrent.ts'
import { abandon, closeServers, CLOSED_ADDRESS, fakeQbittorrent, listen, serve, settlesWithin, silentService } from './test/fakes.ts'

/** Kinopeer's side, the middleware under test, with the address as the environment or the app gives it. */
const kinopeer = ({ url, ...config }: Omit<QbittorrentConfig, 'url'> & { url?: string }) => serve(qbittorrentMiddleware({ ...config, url: () => baseOf(url) }))

/** A request from Kinopeer's client, which marks every one (src/api/qbittorrent/client.ts). */
const call = (url: string, init: RequestInit = {}) =>
  fetch(url, { ...init, headers: { 'X-Kinopeer': '1', ...(init.headers as Record<string, string> | undefined) } })

/** Sends `path` as written: `fetch` would resolve its dots and backslashes first, as browsers do. */
function sendRaw(base: string, path: string): Promise<number> {
  const { hostname, port } = new URL(base)
  return new Promise((resolve, reject) => {
    const headers = { 'X-Kinopeer': '1', 'Content-Type': 'application/x-www-form-urlencoded' }
    const request = httpRequest({ hostname, port, path, method: 'POST', headers }, (response) => {
      response.resume()
      resolve(response.statusCode!)
    })
    request.on('error', reject)
    request.end('username=admin&password=x')
  })
}

afterEach(async () => {
  vi.useRealTimers()
  await closeServers()
})

describe('qbittorrentMiddleware', () => {
  it('passes other paths on and reports a missing address', async () => {
    const base = await kinopeer({})
    expect((await fetch(`${base}/prowlarr/search`)).status).toBe(404)
    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(503)
  })

  it('gives up its request to qBittorrent when the browser gives up on it', async () => {
    const qbittorrent = await silentService()
    const base = await kinopeer({ url: qbittorrent.base })

    await abandon(`${base}/qbt/api/v2/sync/maindata?rid=0`, qbittorrent.received, { headers: { 'X-Kinopeer': '1' } })

    expect(await settlesWithin(qbittorrent.closed, 1000)).toBe(true)
  })

  it('never passes browser cookies on and keeps the browser away from /auth', async () => {
    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: `${qbt.base}/` })

    const response = await call(`${base}/qbt/api/v2/app/version`, { headers: { Cookie: 'SID=sid1' } })
    expect(response.status).toBe(403)
    expect(qbt.seen.at(-1)).toMatchObject({ url: '/api/v2/app/version', cookie: undefined, origin: qbt.base })

    const login = await call(`${base}/qbt/api/v2/auth/login`, {
      method: 'POST',
      body: new URLSearchParams({ username: 'admin', password: 'pass word' }),
    })
    expect(login.status).toBe(404)
    expect(qbt.logins()).toBe(0)
  })

  describe('in a container (#509)', () => {
    /** A container from where qBittorrent sees Kinopeer at 172.18.0.5, or (null) nowhere it can tell. */
    function inContainer(seen: { address: string; subnet: string } | null | 'fails' = { address: '172.18.0.5', subnet: '172.18.0.0/16' }) {
      const asked: string[] = []
      const container: Container = {
        hostAddress: async () => undefined,
        sourceFor: async (host) => {
          asked.push(host)
          if (seen === 'fails') throw new Error('no answer')
          return seen ?? undefined
        },
      }
      return { container, asked }
    }

    it('says where qBittorrent sees Kinopeer come from when it asks for a login the server has none for', async () => {
      const qbt = await fakeQbittorrent()
      const { container, asked } = inContainer()
      const response = await call(`${await kinopeer({ url: qbt.base, container })}/qbt/api/v2/app/version`)
      expect([response.status, response.headers.get(SOURCE_HEADER)]).toEqual([403, '172.18.0.5 172.18.0.0/16'])
      expect(asked).toEqual(['127.0.0.1'])
    })

    it('says nothing with a login of the server’s, where it can’t tell, or outside a container', async () => {
      const qbt = await fakeQbittorrent()
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const withLogin = inContainer()
      const login = await call(`${await kinopeer({ url: qbt.base, container: withLogin.container, credentials: () => ({ username: 'admin', password: 'wrong' }) })}/qbt/api/v2/app/version`)
      expect([login.status, login.headers.get(SOURCE_HEADER)]).toEqual([403, null])
      expect(withLogin.asked).toEqual([])

      const unknown = await call(`${await kinopeer({ url: qbt.base, container: inContainer(null).container })}/qbt/api/v2/app/version`)
      expect([unknown.status, unknown.headers.get(SOURCE_HEADER)]).toEqual([403, null])
      // A hint that can't be had leaves qBittorrent's answer as it is.
      const failed = await call(`${await kinopeer({ url: qbt.base, container: inContainer('fails').container })}/qbt/api/v2/app/version`)
      expect([failed.status, failed.headers.get(SOURCE_HEADER)]).toEqual([403, null])
      const outside = await call(`${await kinopeer({ url: qbt.base })}/qbt/api/v2/app/version`)
      expect([outside.status, outside.headers.get(SOURCE_HEADER)]).toEqual([403, null])
    })

    it('asks nothing when qBittorrent lets the server in', async () => {
      const qbt = await fakeQbittorrent({ authBypass: true })
      const { container, asked } = inContainer()
      expect((await call(`${await kinopeer({ url: qbt.base, container })}/qbt/api/v2/app/version`)).status).toBe(200)
      expect(asked).toEqual([])
    })
  })

  it('switches to new credentials as soon as they change', async () => {
    const qbt = await fakeQbittorrent()
    let credentials = { username: 'admin', password: 'wrong' }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const base = await kinopeer({ url: qbt.base, credentials: () => credentials })

    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(403)
    credentials = { username: 'admin', password: 'pass word' }
    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(200)
    expect(qbt.logins()).toBe(2)
  })

  it('logs in once with configured credentials and keeps the session to itself', async () => {
    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: qbt.base, credentials: () => ({ username: 'admin', password: 'pass word' }) })

    const responses = await Promise.all(
      [1, 2, 3].map(() => call(`${base}/qbt/api/v2/app/version`, { headers: { Cookie: 'SID=browser' } })),
    )
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200])
    expect(responses.every((response) => !response.headers.has('set-cookie'))).toBe(true)
    expect(qbt.logins()).toBe(1)
    expect(qbt.seen.map((request) => request.cookie)).toEqual(['SID=sid1', 'SID=sid1', 'SID=sid1'])
  })

  it('logs in again when the session expires and retries the request with its body', async () => {
    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: qbt.base, credentials: () => ({ username: 'admin', password: 'pass word' }) })
    await call(`${base}/qbt/api/v2/app/version`)
    qbt.sessions.clear()

    const form = new FormData()
    form.set('urls', 'magnet:?xt=urn:btih:abc')
    const response = await call(`${base}/qbt/api/v2/torrents/add`, { method: 'POST', body: form })
    expect(response.status).toBe(200)
    expect(qbt.logins()).toBe(2)
    const [expired, retried] = qbt.seen.slice(-2)
    expect(expired.cookie).toBe('SID=sid1')
    expect(retried).toMatchObject({ method: 'POST', cookie: 'SID=sid2' })
    expect(retried.contentType).toMatch(/^multipart\/form-data; boundary=/)
    expect(retried.body).toContain('magnet:?xt=urn:btih:abc')
  })

  it.each([false, true])('stops using wrong credentials after one try, so the app asks for a login (legacy: %s)', async (legacy) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const qbt = await fakeQbittorrent({ legacy })
    const base = await kinopeer({ url: qbt.base, credentials: () => ({ username: 'admin', password: 'wrong' }) })

    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(403)
    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(403)
    expect(qbt.logins()).toBe(1)
    expect(warn).toHaveBeenCalledOnce()
    expect(String(warn.mock.calls[0][0])).not.toContain('wrong')
  })

  it('calls the address it has at each request, and logs in afresh at a new one after the old one rejected the login', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // Another qBittorrent, whose login is another.
    let refusals = 0
    const before = await listen((request, response) => {
      if (request.url === '/api/v2/auth/login') refusals++
      response.statusCode = request.url === '/api/v2/auth/login' ? 401 : 403
      response.end()
    })
    const after = await fakeQbittorrent()
    let address = before
    const base = await serve(qbittorrentMiddleware({ url: () => address, credentials: () => ({ username: 'admin', password: 'pass word' }) }))
    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(403)
    expect(refusals).toBe(1)

    // The same login at the new address, where qBittorrent hasn't refused it.
    address = after.base

    expect(await (await call(`${base}/qbt/api/v2/app/version`)).text()).toBe('v5.2.4')
    expect(after.logins()).toBe(1)
    expect(refusals).toBe(1)
  })

  it('answers that qBittorrent has no address while it has none, and asks nothing of it', async () => {
    const base = await kinopeer({})
    const response = await call(`${base}/qbt/api/v2/app/version`)
    expect(response.status).toBe(503)
    // Marked, so the app asks for an address rather than saying qBittorrent didn't answer.
    expect(response.headers.get('x-kinopeer-bridge')).toBe('no-address')
    const elsewhere = await kinopeer({ url: (await fakeQbittorrent()).base })
    expect((await call(`${elsewhere}/qbt/api/v2/app/version`)).headers.get('x-kinopeer-bridge')).toBe('1')
  })

  it('takes an answer at the login that isn’t qBittorrent’s as one to try again later, not a rejected login', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    let logins = 0
    const missing = await listen((request, response) => {
      if (request.url === '/api/v2/auth/login') logins++
      response.statusCode = 404
      response.end('Not found')
    })
    const base = await kinopeer({ url: missing, credentials: () => ({ username: 'admin', password: 'pass word' }) })

    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(404)
    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(404)
    expect(logins).toBe(1)
    vi.setSystemTime(Date.now() + 31_000)
    await call(`${base}/qbt/api/v2/app/version`)
    expect(logins).toBe(2)
  })

  it('waits half a minute before logging in again after qBittorrent banned the address', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: qbt.base, credentials: () => ({ username: 'banned', password: 'pass word' }) })

    // Meanwhile requests go without a session, so auth bypass would still work; here it doesn't.
    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(403)
    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(403)
    expect(qbt.logins()).toBe(1)
    expect(qbt.seen.map((request) => request.cookie)).toEqual([undefined, undefined])

    vi.setSystemTime(Date.now() + 31_000)
    expect((await call(`${base}/qbt/api/v2/app/version`)).status).toBe(403)
    expect(qbt.logins()).toBe(2)
  })

  it('refuses a request that doesn’t come from Kinopeer’s client, so another site can’t act with the server’s session', async () => {
    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: qbt.base, credentials: () => ({ username: 'admin', password: 'pass word' }) })

    // What a form on another site can send: no custom header, so no CORS preflight either.
    const form = await fetch(`${base}/qbt/api/v2/torrents/delete`, {
      method: 'POST',
      body: new URLSearchParams({ hashes: 'all', deleteFiles: 'true' }),
    })
    expect(form.status).toBe(400)
    expect((await fetch(`${base}/qbt/api/v2/torrents/info`)).status).toBe(400)
    // The header needs a preflight, which the bridge never allows.
    const preflight = await fetch(`${base}/qbt/api/v2/torrents/delete`, {
      method: 'OPTIONS',
      headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-kinopeer' },
    })
    expect(preflight.ok).toBe(false)
    expect(preflight.headers.has('access-control-allow-origin')).toBe(false)
    expect(qbt.seen).toEqual([])
    expect(qbt.logins()).toBe(0)
  })

  it('forwards only the calls Kinopeer’s client makes, each with its own method', async () => {
    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: qbt.base })

    const logout = await call(`${base}/qbt/api/v2/auth/logout`, { method: 'POST' })
    expect(logout.status).toBe(404)
    const get = await call(`${base}/qbt/api/v2/torrents/delete`)
    expect(get.status).toBe(405)
    expect(get.headers.get('allow')).toBe('POST')
    const post = await call(`${base}/qbt/api/v2/torrents/info`, { method: 'POST' })
    expect(post.status).toBe(405)
    expect(post.headers.get('allow')).toBe('GET')
    expect(qbt.seen).toEqual([])

    expect((await call(`${base}/qbt/api/v2/torrents/files?hash=a1`)).status).toBe(403)
    expect(qbt.seen).toEqual([expect.objectContaining({ method: 'GET', url: '/api/v2/torrents/files?hash=a1' })])
  })

  it('sends on a change of the default save path, written anew', async () => {
    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: qbt.base, credentials: () => ({ username: 'admin', password: 'pass word' }) })

    const response = await call(`${base}/qbt/api/v2/app/setPreferences`, {
      method: 'POST',
      // A form's type with spaces and a charset, as HTTP allows.
      headers: { 'Content-Type': 'Application/X-WWW-Form-Urlencoded ; charset=UTF-8' },
      body: 'json=%7B%20%22save_path%22%20%3A%20%22%2Fdownloads%2Fnew%20folder%22%20%7D',
    })
    expect(response.status).toBe(200)
    expect(qbt.seen).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: '/api/v2/app/setPreferences',
        contentType: 'application/x-www-form-urlencoded',
        body: new URLSearchParams({ json: '{"save_path":"/downloads/new folder"}' }).toString(),
      }),
    ])
    expect(qbt.savePath()).toBe('/downloads/new folder')
  })

  it.each([
    ['automatic management', { auto_tmm_enabled: true }],
    ['automatic management off', { auto_tmm_enabled: false }],
    ['the save path and automatic management together', { save_path: '/a', auto_tmm_enabled: true }],
    ['incomplete torrents apart', { temp_path_enabled: true }],
    ['incomplete torrents not apart', { temp_path_enabled: false }],
    ['the folder for incomplete torrents', { temp_path: '/downloads/temp' }],
    ['the speed limits', { dl_limit: 2_000_000, up_limit: 0, alt_dl_limit: 10_240, alt_up_limit: 2_147_483_647 }],
    ['the queue', { queueing_enabled: true, max_active_downloads: 3, max_active_uploads: -1, max_active_torrents: 2_147_483_647 }],
    ['the seeding limits', { max_ratio_enabled: true, max_ratio: 9998, max_seeding_time_enabled: true, max_seeding_time: 525_600 }],
    ['the seeding limits off', { max_ratio_enabled: false, max_ratio: -1, max_seeding_time_enabled: false, max_seeding_time: -1 }],
    ['the smallest ratio and time, and no torrents active', { max_ratio: 0.01, max_seeding_time: 1, max_active_downloads: 0 }],
  ])('sends on a change of %s, written anew', async (_, preferences) => {
    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: qbt.base, credentials: () => ({ username: 'admin', password: 'pass word' }) })

    const response = await call(`${base}/qbt/api/v2/app/setPreferences`, {
      method: 'POST',
      body: new URLSearchParams({ json: JSON.stringify(preferences, null, 1) }),
    })
    expect(response.status).toBe(200)
    expect(qbt.seen).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: '/api/v2/app/setPreferences',
        body: new URLSearchParams({ json: JSON.stringify(preferences) }).toString(),
      }),
    ])
  })

  // qBittorrent's preferences hold its own login and web UI's settings: the bridge sends on only the
  // preferences src/api/qbittorrent/client.ts changes, each with a value of its kind.
  it.each<[string, RequestInit['body'], string?]>([
    ['another preference', new URLSearchParams({ json: '{"web_ui_password":"x"}' })],
    ['another preference beside the save path', new URLSearchParams({ json: '{"save_path":"/a","web_ui_username":"x"}' })],
    ['a second json', 'json=%7B%22save_path%22%3A%22%2Fa%22%7D&json=%7B%22web_ui_password%22%3A%22x%22%7D'],
    ['another field beside json', new URLSearchParams({ json: '{"save_path":"/a"}', web_ui_password: 'x' })],
    ['the save path in a field of another name', new URLSearchParams({ preferences: '{"save_path":"/a"}' })],
    ['a save path that isn’t a string', new URLSearchParams({ json: '{"save_path":["/a"]}' })],
    ['automatic management that isn’t a boolean', new URLSearchParams({ json: '{"auto_tmm_enabled":"true"}' })],
    ['automatic management beside another preference', new URLSearchParams({ json: '{"auto_tmm_enabled":true,"autorun_enabled":true}' })],
    ['incomplete torrents apart that isn’t a boolean', new URLSearchParams({ json: '{"temp_path_enabled":1}' })],
    ['a folder for incomplete torrents that isn’t a string', new URLSearchParams({ json: '{"temp_path":true}' })],
    ['the queue switched by a string', new URLSearchParams({ json: '{"queueing_enabled":"true"}' })],
    ['a count under -1', new URLSearchParams({ json: '{"max_active_downloads":-2}' })],
    ['a count that isn’t whole', new URLSearchParams({ json: '{"max_active_torrents":2.5}' })],
    ['a count past qBittorrent’s int', new URLSearchParams({ json: '{"max_active_uploads":2147483648}' })],
    // 5.3 takes a string as a ratio of 0, which stops every finished torrent at once.
    ['a ratio that isn’t a number', new URLSearchParams({ json: '{"max_ratio":"2"}' })],
    ['a ratio past qBittorrent’s bound', new URLSearchParams({ json: '{"max_ratio":9999}' })],
    // 0 stops every finished torrent at once on 5.3: no limit Kinopeer sets.
    ['a ratio of 0', new URLSearchParams({ json: '{"max_ratio":0}' })],
    ['a seeding time of 0', new URLSearchParams({ json: '{"max_seeding_time":0}' })],
    ['a ratio under 0 but -1', new URLSearchParams({ json: '{"max_ratio":-0.5}' })],
    ['a ratio limit switched by a number', new URLSearchParams({ json: '{"max_ratio_enabled":1}' })],
    ['a seeding time past a year', new URLSearchParams({ json: '{"max_seeding_time":525601}' })],
    ['a seeding time that isn’t whole', new URLSearchParams({ json: '{"max_seeding_time":1.5}' })],
    ['a seeding time under 0 but -1', new URLSearchParams({ json: '{"max_seeding_time":-2}' })],
    ['a seeding time switched by a string', new URLSearchParams({ json: '{"max_seeding_time_enabled":"false"}' })],
    // Kinopeer never sets what happens at the limit: it can remove torrents and their files.
    ['the action at a seeding limit', new URLSearchParams({ json: '{"max_ratio_act":0}' })],
    ['a speed limit that isn’t a number', new URLSearchParams({ json: '{"dl_limit":"1000"}' })],
    ['a speed limit below 0', new URLSearchParams({ json: '{"up_limit":-1}' })],
    ['a speed limit that isn’t whole', new URLSearchParams({ json: '{"alt_dl_limit":1000.5}' })],
    ['a speed limit past qBittorrent’s int', new URLSearchParams({ json: '{"alt_up_limit":2147483648}' })],
    ['a speed limit beside another preference', new URLSearchParams({ json: '{"dl_limit":1000,"web_ui_password":"x"}' })],
    ['no preference at all', new URLSearchParams({ json: '{}' })],
    ['a key of the object’s prototype', new URLSearchParams({ json: '{"__proto__":{"save_path":"/a"}}' })],
    ['a key no preference has', new URLSearchParams({ json: '{"constructor":"/a"}' })],
    ['an array', new URLSearchParams({ json: '[{"save_path":"/a"}]' })],
    ['null', new URLSearchParams({ json: 'null' })],
    ['a string', new URLSearchParams({ json: '"/a"' })],
    ['a number', new URLSearchParams({ json: '5' })],
    ['something that isn’t JSON', new URLSearchParams({ json: '{save_path:/a}' })],
    ['an oversize body', new URLSearchParams({ json: JSON.stringify({ save_path: `/${'a'.repeat(20_000)}` }) })],
    ['a body of another type', 'json={"save_path":"/a"}', 'text/plain'],
    ['a multipart form', (() => {
      const form = new FormData()
      form.set('json', '{"save_path":"/a"}')
      return form
    })()],
  ])('refuses %s as a change of preferences, and sends nothing to qBittorrent', async (_, body, contentType) => {
    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: qbt.base, credentials: () => ({ username: 'admin', password: 'pass word' }) })

    const response = await call(`${base}/qbt/api/v2/app/setPreferences`, {
      method: 'POST',
      body,
      ...(contentType && { headers: { 'Content-Type': contentType } }),
    })
    expect(response.status).toBe(400)
    expect(qbt.seen).toEqual([])
    expect(qbt.logins()).toBe(0)
  })

  it('refuses a change of preferences with a query, and sends nothing to qBittorrent', async () => {
    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: qbt.base, credentials: () => ({ username: 'admin', password: 'pass word' }) })

    const response = await call(`${base}/qbt/api/v2/app/setPreferences?json=${encodeURIComponent('{"web_ui_username":"x"}')}`, {
      method: 'POST',
      body: new URLSearchParams({ json: '{"save_path":"/a"}' }),
    })
    expect(response.status).toBe(400)
    expect(qbt.seen).toEqual([])
    expect(qbt.logins()).toBe(0)
  })

  it.each([
    '/qbt/api/x/../v2/auth/login',
    '/qbt/api/v2/%2e%2e/v2/auth/login',
    '/qbt/api/v2/%2E%2E/v2/auth/logout',
    '/qbt/api/v2\\auth/login',
    // Even where it would lead to a call the client makes.
    '/qbt/api/v2/auth/../torrents/delete',
  ])(
    'refuses %s, a path fetch would resolve to another, before it reaches qBittorrent',
    async (path) => {
      const qbt = await fakeQbittorrent()
      const base = await kinopeer({ url: qbt.base })
      expect(await sendRaw(base, path)).toBe(404)
      expect(qbt.logins()).toBe(0)
      expect(qbt.seen).toEqual([])
    },
  )

  // Its answers are the torrents and qBittorrent's settings: no cache on the way keeps them.
  it('answers with no-store, whatever qBittorrent says about caching', async () => {
    const qbittorrent = await listen((_request, response) => {
      response.setHeader('Cache-Control', 'public, max-age=600')
      response.end('v5.1.0')
    })
    const app = await kinopeer({ url: qbittorrent })

    const answer = await call(`${app}/qbt/api/v2/app/version`)
    expect(await answer.text()).toBe('v5.1.0')
    expect(answer.headers.get('cache-control')).toBe('no-store')
    // The bridge's own refusals too.
    expect((await call(`${app}/qbt/api/v2/auth/login`)).headers.get('cache-control')).toBe('no-store')
  })

  it('reports an unreachable qBittorrent and only proxies the API', async () => {
    const down = await kinopeer({ url: 'http://127.0.0.1:9', credentials: () => ({ username: 'admin', password: 'x' }) })
    const blocked = await call(`${down}/qbt/api/v2/app/version`)
    expect(blocked.status).toBe(502)
    // Port 9 is one fetch won't connect to ("bad port"): no cause to name.
    expect(blocked.headers.get('x-kinopeer-failure')).toBeNull()
    // Nothing listens: the bridge says why beside the 502 (#508).
    const refused = await call(`${await kinopeer({ url: CLOSED_ADDRESS })}/qbt/api/v2/app/version`)
    expect([refused.status, refused.headers.get('x-kinopeer-failure')]).toEqual([502, 'refused'])

    const qbt = await fakeQbittorrent()
    const base = await kinopeer({ url: qbt.base })
    expect((await call(`${base}/qbt/index.html`)).status).toBe(404)
    expect(qbt.seen).toEqual([])
  })
})

describe('qbittorrentBridge.get', () => {
  it('asks qBittorrent with the server’s session, logging in when needed', async () => {
    const qbt = await fakeQbittorrent()
    const bridge = qbittorrentBridge({ url: () => qbt.base, credentials: () => ({ username: 'admin', password: 'pass word' }) })
    const response = await bridge.get('/api/v2/app/version')
    expect(await response.text()).toBe('v5.2.4')
    expect(qbt.logins()).toBe(1)
    expect(qbt.seen.at(-1)).toMatchObject({ method: 'GET', url: '/api/v2/app/version', cookie: 'SID=sid1' })
  })

  it('fails without an address', async () => {
    await expect(qbittorrentBridge({ url: () => undefined }).get('/api/v2/app/version')).rejects.toThrow('qBittorrent has no address')
  })

  it('gives its request up when the signal it is given aborts (#757)', async () => {
    const qbittorrent = await silentService()
    const bridge = qbittorrentBridge({ url: () => qbittorrent.base })
    const controller = new AbortController()
    const asked = bridge.get('/api/v2/app/version', controller.signal).catch((error: unknown) => error)
    await qbittorrent.received
    controller.abort()
    expect(await asked).toMatchObject({ name: 'AbortError' })
    expect(await settlesWithin(qbittorrent.closed, 1000)).toBe(true)
  })
})

describe('qbittorrentBridge.post', () => {
  it('sends a form with the server’s session, logging in when needed', async () => {
    const qbt = await fakeQbittorrent()
    const bridge = qbittorrentBridge({ url: () => qbt.base, credentials: () => ({ username: 'admin', password: 'pass word' }) })
    const response = await bridge.post('/api/v2/torrents/removeTags', new URLSearchParams({ hashes: 'a|b', tags: 'kinopeer:notify' }))
    expect(response.ok).toBe(true)
    expect(qbt.logins()).toBe(1)
    expect(qbt.seen.at(-1)).toMatchObject({
      method: 'POST',
      url: '/api/v2/torrents/removeTags',
      cookie: 'SID=sid1',
      contentType: 'application/x-www-form-urlencoded',
      body: 'hashes=a%7Cb&tags=kinopeer%3Anotify',
    })
  })

  it('fails without an address', async () => {
    await expect(qbittorrentBridge({ url: () => undefined }).post('/api/v2/torrents/removeTags', new URLSearchParams())).rejects.toThrow(
      'qBittorrent has no address',
    )
  })
})

describe('checkQbittorrent', () => {
  /** Something at the address that answers every path with `body`, as qBittorrent's auth bypass lets the version through. */
  const answering = (body: string) =>
    serve((_request, response) => {
      response.end(body)
    })

  // At least a major and a minor at the start: stricter than the client's parser (`numbers` in
  // src/torrents/qbittorrentVersion.ts), which also takes a bare `v5`.
  it.each(['v5.2.4', 'v4.6.7.10', '5.1.0', 'v10.0.1', 'v5.1.0beta1'])('takes %s as qBittorrent’s version', async (version) => {
    expect(await checkQbittorrent(await answering(version), undefined)).toBe('ok')
  })

  it.each(['<!doctype html><title>Sign in</title> v5.0', 'Version 5.0', 'v5', 'version: v5.2.4', ''])(
    'says %j isn’t qBittorrent’s version',
    async (body) => {
      expect(await checkQbittorrent(await answering(body), undefined)).toBe('not-qbittorrent')
    },
  )

  // A proxy's basic auth, an *arr app's API, or a page that copies qBittorrent's text or its header
  // but not both, or not its status. With a login, a 401 is a wrong one, and a 200 lets the version through.
  it.each<[string, number, Record<string, string>, string, string]>([
    ['basic auth', 401, { 'WWW-Authenticate': 'Basic realm="x"', 'X-XSS-Protection': '1; mode=block' }, 'Unauthorized', 'invalid'],
    ['an API', 401, {}, '', 'invalid'],
    ['the text alone', 401, {}, 'Unauthorized', 'invalid'],
    ['the header alone', 401, { 'X-XSS-Protection': '1; mode=block' }, '', 'invalid'],
    ['the header with another value', 401, { 'X-XSS-Protection': '0' }, 'Unauthorized', 'invalid'],
    ['a 200 that reads the same', 200, { 'X-XSS-Protection': '1; mode=block' }, 'Unauthorized', 'not-qbittorrent'],
  ])('doesn’t take a page that answers every path alike for qBittorrent refusing its port (%s)', async (_, status, headers, body, withLogin) => {
    const base = await serve((_request, response) => {
      response.writeHead(status, headers).end(body)
    })
    expect(await checkQbittorrent(base, undefined)).toBe('not-qbittorrent')
    expect(await checkQbittorrent(base, { username: 'admin', password: 'pass word' })).toBe(withLogin)
  })

  it('takes qBittorrent’s refusal with its header added again by a proxy in front', async () => {
    const base = await serve((_request, response) => {
      response.writeHead(401, { 'X-XSS-Protection': ['0', '1; mode=block'] }).end('Unauthorized')
    })
    expect(await checkQbittorrent(base, undefined)).toBe('host-refused')
    expect(await checkQbittorrent(base, { username: 'admin', password: 'pass word' })).toBe('host-refused')
  })

  it('doesn’t wait for the body of another 401 after a wrong login', async () => {
    const base = await serve((request, response) => {
      if (request.url === '/api/v2/auth/login') return response.writeHead(401).end()
      // An answer whose body never ends.
      response.writeHead(401).write('x')
    })
    expect(await settlesWithin(checkQbittorrent(base, { username: 'admin', password: 'nope' }), 1000)).toBe(true)
  })

  it('tells qBittorrent refusing the address’s port from a wrong login, which 5.3 also answers 401', async () => {
    // Its Web UI on 8080, published on the fake's own port: every request is refused before any login.
    const published = await fakeQbittorrent({ webUiPort: 8080 })
    expect(await checkQbittorrent(published.base, { username: 'admin', password: 'pass word' })).toBe('host-refused')
    expect(await checkQbittorrent(published.base, undefined)).toBe('host-refused')

    const own = await fakeQbittorrent()
    expect(await checkQbittorrent(own.base, { username: 'admin', password: 'nope' })).toBe('invalid')
    expect(await checkQbittorrent(own.base, undefined)).toBe('invalid')
  })
})
