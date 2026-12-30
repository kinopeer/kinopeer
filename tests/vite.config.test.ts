import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer as createNetServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { build, createServer, loadEnv, preview, resolveConfig, type Plugin } from 'vite'
import { refusal } from '../server/hostCheck.ts'
import { tmdbProxy } from '../server/main.ts'
import { isOfficialBuild } from '../server/officialBuild.ts'
import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS, WEBUI_CONTENT_SECURITY_POLICY } from '../server/securityHeaders.ts'
import { getWithHost } from '../server/test/fakes.ts'
import { BaseSequencer, type TestSequencerConstructor, type TestSpecification, type Vitest } from 'vitest/node'
import { KINOPEER_PAGE_MARK } from '../src/pwa/swWebui.ts'
import { chunkFileName, inlineTouchIconPlugin, officialBuildPlugin, sentryPlugins, serverRoutesPlugin, webuiPolicyPlugin } from '../vite.config.ts'

/**
 * `npm run dev` and `npm run preview` from this config. loadEnv lets process.env win over
 * .env.local, so stubbing the variables keeps a clone's real services and data out of the test.
 */
let dir: string
const closers: (() => Promise<void>)[] = []

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kinopeer-vite-'))
  for (const name of ['QBITTORRENT_URL', 'QBITTORRENT_USERNAME', 'QBITTORRENT_PASSWORD', 'PROWLARR_URL', 'PROWLARR_API_KEY', 'TMDB_API_KEY', 'KINOPEER_PASSWORD', 'KINOPEER_ALLOWED_HOSTS'])
    vi.stubEnv(name, '')
  // The login on, as by default, whatever a clone's .env.local says: it answers first.
  vi.stubEnv('KINOPEER_AUTH', 'on')
  vi.stubEnv('KINOPEER_DATA_DIR', join(dir, 'data'))
})

afterEach(async () => {
  for (const close of closers.splice(0)) await close()
  await rm(dir, { recursive: true, force: true })
})

const options = { configFile: 'vite.config.ts', logLevel: 'silent' } as const
/**
 * Where a server listens: from a random port below the default ephemeral ranges (Linux's starts at 32768,
 * macOS's at 49152), so a socket another test file's worker opens on port 0 is rarely handed it, and with
 * `strictPort` off, so a port taken between Vite's check and its bind moves it to the next one rather than
 * failing the start. Not port 0: there Vite takes an ephemeral port by opening and closing a socket of its
 * own, then listens on it, and throws when another socket got that port in between (#516, seen on CI's Linux).
 * On Windows a port Hyper-V or WinNAT reserves throws EACCES, which Vite doesn't move past; no CI runs there.
 */
const listening = () => ({ port: 20_000 + Math.floor(Math.random() * 10_000), host: '127.0.0.1', strictPort: false })

/**
 * `npm run dev` from this config; resolves to its port. `allowedHosts: true` turns Vite's own host check off,
 * and `port` is where it starts looking for a free one.
 */
async function startDev({ base, allowedHosts, port }: { base?: string; allowedHosts?: true; port?: number } = {}): Promise<number> {
  const server = await createServer({ ...options, base, server: { ...listening(), ...(port === undefined ? {} : { port }), watch: null, allowedHosts }, optimizeDeps: { noDiscovery: true } })
  closers.push(() => server.close())
  await server.listen()
  return (server.httpServer!.address() as AddressInfo).port
}

/**
 * `npm run preview` from this config, over a build that is only an index.html; resolves to its port.
 * `allowedHosts: true` turns Vite's own host check off.
 */
async function startPreview(allowedHosts?: true): Promise<number> {
  const outDir = join(dir, 'dist')
  await mkdir(outDir)
  await writeFile(join(outDir, 'index.html'), '<!doctype html>')
  const server = await preview({ ...options, build: { outDir }, preview: { ...listening(), allowedHosts } })
  closers.push(() => server.close())
  return (server.httpServer.address() as AddressInfo).port
}

/** A preflight from a page on another localhost port that wants to send /qbt the client's header. */
const preflight = (port: number) =>
  fetch(`http://127.0.0.1:${port}/qbt/api/v2/torrents/delete`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:3000',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'x-kinopeer',
    },
  })

/** A build of an entry and its lazy chunk with Sentry's plugin given no token, into the folder it resolves to. */
async function buildApp(...plugins: Plugin[]): Promise<string> {
  const root = join(dir, 'app')
  await mkdir(root)
  await writeFile(join(root, 'index.html'), '<!doctype html><script type="module" src="./main.js"></script>')
  await writeFile(join(root, 'main.js'), 'document.title = "Kinopeer"; void import("./later.js")')
  await writeFile(join(root, 'later.js'), 'export const later = 1')
  const outDir = join(root, 'out')
  await build({ root, configFile: false, logLevel: 'silent', build: { outDir }, plugins: [sentryPlugins(undefined), ...plugins] })
  return outDir
}

describe('vite.config.ts', () => {
  it('answers no cross-origin preflight on the dev server, so another local page can’t send /qbt the header', async () => {
    const answer = await preflight(await startDev())
    expect(answer.headers.has('access-control-allow-origin')).toBe(false)
    expect(answer.ok).toBe(false)
  })

  it('sends the server’s security headers from the dev and preview servers too', async () => {
    for (const [server, port] of [['dev', await startDev()], ['preview', await startPreview()]]) {
      const { headers } = await fetch(`http://127.0.0.1:${port}/`)
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(headers.get(name), `${server} ${name}`).toBe(value)
    }
  })

  // A checkout is no install: a page they serve sends nothing to Kinopeer's Sentry and PostHog projects (#668).
  it('mounts no telemetry relay on the dev and preview servers', async () => {
    for (const [server, port] of [['dev', await startDev()], ['preview', await startPreview()]] as const) {
      for (const path of ['/relay/posthog/batch/', '/relay/sentry']) {
        expect((await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body: '{}' })).status, `${server} ${path}`).toBe(404)
      }
    }
  })

  // Vite's own allowedHosts refuses such a host first; with it off, the server's check is still there.
  it('runs the server’s host check on the dev and preview servers too', async () => {
    for (const [server, port] of [['dev', await startDev({ allowedHosts: true })], ['preview', await startPreview(true)]] as const) {
      const rebound = await getWithHost(`http://127.0.0.1:${port}`, '/', { host: 'rebound.example' })
      expect(rebound.status, server).toBe(403)
      expect(rebound.body, server).toBe(refusal('rebound.example'))
      expect((await getWithHost(`http://127.0.0.1:${port}`, '/', { host: 'umbrel.local' })).status, server).toBe(200)
    }
  })

  // The test stand runs under the Content-Security-Policy; the dev server's pages run Vite's
  // inline scripts, which it would block.
  it('sends the Content-Security-Policy from the preview server and not the dev server', async () => {
    const fromDev = await fetch(`http://127.0.0.1:${await startDev()}/`)
    const fromPreview = await fetch(`http://127.0.0.1:${await startPreview()}/`)
    expect(fromPreview.headers.get('content-security-policy')).toBe(CONTENT_SECURITY_POLICY)
    expect(fromDev.headers.has('content-security-policy')).toBe(false)
  })

  // What keeps a port taken by another test file's worker from failing a start (#516).
  it('starts the dev server on the next port when the one it starts from is taken', async () => {
    // A port from the same range, not port 0, which may hand out 65535 and leave Vite no port after it.
    const taken = createNetServer()
    for (;;) {
      try {
        await new Promise<void>((resolve, reject) => {
          taken.once('error', reject)
          taken.listen(listening().port, '127.0.0.1', () => {
            taken.off('error', reject)
            resolve()
          })
        })
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
      }
    }
    closers.push(() => new Promise<void>((resolve) => taken.close(() => resolve())))
    const port = (taken.address() as AddressInfo).port
    const moved = await startDev({ port })
    expect(moved).toBeGreaterThan(port)
    expect((await fetch(`http://127.0.0.1:${moved}/`)).status).toBe(200)
  })

  // The data directory (./data by default) sits under the root the dev server serves files from, and
  // `dev-lan` serves that to the whole LAN: the saved keys, the qBittorrent login, the password's hash (#476).
  it('serves nothing from the data directory on the dev server, by any of the ways Vite serves a file', async () => {
    // The checkout reached through a link, as Vite takes its root by its real path, and that real
    // path with a glob's characters, which the list has to match as they are.
    const real = join(dir, 'Dev (old) [1]')
    const root = join(dir, 'checkout')
    await mkdir(real)
    await symlink(real, root)
    const data = join(root, 'data')
    vi.stubEnv('KINOPEER_DATA_DIR', data)
    const server = await createServer({ ...options, root, server: { ...listening(), watch: null }, optimizeDeps: { noDiscovery: true } })
    closers.push(() => server.close())
    await server.listen()
    // Made as the server starts, after its config has listed it: the install ID's settings.json (#642).
    await writeFile(join(data, 'settings.json'), '{"secret":"x"}')
    const port = (server.httpServer!.address() as AddressInfo).port
    for (const path of ['/data/settings.json', '/data/settings.json?raw', '/data/settings.json?import', '/data/settings.json?url', `/@fs${await realpath(data)}/settings.json`]) {
      const answer = await fetch(`http://127.0.0.1:${port}${path}`)
      expect(await answer.text(), path).not.toContain('secret')
    }
  })

  // Vitest builds its server from this config in mode `test` (serverRoutesPlugin's own test pins that).
  it('makes the install ID as a dev server starts, and not where only the config is read, a build’s or Vitest’s (#642)', async () => {
    const read = join(dir, 'read-only-config')
    vi.stubEnv('KINOPEER_DATA_DIR', read)
    await Promise.all([resolveConfig(options, 'build', 'production'), resolveConfig(options, 'serve', 'test')])
    const served = join(dir, 'served')
    vi.stubEnv('KINOPEER_DATA_DIR', served)
    const server = await createServer({ ...options, server: { ...listening(), watch: null }, optimizeDeps: { noDiscovery: true } })
    closers.push(() => server.close())
    expect(JSON.parse(await readFile(join(served, 'settings.json'), 'utf8'))).toMatchObject({ installId: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    // By now a write the config's reading had started would have been through, as the server's was.
    await expect(readFile(join(read, 'settings.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('leaves the server’s routes and jobs out in mode test only', async () => {
    const plugins = async (mode: string) => (await resolveConfig({ ...options }, 'serve', mode)).plugins.map(({ name }) => name)
    expect(await plugins('test')).not.toContain('kinopeer-server')
    expect(await plugins('development')).toContain('kinopeer-server')
  })

  // The dev server's list takes the place of Vite's own, which keeps .env.local and the keys and certificates out.
  it('keeps every file Vite refuses by default refused on the dev server', async () => {
    const [ours, vites] = await Promise.all([resolveConfig({ ...options }, 'serve'), resolveConfig({ configFile: false, logLevel: 'silent' }, 'serve')])
    expect(ours.server.fs.deny).toEqual(expect.arrayContaining(vites.server.fs.deny))
  })

  // The WebUI build (#360) branches on __WEBUI__, which the server's build has false, so its code is dropped there.
  // qBittorrent serves an Alternative WebUI from the `public/` folder under the one its settings name.
  // The modes are the ones package.json's scripts pass, so a script that names another builds no WebUI.
  it('builds the server’s app into dist/ and the WebUI into dist-webui/public/, each with its own __WEBUI__', async () => {
    const { scripts } = JSON.parse(await readFile('package.json', 'utf8')) as { scripts: Record<string, string> }
    const modeOf = (script: string) => /--mode (\S+)/.exec(scripts[script])?.[1] ?? 'production'
    const [server, webui] = await Promise.all([resolveConfig(options, 'build', modeOf('build')), resolveConfig(options, 'build', modeOf('build:webui'))])
    expect([server.build.outDir, server.define?.__WEBUI__]).toStrictEqual(['dist', 'false'])
    expect([webui.build.outDir, webui.define?.__WEBUI__]).toStrictEqual(['dist-webui/public', 'true'])
  })

  // The WebUI build calls Kinopeer's TMDB proxy from the page, so the build bakes in the one the image would use.
  // Where a case doesn't set TMDB_PROXY_URL, which wins over a .env.local's, it compares with what tmdbProxy makes of
  // the build's environment, .env files included: the release worker wherever none names a proxy, as in CI.
  it('gives the build the TMDB proxy the image would use: the release worker unless the environment names another', async () => {
    const proxyOf = async () => (await resolveConfig(options, 'build', 'webui')).define?.__TMDB_PROXY__
    const asTheImage = () => JSON.stringify(tmdbProxy(loadEnv('webui', process.cwd(), '')) ?? '')
    vi.stubEnv('TMDB_PROXY_URL', undefined)
    vi.stubEnv('KINOPEER_TMDB_PROXY', undefined)
    expect(await proxyOf()).toBe(asTheImage())
    vi.stubEnv('KINOPEER_TMDB_PROXY', 'https://built-for.example.test/3')
    expect(await proxyOf()).toBe(asTheImage())
    vi.stubEnv('TMDB_PROXY_URL', 'https://proxy.example.test/3')
    expect(await proxyOf()).toBe(JSON.stringify('https://proxy.example.test/3'))
    // An empty TMDB_PROXY_URL turns the proxy off, as for the image.
    vi.stubEnv('TMDB_PROXY_URL', '')
    expect(await proxyOf()).toBe('""')
  })

  // The scrubber keeps a browser frame only of a file a bundle stamped with a debug ID (#683), so both builds are stamped.
  it('stamps both builds’ files with debug IDs for Sentry, and not the dev server’s (#663)', async () => {
    const stamps = async (command: 'build' | 'serve', mode: string) =>
      (await resolveConfig(options, command, mode)).plugins.some(({ name }) => name === 'sentry-vite-plugin')
    expect([await stamps('build', 'production'), await stamps('build', 'webui'), await stamps('serve', 'development')]).toStrictEqual([true, true, false])
  })

  // What the SDK reads a file's debug ID from as it loads (`_sentryDebugIds`), and no map in the output, so none is served or precached.
  // The plugin would fall back to the environment's `SENTRY_AUTH_TOKEN`: a build given none (`sentryPlugins(undefined)`) sends nothing.
  it('stamps each built file with a debug ID and writes no source map, with no token to upload one (#663)', async () => {
    vi.stubEnv('SENTRY_AUTH_TOKEN', 'from-the-shell')
    const sent = vi.fn<typeof fetch>(() => Promise.reject(new Error('offline')))
    vi.stubGlobal('fetch', sent)
    const out = await buildApp()
    const files = await readdir(join(out, 'assets'))
    expect(files.filter((file) => file.endsWith('.js'))).toHaveLength(2)
    expect(files.filter((file) => !file.endsWith('.js'))).toStrictEqual([])
    for (const file of files) expect(await readFile(join(out, 'assets', file), 'utf8')).toMatch(/_sentryDebugIds\[\w+\]\s*=\s*[`'"][\da-f-]{36}[`'"]/)
    expect(sent).not.toHaveBeenCalled()
  })

  // Neither the page nor the server sends telemetry without the mark (src/telemetry/officialBuild.ts, server/officialBuild.ts).
  it('marks a build given the workflows’ Sentry token as an official one, both builds alike, and no other (#838)', async () => {
    const marked = async (token: string, mode: string) => {
      vi.stubEnv('KINOPEER_SENTRY_AUTH_TOKEN', token)
      return (await resolveConfig(options, 'build', mode)).plugins.some(({ name }) => name === 'kinopeer-official-build')
    }
    vi.stubEnv('SENTRY_AUTH_TOKEN', 'from-the-shell')
    expect([await marked('a-token', 'production'), await marked('a-token', 'webui')]).toStrictEqual([true, true])
    expect([await marked('', 'production'), await marked('', 'webui')]).toStrictEqual([false, false])
  })

  it('writes the official build’s mark into its index.html as the server reads it (#838)', async () => {
    expect(await isOfficialBuild(await buildApp(officialBuildPlugin()))).toBe(true)
  })

  // The plugin would only log a failed upload, and name a Sentry release by the commit to finalize.
  // Through the real config, so it holds the workflows' token reaching the plugin too.
  it('fails the build when the source maps can’t be uploaded with the workflows’ token, having asked nothing but Kinopeer’s Sentry (#663)', async () => {
    vi.stubEnv('KINOPEER_SENTRY_AUTH_TOKEN', 'a-token')
    vi.stubEnv('SENTRY_CLI_NO_TELEMETRY', undefined)
    // Sentry refusing the token, which the CLI doesn't retry: a request that gets no answer it
    // retries after a backoff of its own, about 5 s a run (#735).
    const sent = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ detail: 'Invalid token' }, { status: 401 })))
    vi.stubGlobal('fetch', sent)
    await expect(build({ ...options, build: { outDir: join(dir, 'dist') } })).rejects.toThrow()
    expect(sent).toHaveBeenCalled()
    for (const [input] of sent.mock.calls) expect(new URL(input instanceof Request ? input.url : String(input)).host).toBe('de.sentry.io')
    expect(sent.mock.calls.map(([input]) => String(input instanceof Request ? input.url : input))).not.toContainEqual(expect.stringMatching(/releases/))
    // The CLI's own telemetry, which goes as the process exits, past this test: its documented switch.
    expect(process.env.SENTRY_CLI_NO_TELEMETRY).toBe('1')
    // The real config's build: as long as the build test below allows.
  }, 120_000)

  // Where it uploads, the plugin turns hidden maps on, which the service worker's own build would take too.
  // A checkout's build, Before pushing's included, uploads with no token a shell exports: only the workflows set the config's.
  it('uploads nothing with the shell’s Sentry token, and writes no source map of the app or its service worker where the maps are turned on (#663)', async () => {
    vi.stubEnv('KINOPEER_SENTRY_AUTH_TOKEN', '')
    vi.stubEnv('SENTRY_AUTH_TOKEN', 'from-the-shell')
    const sent = vi.fn<typeof fetch>(() => Promise.reject(new Error('offline')))
    vi.stubGlobal('fetch', sent)
    const outDir = join(dir, 'dist')
    await build({ ...options, build: { outDir, sourcemap: 'hidden' } })
    expect(sent).not.toHaveBeenCalled()
    const written = await readdir(outDir, { recursive: true })
    expect(written.filter((file) => file.endsWith('.map'))).toStrictEqual([])
    expect(written).toContain('sw.js')
  }, 120_000)

  // The WebUI build routes after `#`: qBittorrent answers any other path that isn't a file with an error.
  // The shortcuts' icons are for the system's menu alone, so the worker doesn't download them on a first visit.
  it.each([
    { mode: 'production', urls: ['/search', '/settings'] },
    { mode: 'webui', urls: ['/#/search', '/#/settings'] },
  ])('names Search and Settings as the installed app’s shortcuts, each with an icon the service worker leaves out ($mode)', async ({ mode, urls }) => {
    const outDir = join(dir, 'dist')
    await build({ ...options, mode, build: { outDir } })
    const { shortcuts } = JSON.parse(await readFile(join(outDir, 'manifest.webmanifest'), 'utf8')) as { shortcuts: unknown }
    const icon = (screen: string) => ({ src: `/icons/shortcut-${screen}.png`, sizes: '96x96', type: 'image/png' })
    expect(shortcuts).toStrictEqual([
      { name: 'Search', url: urls[0], icons: [icon('search')] },
      { name: 'Settings', url: urls[1], icons: [icon('settings')] },
    ])
    const worker = await readFile(join(outDir, 'sw.js'), 'utf8')
    for (const screen of ['search', 'settings']) {
      const png = await readFile(join(outDir, icon(screen).src))
      // A PNG says its width and height at bytes 16 and 20.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toStrictEqual([96, 96])
      expect(worker).not.toContain(`icons/shortcut-${screen}.png`)
    }
    // The app's own icons are precached as before.
    for (const name of ['icon-192', 'icon-512', 'icon-maskable-512', 'icon-monochrome-512', 'apple-touch-icon']) expect(worker).toContain(`icons/${name}.png`)
    // Real builds, as long as the build test above allows.
  }, 120_000)

  // qBittorrent serves the WebUI with no policy but frame-ancestors; Kinopeer's server sends its own as a header.
  // qBittorrent sends an Alternative WebUI no Referrer-Policy either: a link out would tell the site the page's address.
  it('puts the WebUI’s Content-Security-Policy and Referrer-Policy into the WebUI build’s index.html only', async () => {
    const policyIn = async (mode: string) => (await resolveConfig(options, 'build', mode)).plugins.some(({ name }) => name === 'kinopeer-webui-policy')
    expect([await policyIn('production'), await policyIn('webui')]).toStrictEqual([false, true])
    const transform = webuiPolicyPlugin().transformIndexHtml as () => unknown
    expect(transform()).toStrictEqual([
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: WEBUI_CONTENT_SECURITY_POLICY }, injectTo: 'head-prepend' },
      { tag: 'meta', attrs: { name: 'referrer', content: 'same-origin' }, injectTo: 'head-prepend' },
    ])
    expect(webuiPolicyPlugin().apply).toBe('build')
  })

  it('answers no cross-origin preflight on the preview server either', async () => {
    const answer = await preflight(await startPreview())
    expect(answer.headers.has('access-control-allow-origin')).toBe(false)
    expect(answer.ok).toBe(false)
  })

  // iOS fetches a linked touch icon in a process of its own, which got nothing behind Umbrel's HTTPS (#304).
  it('puts the touch icon into index.html as a data: URL of the PNG in public/', async () => {
    const page = await (await fetch(`http://127.0.0.1:${await startDev()}/`)).text()
    const href = /<link rel="apple-touch-icon" href="([^"]+)"/.exec(page)?.[1]
    const png = await readFile('public/icons/apple-touch-icon.png')
    expect(href).toBe(`data:image/png;base64,${png.toString('base64')}`)
  })

  // iOS takes the launch image (src/pwa/install.ts) only from a page with its own name for this mark (#907).
  it('has the mark an iPhone wants to take the launch image', async () => {
    const page = await (await fetch(`http://127.0.0.1:${await startDev()}/`)).text()
    expect(page).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />')
  })

  // The WebUI's service worker forgets itself when a page hasn't it: qBittorrent's own interface took Kinopeer's place.
  it('keeps the mark that tells the WebUI’s service worker the page is Kinopeer’s', async () => {
    const page = await (await fetch(`http://127.0.0.1:${await startDev()}/`)).text()
    expect(page).toContain(KINOPEER_PAGE_MARK)
  })

  // Vite prefixes public paths with the base when it processes the HTML; the icon is read before that.
  it('inlines the touch icon under a base too', async () => {
    const page = await (await fetch(`http://127.0.0.1:${await startDev({ base: '/sub/' })}/sub/`)).text()
    expect(/<link rel="apple-touch-icon" href="([^"]+)"/.exec(page)?.[1]).toMatch(/^data:image\/png;base64,/)
  })

  const transform = (html: string) => (inlineTouchIconPlugin().transformIndexHtml as { handler: (html: string) => string }).handler(html)

  it('fails the build when index.html has no touch icon link to inline, rather than leaving the tile generic', () => {
    expect(() => transform('<link rel="icon" href="/favicon.svg" />')).toThrow('no <link rel="apple-touch-icon"')
  })

  it('fails the build on a touch icon other than a PNG, which the data: URL would name wrong', () => {
    expect(() => transform('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.webp" />')).toThrow('inlined as a PNG, not /icons/apple-touch-icon.webp')
  })
})

describe('serverRoutesPlugin', () => {
  type Plugin = ReturnType<typeof serverRoutesPlugin>
  const standalone = { configFile: false, logLevel: 'silent' } as const
  const servers: Record<'dev' | 'preview', (plugin: Plugin) => Promise<{ close: () => Promise<void> }>> = {
    dev: async (plugin) => {
      const server = await createServer({ ...standalone, plugins: [plugin], server: { ...listening(), watch: null }, optimizeDeps: { noDiscovery: true } })
      await server.listen()
      return server
    },
    preview: async (plugin) => {
      const outDir = join(dir, 'dist')
      await mkdir(outDir)
      await writeFile(join(outDir, 'index.html'), '<!doctype html>')
      return preview({ ...standalone, plugins: [plugin], build: { outDir }, preview: listening() })
    },
  }

  it.each(['dev', 'preview'] as const)('ends the jobs before the %s server’s close resolves, which Vite’s SIGTERM handler and `q` wait for before they exit', async (name) => {
    const order: string[] = []
    let stopped: Promise<void> = Promise.resolve()
    const stop = () =>
      (stopped = (async () => {
        // Many turns of the microtask queue, no timer: a close that didn't wait for the stop is through by then.
        for (let turn = 0; turn < 100; turn++) await null
        order.push('stopped')
      })())
    const server = await servers[name](serverRoutesPlugin({ routes: [], startJobs: () => stop, telemetry: { consent: () => undefined, links: () => ({}) }, prepare: async () => {} }))
    await server.close()
    order.push('closed')
    await stopped
    expect(order).toEqual(['stopped', 'closed'])
  })

  // The jobs still start in `vite` and `vite preview`: the test above sees them stop there.
  it('starts no jobs in a server in mode test, the one Vitest builds from this config, so `npm test` runs none against a clone’s .env.local and data', async () => {
    // The mode Vitest gives the Vite server it builds from this config, and this test file's too. Read
    // through a cast, since vite/client's types would give the server's code an import.meta.env that
    // plain Node doesn't have.
    expect((import.meta as ImportMeta & { env: { MODE: string } }).env.MODE).toBe('test')
    const startJobs = vi.fn(() => async () => {})
    const server = await createServer({ ...standalone, mode: 'test', plugins: [serverRoutesPlugin({ routes: [], startJobs, telemetry: { consent: () => undefined, links: () => ({}) }, prepare: async () => {} })], server: { ...listening(), watch: null }, optimizeDeps: { noDiscovery: true } })
    closers.push(() => server.close())
    await server.listen()
    expect(startJobs).not.toHaveBeenCalled()
  })
})

describe('chunkFileName', () => {
  const locales = fileURLToPath(new URL('../src/i18n/locales', import.meta.url))

  it("names a language's texts so the size budget tells them apart", () => {
    expect(chunkFileName({ facadeModuleId: join(locales, 'ru.json') })).toBe('assets/language-[name]-[hash].js')
  })

  it.each([
    ['a module elsewhere', fileURLToPath(new URL('../src/main.tsx', import.meta.url))],
    ['a folder that only starts like the locales', `${locales}-old/ru.json`],
    ['no module', null],
  ])('names a chunk of %s as Vite does', (_what, facadeModuleId) => {
    expect(chunkFileName({ facadeModuleId })).toBe('assets/[name]-[hash].js')
  })
})

describe('RelatedFilesFirst', () => {
  /** Files of three sizes, so Vitest's own order, larger first while it has no results, is known. */
  async function specs(): Promise<TestSpecification[]> {
    const project = { name: 'server', config: { sequence: { groupOrder: 0 }, isolate: true } }
    const sizes = { 'big.test.ts': 300, 'container.test.ts': 100, 'mid.test.ts': 200 }
    return Promise.all(
      Object.entries(sizes).map(async ([name, size]) => {
        const moduleId = join(dir, name)
        await writeFile(moduleId, 'x'.repeat(size))
        return { moduleId, project } as unknown as TestSpecification
      }),
    )
  }

  /** What a sequencer reads of Vitest: a run related to `related`, cut into `shard`, with no results kept. */
  const context = (related?: string[], shard?: { index: number; count: number }) =>
    ({ config: { related, shard, root: dir }, cache: { getTestSpecificationResult: () => undefined } }) as unknown as Vitest

  /** The sequencer this config gives Vitest, as `vitest` resolves it, over `context`'s run. */
  async function sequencer(related?: string[], shard?: { index: number; count: number }) {
    const config = (await resolveConfig(options, 'serve', 'test')) as { test?: { sequence?: { sequencer?: TestSequencerConstructor } } }
    const Sequencer = config.test?.sequence?.sequencer
    if (!Sequencer) throw new Error('vite.config.ts gives Vitest no sequencer')
    return new Sequencer(context(related, shard))
  }
  const names = (files: TestSpecification[]) => files.map((spec) => spec.moduleId.slice(dir.length + 1))

  it("runs the tests named after a related file first, the rest in Vitest's order", async () => {
    expect(names(await (await sequencer(['/sandbox/server/container.ts'])).sort(await specs()))).toStrictEqual(['container.test.ts', 'big.test.ts', 'mid.test.ts'])
  })

  it("keeps Vitest's order in a run of every test", async () => {
    expect(names(await (await sequencer()).sort(await specs()))).toStrictEqual(['big.test.ts', 'mid.test.ts', 'container.test.ts'])
  })

  it.each([1, 2])("shards as Vitest does: shard %i of 2 holds the files Vitest's own sequencer puts there", async (index) => {
    const files = await specs()
    const shard = { index, count: 2 }
    expect(names(await (await sequencer(undefined, shard)).shard(files))).toStrictEqual(names(await new BaseSequencer(context(undefined, shard)).shard(files)))
  })
})
