import { afterEach, describe, expect, it } from 'vitest'
import {
  REFUSED_KEEP_MS,
  RefusedHosts,
  allowedHosts,
  allowedHostsWarning,
  hostCheck,
  hostEntry,
  hostName,
  isAllowedHost,
  isPrivateHost,
  mergeAllowed,
  refusal,
  refusalLanguage,
  refusedHost,
  savedAllowed,
  savedHosts,
} from './hostCheck.ts'
import { closeServers, getWithHost, serve } from './test/fakes.ts'

afterEach(closeServers)

/** Only the defaults: nothing in KINOPEER_ALLOWED_HOSTS. */
const DEFAULTS = allowedHosts(undefined).allowed

describe('hostName', () => {
  it('reads a Host header as browsers name the host, without its port or trailing dot', () => {
    expect(hostName('Umbrel.Local:8797')).toBe('umbrel.local')
    expect(hostName('umbrel.local.')).toBe('umbrel.local')
    expect(hostName('[::1]:8080')).toBe('[::1]')
    expect(hostName('кино.example.com')).toBe('xn--h1adke.example.com')
    expect(hostName('0x7f.1')).toBe('127.0.0.1')
  })

  it('reads nothing from what isn’t a host alone', () => {
    for (const value of ['', 'a b', 'evil.example/x', 'user@nas', 'nas?x', 'nas#x', 'https://kinopeer.example.com', 'nas:port'])
      expect(hostName(value), value).toBeUndefined()
  })
})

describe('isPrivateHost', () => {
  it('takes addresses and the names public DNS doesn’t answer for', () => {
    for (const name of [
      '192.168.1.10',
      '10.0.10.200',
      '127.0.0.1',
      '[::1]',
      '[fd00::1]',
      'localhost',
      'kinopeer.localhost',
      'umbrel.local',
      'abcdefghijklmnop.onion',
      'nas.home.arpa',
      'kinopeer.internal',
      // One label: a LAN name, a Docker service or container.
      'nas',
      'homelab-kinopeer_web_1',
    ])
      expect(isPrivateHost(name), name).toBe(true)
  })

  it('refuses a name anyone can register, a private suffix’s look-alikes included', () => {
    for (const name of ['evil.example', 'local.evil.example', 'fritz.box', 'nas.lan', 'evil.onion.example', 'notlocalhost.example'])
      expect(isPrivateHost(name), name).toBe(false)
    // An address's look-alike is a name like any other.
    expect(isPrivateHost('192.168.1.10.rebound.example')).toBe(false)
    // A suffix counts only as a whole label.
    expect(isPrivateHost('evil.notlocal')).toBe(false)
    expect(isPrivateHost('xonion.example')).toBe(false)
  })
})

describe('allowedHosts', () => {
  it('reads names and domains separated by commas or spaces', () => {
    expect(allowedHosts(' kinopeer.example.com, .home.example.org  *.vpn.example.net\nKINO.example.com:443 ')).toEqual({
      allowed: {
        any: false,
        names: ['kinopeer.example.com', 'kino.example.com'],
        domains: ['.home.example.org', '.vpn.example.net'],
      },
      invalid: [],
      tooBroad: [],
    })
  })

  it('takes * as any host', () => {
    expect(allowedHosts('*').allowed.any).toBe(true)
    expect(allowedHosts('kinopeer.example.com,*').allowed.any).toBe(true)
    expect(allowedHosts('').allowed.any).toBe(false)
  })

  it('sets aside what isn’t a host name, and a domain of one label, to warn about', () => {
    expect(allowedHosts('https://kinopeer.example.com, kinopeer.example.com/x, *kino.example.com, *., ..example.com, .lan, *.com, ok.example.com')).toEqual({
      allowed: { any: false, names: ['ok.example.com'], domains: [] },
      invalid: ['https://kinopeer.example.com', 'kinopeer.example.com/x', '*kino.example.com', '*.', '..example.com'],
      tooBroad: ['.lan', '.com'],
    })
  })
})

describe('allowedHostsWarning', () => {
  it('names the entries ignored and why, and says nothing without any', () => {
    expect(allowedHostsWarning('https://kinopeer.example.com, ok.example.com, kino.example.com/x')).toBe(
      'KINOPEER_ALLOWED_HOSTS: not host names, ignored: https://kinopeer.example.com, kino.example.com/x',
    )
    expect(allowedHostsWarning('.lan, ok.example.com')).toBe(
      'KINOPEER_ALLOWED_HOSTS: domains of one label are too broad, ignored: .lan (list its names instead, such as kinopeer.lan)',
    )
    // The hint is built from the domain as read, without a trailing dot, a port or capitals.
    expect(allowedHostsWarning('.lan:8080, .LOCAL:80, .local.')).toBe(
      'KINOPEER_ALLOWED_HOSTS: domains of one label are too broad, ignored: .lan (list its names instead, such as kinopeer.lan), .local (its names are allowed already), .local (its names are allowed already)',
    )
    // A private suffix's names need no listing.
    expect(allowedHostsWarning('.local, *.Internal')).toBe(
      'KINOPEER_ALLOWED_HOSTS: domains of one label are too broad, ignored: .local (its names are allowed already), .internal (its names are allowed already)',
    )
    expect(allowedHostsWarning('https://kinopeer.example.com, *.com')).toBe(
      'KINOPEER_ALLOWED_HOSTS: not host names, ignored: https://kinopeer.example.com; domains of one label are too broad, ignored: .com (list its names instead, such as kinopeer.com)',
    )
    expect(allowedHostsWarning('ok.example.com')).toBeUndefined()
    expect(allowedHostsWarning(undefined)).toBeUndefined()
  })
})

describe('isAllowedHost', () => {
  it('answers at a private name by default, and at no other', () => {
    expect(isAllowedHost('192.168.1.10:8797', DEFAULTS)).toBe(true)
    expect(isAllowedHost('umbrel.local:8797', DEFAULTS)).toBe(true)
    expect(isAllowedHost('rebound.example:8797', DEFAULTS)).toBe(false)
  })

  it('answers at nothing without a host or with one it can’t read', () => {
    expect(isAllowedHost(undefined, DEFAULTS)).toBe(false)
    expect(isAllowedHost('', DEFAULTS)).toBe(false)
    expect(isAllowedHost('nas/x', DEFAULTS)).toBe(false)
  })

  it('adds the names and domains KINOPEER_ALLOWED_HOSTS gives', () => {
    const { allowed } = allowedHosts('kinopeer.example.com .home.example.org')

    expect(isAllowedHost('Kinopeer.Example.com:443', allowed)).toBe(true)
    expect(isAllowedHost('home.example.org', allowed)).toBe(true)
    expect(isAllowedHost('nas.home.example.org', allowed)).toBe(true)
    // Still the defaults.
    expect(isAllowedHost('umbrel.local', allowed)).toBe(true)
    // A name is the name alone, and a domain's look-alike isn't under it.
    expect(isAllowedHost('sub.kinopeer.example.com', allowed)).toBe(false)
    expect(isAllowedHost('evilhome.example.org', allowed)).toBe(false)
  })

  it('answers at any host with *, even without one', () => {
    const { allowed } = allowedHosts('*')

    expect(isAllowedHost('rebound.example', allowed)).toBe(true)
    expect(isAllowedHost(undefined, allowed)).toBe(true)
  })
})

describe('refusedHost', () => {
  it('names nothing when Host and every forwarded host are allowed', () => {
    expect(refusedHost({ host: 'umbrel.local' }, DEFAULTS)).toBeUndefined()
    expect(refusedHost({ host: 'kinopeer:8080', 'x-forwarded-host': 'umbrel.local, 192.168.1.10' }, DEFAULTS)).toBeUndefined()
  })

  it('names a Host not allowed, or an empty one for none', () => {
    expect(refusedHost({ host: 'rebound.example' }, DEFAULTS)).toBe('rebound.example')
    expect(refusedHost({}, DEFAULTS)).toBe('')
  })

  it('names a forwarded host not allowed behind a proxy that sends its own Host', () => {
    // nginx sends its upstream's address as Host unless told otherwise.
    expect(refusedHost({ host: 'kinopeer:8080', 'x-forwarded-host': 'rebound.example' }, DEFAULTS)).toBe('rebound.example')
    expect(refusedHost({ host: 'kinopeer:8080', 'x-forwarded-host': 'umbrel.local, rebound.example' }, DEFAULTS)).toBe('rebound.example')
  })

  it('takes an empty forwarded host for none', () => {
    expect(refusedHost({ host: 'umbrel.local', 'x-forwarded-host': '' }, DEFAULTS)).toBeUndefined()
  })

  it('lets no forwarded host through a Host not allowed', () => {
    expect(refusedHost({ host: 'rebound.example', 'x-forwarded-host': 'localhost' }, DEFAULTS)).toBe('rebound.example')
  })
})

describe('hostCheck', () => {
  it('hands an allowed request on', async () => {
    const app = await serve(hostCheck(DEFAULTS))

    const response = await getWithHost(app, '/anything', { host: 'umbrel.local:8797' })

    // The route after it answered.
    expect(response.body).toBe('fallback')
  })

  it('refuses another host with a text that says what to set', async () => {
    const app = await serve(hostCheck(DEFAULTS))

    const response = await getWithHost(app, '/qbt/api/v2/app/version', { host: 'Kinopeer.Example.com:8443' })

    expect(response.status).toBe(403)
    expect(response.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body).toBe(refusal('kinopeer.example.com'))
    expect(response.body).toContain("Kinopeer doesn't open at kinopeer.example.com.")
    expect(response.body).toContain('Settings → Allowed addresses and allow kinopeer.example.com')
    expect(response.body).toContain('KINOPEER_ALLOWED_HOSTS=kinopeer.example.com')
  })

  it('says it in the language the browser asks for, and says it varies by it', async () => {
    const app = await serve(hostCheck(DEFAULTS))

    const response = await getWithHost(app, '/', { host: 'kinopeer.example.com', 'accept-language': 'ru-RU,ru;q=0.9,en;q=0.8' })

    expect(response.status).toBe(403)
    expect(response.headers.vary).toBe('Accept-Language')
    expect(response.body).toBe(refusal('kinopeer.example.com', 'ru'))
    expect(response.body).toContain('Kinopeer не открывается по адресу kinopeer.example.com.')
    expect(response.body).toContain('Настройки → Разрешённые адреса')
  })

  it('reads the allowed hosts on every request, so one saved meanwhile answers at once', async () => {
    let allowed = DEFAULTS
    const app = await serve(hostCheck(() => allowed))

    expect((await getWithHost(app, '/', { host: 'machine.tail1234.ts.net' })).status).toBe(403)
    allowed = allowedHosts('.tail1234.ts.net').allowed
    expect((await getWithHost(app, '/', { host: 'machine.tail1234.ts.net' })).body).toBe('fallback')
  })

  it('remembers the names it refused, newest first, and not the ones it let through', async () => {
    const refused = new RefusedHosts(() => 1000)
    const app = await serve(hostCheck(DEFAULTS, refused))

    await getWithHost(app, '/', { host: 'machine.tail1234.ts.net:8797', ...OPENED })
    await getWithHost(app, '/', { host: 'umbrel.local', ...OPENED })
    await getWithHost(app, '/', { host: 'umbrel.local', 'x-forwarded-host': 'Kino.Example.com', ...OPENED })

    expect(refused.list()).toEqual([
      { name: 'kino.example.com', at: 1000 },
      { name: 'machine.tail1234.ts.net', at: 1000 },
    ])
  })

  // A rebound page's own requests (fetch, an image, a frame) would put the attacker's name at the top
  // of Settings' list, one tap from being allowed; the browser sets these headers, not the page.
  it.each([
    ['a request a page sent', { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }],
    ['a frame', { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' }],
    ['an image', { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' }],
    ['a request that doesn’t say what it is', {}],
  ])('remembers only a name opened as a page, not %s', async (_case, headers) => {
    const refused = new RefusedHosts(() => 1000)
    const app = await serve(hostCheck(DEFAULTS, refused))

    const response = await getWithHost(app, '/', { host: 'rebound.example', ...headers })

    expect(response.status).toBe(403)
    expect(refused.list()).toEqual([])
  })
})

describe('hostCheck, a host it can’t read', () => {
  it('says what to set rather than echo a value the variable can’t take', async () => {
    const app = await serve(hostCheck(DEFAULTS))

    const response = await getWithHost(app, '/', { host: 'umbrel.local', 'x-forwarded-host': 'kino.example.com/x' })

    expect(response.status).toBe(403)
    expect(response.body).toBe(refusal(''))
  })
})

describe('refusal', () => {
  it('says what to set for a request without a host name it can read', () => {
    // For a host hostName can't read, and an HTTP/1.0 request without Host (Node's server refuses
    // an HTTP/1.1 one before any route).
    const text = refusal('')

    expect(text).toContain("Kinopeer doesn't answer a request without a host name it can read.")
    expect(text).toContain('Add the name you opened Kinopeer at to the KINOPEER_ALLOWED_HOSTS environment variable (KINOPEER_ALLOWED_HOSTS=kinopeer.example.com)')
    // Settings can't allow a name it can't read, so the variable isn't offered as another way.
    expect(text).not.toContain('Settings')
    expect(text).not.toContain('Or add it')
  })

  it('names a host with $ in it as it is, which a replacement pattern would mangle', () => {
    const text = refusal("a$&b$'c.example.com")
    expect(text).toContain("Kinopeer doesn't open at a$&b$'c.example.com.")
    expect(text).toContain("KINOPEER_ALLOWED_HOSTS=a$&b$'c.example.com")
  })
})

/** What a browser sends with a page opened in its address bar, or by a link. */
const OPENED = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }

describe('refusalLanguage', () => {
  it.each([
    [undefined, 'en'],
    ['', 'en'],
    ['ru', 'ru'],
    ['ru-RU,ru;q=0.9,en-US;q=0.8', 'ru'],
    ['en-US,ru;q=0.9', 'en'],
    // The first of the server's languages asked for, past one it has no texts in.
    ['de-DE, ru;q=0.5', 'ru'],
    // By the weights, not the order.
    ['en;q=0.5, ru;q=0.8', 'ru'],
    // Of the same weight, the first in the header.
    ['ru;q=0.5, en;q=0.5', 'ru'],
    ['en, ru', 'en'],
    // A weight with spaces around it, before or after another parameter.
    ['ru; q=0.1, en;q=0.5', 'en'],
    ['ru;q=0.1 ;x=1, en;q=0.5', 'en'],
    // A parameter that isn't the weight, or one that doesn't read as a number, leaves it at 1.
    ['ru;aq=0.1, en;q=0.5', 'ru'],
    ['ru;q=0.1x, en;q=0.5', 'ru'],
    // A language with q=0 isn't asked for.
    ['ru;q=0, de', 'en'],
    ['*', 'en'],
  ])('reads %j as %s', (header, language) => {
    expect(refusalLanguage(header)).toBe(language)
  })
})

describe('hostEntry', () => {
  it('reads a name as the check does: lowercase, ASCII, without its port or trailing dot', () => {
    expect(hostEntry('Kinopeer.Example.com:8443')).toEqual({ entry: 'kinopeer.example.com' })
    expect(hostEntry('  machine.tail1234.ts.net.  ')).toEqual({ entry: 'machine.tail1234.ts.net' })
    expect(hostEntry('кинопир.example')).toEqual({ entry: 'xn--h1aaenfgi.example' })
  })

  it('reads a domain with its leading dot, written either way', () => {
    expect(hostEntry('.tail1234.ts.net')).toEqual({ entry: '.tail1234.ts.net' })
    expect(hostEntry('*.Tail1234.ts.net')).toEqual({ entry: '.tail1234.ts.net' })
  })

  it.each(['', '   ', '*', 'a.example b.example', 'a.example,b.example', 'http://kino.example/x', 'user@kino.example', '*kino.example', 42, null, undefined, ['kino.example']])(
    'refuses %j, which isn’t one host name or domain',
    (value) => {
      expect(hostEntry(value)).toEqual({ refusal: 'invalid-host' })
    },
  )

  it.each(['.lan', '*.com', '.duckdns.org', '.ts.net', '.github.io', '.co.uk', '.example.com'])(
    'refuses %s, a domain of fewer than three labels, under which anyone may get a name',
    (value) => {
      expect(hostEntry(value)).toEqual({ refusal: 'too-broad' })
    },
  )

  it.each(['192.168.1.5', '[::1]', 'nas', 'localhost', 'umbrel.local', '.local', '.home.arpa', '.lan.home.arpa', 'kinopeer.internal'])('says %s is allowed already', (value) => {
    expect(hostEntry(value)).toEqual({ refusal: 'always-allowed' })
  })
})

describe('savedHosts', () => {
  it('reads each entry again, leaving out what Settings wouldn’t take, every host above all, and repeats', () => {
    expect(savedHosts(['kino.example.com', '*', '.lan', 'nas', 'Kino.Example.com', 42, '.tail1234.ts.net'])).toEqual(['kino.example.com', '.tail1234.ts.net'])
  })

  it('reads nothing from what isn’t a list', () => {
    expect(savedHosts(undefined)).toEqual([])
    expect(savedHosts('*')).toEqual([])
    expect(savedHosts({ 0: 'kino.example.com' })).toEqual([])
  })
})

describe('savedAllowed and mergeAllowed', () => {
  it('lets in the saved names and domains beside the environment’s, and any host when the environment says so', () => {
    const allowed = mergeAllowed(allowedHosts('kino.example.com').allowed, savedAllowed(['.tail1234.ts.net', '*']))

    expect(allowed).toEqual({ any: false, names: ['kino.example.com'], domains: ['.tail1234.ts.net'] })
    expect(isAllowedHost('machine.tail1234.ts.net', allowed)).toBe(true)
    expect(isAllowedHost('other.example.com', allowed)).toBe(false)
    expect(mergeAllowed(allowedHosts('*').allowed, DEFAULTS).any).toBe(true)
    expect(mergeAllowed(DEFAULTS, allowedHosts('*').allowed).any).toBe(true)
  })
})

describe('RefusedHosts', () => {
  it('keeps each name once, newest first, the last five at most', () => {
    let now = 0
    const refused = new RefusedHosts(() => now)
    for (const name of ['a.example', 'b.example', 'c.example', 'd.example', 'e.example', 'f.example', 'b.example']) {
      now += 1
      refused.record(name)
    }

    expect(refused.list().map(({ name }) => name)).toEqual(['b.example', 'f.example', 'e.example', 'd.example', 'c.example'])
    expect(refused.list()[0]).toEqual({ name: 'b.example', at: 7 })
  })

  it('moves a name refused again to the top, listing it once', () => {
    const refused = new RefusedHosts(() => 0)
    for (const name of ['a.example', 'b.example', 'a.example']) refused.record(name)
    expect(refused.list().map(({ name }) => name)).toEqual(['a.example', 'b.example'])
  })

  it('forgets a name a day after it was refused', () => {
    expect(REFUSED_KEEP_MS).toBe(86_400_000)
    let now = 0
    const refused = new RefusedHosts(() => now)
    refused.record('kino.example.com')

    now = REFUSED_KEEP_MS
    expect(refused.list()).toEqual([{ name: 'kino.example.com', at: 0 }])
    now = REFUSED_KEEP_MS + 1
    expect(refused.list()).toEqual([])
  })

  it('keeps only names Settings could allow', () => {
    const refused = new RefusedHosts(() => 0)
    for (const name of ['', '.lan', 'nas', 'kino.example.com']) refused.record(name)

    expect(refused.list()).toEqual([{ name: 'kino.example.com', at: 0 }])
  })
})
