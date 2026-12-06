import { describe, expect, it } from 'vitest'
import { TELEMETRY_PROJECTS } from '../test/fixtures'
import {
  MAX_CAUSES,
  MAX_FRAMES,
  SDK,
  environmentOf,
  errorEnvelope,
  errorEvent,
  eventId,
  framePath,
  OTHER_ROUTE,
  pageOf,
  routeOfUrl,
  routeTemplate,
  safeMessage,
  scrubBreadcrumb,
  scrubEvent,
  stackFrames,
  type ErrorReportContext,
} from './errorReports'

const CONTEXT: ErrorReportContext = { version: '1.3.0', build: 'app', mechanism: 'onerror', handled: false, installId: 'install-1' }
const NOW = Date.UTC(2026, 11, 5, 12)
const ID = '0123456789abcdef0123456789abcdef'

/** An error with the stack a test gives, as an engine would have made it. */
function errorWith(stack: string, message = "Cannot read properties of undefined (reading 'name')", type = TypeError): Error {
  const error = new type(message)
  error.stack = stack
  return error
}

describe('safeMessage', () => {
  it.each([
    'torrent.files.map is not a function',
    'x is not defined',
    'items is not iterable',
    "Cannot access 'store' before initialization",
    "undefined is not an object (evaluating 'a.b.c')",
    "Can't find variable: ResizeObserver",
    'a.b is undefined',
    'Maximum call stack size exceeded',
    'too much recursion',
    'Failed to fetch',
    'Load failed',
    'fetch failed',
    'NetworkError when attempting to fetch resource.',
    'The operation was aborted.',
    'signal is aborted without reason',
    'The operation timed out.',
    'ResizeObserver loop completed with undelivered notifications.',
    'Importing a module script failed.',
    'Unexpected end of JSON input',
    'The string did not match the expected pattern.',
    'The quota has been exceeded.',
  ])('lets through the engine’s own message %j', (message) => {
    expect(safeMessage(message)).toBe(message)
  })

  it.each([
    ['an address', 'connect ECONNREFUSED 192.168.1.10:8080'],
    ['a title in a message of the app', 'No releases for The Matrix (1999)'],
    ['a server’s answer in a JSON error', `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`],
    ['a URL in a module’s failure', 'Failed to fetch dynamically imported module: http://192.168.1.10:8080/assets/ru-abc.js'],
    ['a known message with more after it', 'Failed to fetch: http://qbittorrent.local'],
    ['a known message with more before it', 'Error: Load failed'],
    ['a name too long for the code’s', `${'a'.repeat(81)} is not a function`],
    ['spaces where the code’s name would be', 'The Matrix Reloaded is not a function'],
    ['a quota message with more after it', 'The quota has been exceeded. kinopeer.titles'],
    ['an empty message', ''],
    ['React’s words inside another message', 'No releases for The Matrix: Minified React error #185; x'],
  ])('drops a message with %s', (_, message) => {
    expect(safeMessage(message)).toBeUndefined()
  })

  it.each([
    ["Cannot read properties of undefined (reading '8c4f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f')", "Cannot read properties of undefined (reading '…')"],
    ["Cannot read properties of null (reading '603')", "Cannot read properties of null (reading '…')"],
    ["Cannot read properties of undefined (reading '/downloads/The Matrix (1999).mkv')", "Cannot read properties of undefined (reading '…')"],
    ["Cannot set properties of null (setting 'textContent')", "Cannot set properties of null (setting '…')"],
    [`can't access property "603", torrents is undefined`, `can't access property "…", torrents is undefined`],
  ])('drops the key a property was read with, which is a value the code had, not its text: %j', (message, safe) => {
    expect(safeMessage(message)).toBe(safe)
  })

  it("keeps a React production error's number without its link and arguments", () => {
    expect(safeMessage('Minified React error #185; visit https://react.dev/errors/185?args[]=The%20Matrix for the full message')).toBe('Minified React error #185')
  })

  it('drops what isn’t a string', () => {
    expect(safeMessage(undefined)).toBeUndefined()
    expect(safeMessage({ toString: () => 'Failed to fetch' })).toBeUndefined()
  })
})

describe('routeTemplate', () => {
  it.each([
    ['/', '/'],
    ['', '/'],
    ['/search?q=The%20Matrix&type=movie', '/search'],
    ['/title/movie/603', '/title/movie/:id'],
    ['/title/tv/1399/releases?q=Game+of+Thrones', '/title/tv/:id/releases'],
    ['/torrent/8c4f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f', '/torrent/:id'],
    ['/torrent/deadbeefdeadbeefdeadbeefdeadbeefdeadbeef', '/torrent/:id'],
    ['/settings#telemetry', '/settings'],
    ['/qbt/api/v2/torrents/files?hash=abc', '/qbt/api/v2/torrents/files'],
    ['/tmdb/3/search/multi?query=matrix', '/tmdb/:id/search/multi'],
    ['/tmdb-img/t/p/w500/poster.jpg', '/tmdb-img/t/p/:id/:id'],
    ['/api/settings/live-activity', '/api/settings/live-activity'],
    ['/prowlarr/api/v1/search?query=x&indexerIds=1', '/prowlarr/api/v1/search'],
    ['/Movies/The.Matrix.1999.mkv', '/:id/:id'],
    ['/a/b/c/d/e/f/g/h/i/j', '/a/b/c/d/e/f/g/h'],
    ['http://nas/api/settings?x=1', '/api/settings'],
    ['HTTPS://nas.example.com:8443/title/movie/603', '/title/movie/:id'],
    ['//nas/api/settings', '/api/settings'],
    ['///nas/api/settings', '/api/settings'],
    ['/api//settings', '/api/settings'],
    ['/api/v10/torrents', '/api/v10/torrents'],
  ])('templates %j as %j', (path, template) => {
    expect(routeTemplate(path)).toBe(template)
  })
})

describe('framePath', () => {
  it.each([
    ['the server build’s asset', 'https://kinopeer.example.com/assets/index-Bx1.js', 'app:///assets/index-Bx1.js'],
    ['the WebUI build’s asset at qBittorrent’s address', 'http://192.168.1.10:8080/assets/index-Bx1.js?v=2#x', 'app:///assets/index-Bx1.js'],
    ['an asset under a reverse proxy’s path', 'https://home.example.com/kinopeer/assets/vendor.mjs', 'app:///assets/vendor.mjs'],
    ['the image’s server file', '/app/server/main.ts', 'app:///server/main.ts'],
    ['a server file as a file URL', 'file:///app/server/telemetryRelay.ts', 'app:///server/telemetryRelay.ts'],
    ['a file of src/ the image copies', '/app/src/logic/titleMatches.ts', 'app:///src/logic/titleMatches.ts'],
    ['a server module in its own form', '/app/server/worker.mjs', 'app:///server/worker.mjs'],
    ['a checkout under a person’s home', '/Users/someone/Dev/kinopeer/server/main.ts', 'app:///server/main.ts'],
    ['a checkout in a folder named src', '/home/someone/src/kinopeer/server/settings.ts', 'app:///server/settings.ts'],
    ['Node’s own module', 'node:internal/process/task_queues', 'node:internal/process/task_queues'],
  ])('names %s', (_, location, path) => {
    expect(framePath(location)).toBe(path)
  })

  it.each([
    ['the page’s own address', 'http://192.168.1.10:8080/'],
    ['an extension’s script', 'chrome-extension://abcdef/content.js'],
    ['an extension’s own assets', 'chrome-extension://abcdef/assets/content.js'],
    ['a Firefox extension’s assets', 'moz-extension://abcdef/assets/index.js'],
    ['a Safari extension’s assets', 'safari-web-extension://abcdef/assets/index.js'],
    ['another site’s script', 'https://cdn.example.org/lib.js'],
    ['a file outside the app', '/downloads/The.Matrix.1999/run.js'],
    ['a path that climbs out', '/app/server/../../etc/x.ts'],
    ['an eval', '<anonymous>'],
    ['Node’s module with more in it', 'node:internal/x (/home/someone/a.js)'],
    ['a path ending in a name like Node’s', '/home/someone/node:fs'],
    ['an extension’s address with https in it', 'chrome-extension://abcdef/https:/assets/a.js'],
    ['an asset that isn’t a script', 'https://kinopeer.example.com/assets/data.json'],
    ['a copy of a server file', '/app/server/main.ts.orig'],
  ])('names nothing for %s', (_, location) => {
    expect(framePath(location)).toBeUndefined()
  })
})

describe('stackFrames', () => {
  it("reads V8's stack, oldest frame first, with the app's files only and nothing of another script's", () => {
    const stack = [
      "TypeError: Cannot read properties of undefined (reading 'name')",
      '    at TitleCard (http://192.168.1.10:8080/assets/index-Bx1.js:12:345)',
      '    at async loadTitle (http://192.168.1.10:8080/assets/index-Bx1.js:1:20)',
      '    at new Store (https://kinopeer.example.com/assets/index-Bx1.js:3:4)',
      '    at Array.map (<anonymous>)',
      '    at chrome-extension://abcdef/content.js:5:6',
      '    at inject (chrome-extension://abcdef/content.js:5:6)',
      // A script run without a file (an extension's in the page's world, an `eval`): the engine's own frames have no line.
      '    at LastPassInjectAutofill (<anonymous>:1:20)',
    ].join('\n')
    expect(stackFrames(stack)).toEqual([
      { function: 'Store', filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno: 3, colno: 4, in_app: true },
      { function: 'loadTitle', filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno: 1, colno: 20, in_app: true },
      { function: 'TitleCard', filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno: 12, colno: 345, in_app: true },
    ])
  })

  it("reads SpiderMonkey's and WebKit's stack", () => {
    const stack = ['TitleCard@http://192.168.1.10:8080/assets/index-Bx1.js:12:345', '@https://kinopeer.example.com/assets/index-Bx1.js:1:2', 'inject@moz-extension://abcdef/content.js:5:6', 'run@debugger eval code:1:15', ''].join('\n')
    expect(stackFrames(stack)).toEqual([
      { filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno: 1, colno: 2, in_app: true },
      { function: 'TitleCard', filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno: 12, colno: 345, in_app: true },
    ])
  })

  it("reads Node's stack with its own modules out of the app, and their function names left out", () => {
    const stack = ['Error: x', '    at handle (/app/server/settings.ts:10:5)', '    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)'].join('\n')
    expect(stackFrames(stack)).toEqual([
      { filename: 'node:internal/process/task_queues', abs_path: 'node:internal/process/task_queues', lineno: 95, colno: 5, in_app: false },
      { function: 'handle', filename: 'app:///server/settings.ts', abs_path: 'app:///server/settings.ts', lineno: 10, colno: 5, in_app: true },
    ])
  })

  it('drops a function name that isn’t one of the code’s', () => {
    expect(stackFrames('    at The Matrix (1999) (http://a.test/assets/index.js:1:2)')).toEqual([{ filename: 'app:///assets/index.js', abs_path: 'app:///assets/index.js', lineno: 1, colno: 2, in_app: true }])
    expect(stackFrames('    at renew Matrix (http://a.test/assets/index.js:1:2)')[0]).not.toHaveProperty('function')
  })

  it(`keeps the newest ${MAX_FRAMES} frames of a longer stack`, () => {
    const stack = Array.from({ length: MAX_FRAMES + 5 }, (_, line) => `    at f${line} (http://a.test/assets/index.js:${line + 1}:1)`).join('\n')
    const frames = stackFrames(stack)
    expect(frames).toHaveLength(MAX_FRAMES)
    expect(frames.at(-1)?.function).toBe('f0')
    expect(frames[0].function).toBe(`f${MAX_FRAMES - 1}`)
  })

  // A message's own lines, which V8 repeats at the stack's start, shaped as frames on an app file.
  const FRAMED = 'Failed\n    at Dune (https://nas.example.org/assets/index-Bx1.js:1:2)\nArrival@https://nas.example.org/assets/index-Bx1.js:3:4'
  const APP_FRAME = '    at TitleCard (https://nas.example.org/assets/index-Bx1.js:12:345)'

  it.each([
    ['V8’s header, `name: message`', `Error: ${FRAMED}\n${APP_FRAME}`],
    ['a class of the code’s', `TypeError: ${FRAMED}\n${APP_FRAME}`],
    ['no name, the message alone', `${FRAMED}\n${APP_FRAME}`],
  ])('reads nothing of the message the stack repeats at its start: %s', (_, stack) => {
    expect(stackFrames(stack, FRAMED)).toEqual([
      { function: 'TitleCard', filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno: 12, colno: 345, in_app: true },
    ])
  })

  it('reads a stack that doesn’t repeat the message as it is, a frame that only starts like it included', () => {
    // SpiderMonkey's and WebKit's stacks have no header; a message that a frame's line starts with isn't one.
    const stack = 'TitleCard@https://nas.example.org/assets/index-Bx1.js:12:345\n'
    expect(stackFrames(stack, 'Title')).toEqual(stackFrames(stack))
    expect(stackFrames(stack, 'Title')).toHaveLength(1)
  })

  it('reads the message only where the stack starts: a line after a frame that ends like it is no header', () => {
    const stack = 'TitleCard@https://nas.example.org/assets/index-Bx1.js:12:345\nError: Failed'
    expect(stackFrames(stack, 'Failed')).toHaveLength(1)
  })

  it('reads nothing of a stack that is only its header, its message’s lines included', () => {
    expect(stackFrames(`Error: ${FRAMED}`, FRAMED)).toEqual([])
  })

  it('reads the error’s own stack without its message’s lines', () => {
    const event = errorEvent(new Error(FRAMED), { mechanism: 'route', handled: true, build: 'server', version: '1.3.0', installId: null }, 0, 'id')
    expect(JSON.stringify(event)).not.toMatch(/Dune|Arrival|index-Bx1/)
  })

  it('reads nothing from what isn’t a stack', () => {
    expect(stackFrames(undefined)).toEqual([])
    expect(stackFrames('just a message')).toEqual([])
    expect(stackFrames('f@https://kinopeer.example.com/assets/index.js:1:2 The Matrix')).toEqual([])
    // A line read only whole, from its start: a frame's form after a carriage return in it isn't one.
    expect(stackFrames('a\rb@https://kinopeer.example.com/assets/index-Bx1.js:1:2')).toEqual([])
  })
})

describe('environmentOf', () => {
  it('tells an edge build by the commit after its version', () => {
    expect(environmentOf('1.3.0+abc1234')).toBe('edge')
    expect(environmentOf('1.3.0')).toBe('production')
  })
})

describe('errorEvent', () => {
  it('makes an event with only what is safe to send', () => {
    const error = errorWith('TypeError: x\n    at TitleCard (http://192.168.1.10:8080/assets/index-Bx1.js:12:345)')
    expect(errorEvent(error, { ...CONTEXT, path: '/title/movie/603?q=The%20Matrix' }, NOW, ID)).toEqual({
      event_id: ID,
      timestamp: NOW / 1000,
      platform: 'javascript',
      level: 'error',
      release: '1.3.0',
      environment: 'production',
      exception: {
        values: [
          {
            type: 'TypeError',
            value: "Cannot read properties of undefined (reading '…')",
            stacktrace: { frames: [{ function: 'TitleCard', filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno: 12, colno: 345, in_app: true }] },
            mechanism: { type: 'onerror', handled: false },
          },
        ],
      },
      transaction: '/title/movie/:id',
      tags: { build: 'app' },
      user: { id: 'install-1' },
      sdk: SDK,
    })
  })

  it("never asks Sentry to take the connection's IP address, nor carries one", () => {
    const event = errorEvent(new Error('x'), CONTEXT, NOW, ID)
    expect(event.sdk.settings.infer_ip).toBe('never')
    expect(JSON.stringify(event)).not.toMatch(/ip_address|geo/)
  })

  it('drops a message the engines don’t own, keeping the class', () => {
    const event = errorEvent(errorWith('', 'qBittorrent at http://192.168.1.10:8080 refused The Matrix', Error), CONTEXT, NOW, ID)
    expect(event.exception.values).toEqual([{ type: 'Error', mechanism: { type: 'onerror', handled: false } }])
  })

  it('names an error class of the app, and not a class name that isn’t the code’s', () => {
    class SettingsError extends Error {
      name = 'SettingsError'
    }
    expect(errorEvent(new SettingsError('x'), CONTEXT, NOW, ID).exception.values[0].type).toBe('SettingsError')
    const odd = new Error('x')
    odd.name = 'The Matrix'
    expect(errorEvent(odd, CONTEXT, NOW, ID).exception.values[0].type).toBe('Error')
    const notAName = new Error('x')
    notAName.name = { toString: () => 'TypeError' } as unknown as string
    expect(errorEvent(notAName, CONTEXT, NOW, ID).exception.values[0].type).toBe('Error')
  })

  it('sends what was thrown that isn’t an Error by its class alone', () => {
    expect(errorEvent('The Matrix', CONTEXT, NOW, ID).exception.values).toEqual([{ type: 'String', mechanism: { type: 'onerror', handled: false } }])
    expect(errorEvent(null, CONTEXT, NOW, ID).exception.values).toEqual([{ type: 'Error', mechanism: { type: 'onerror', handled: false } }])
  })

  it("lists the errors it was caused by before it, with Node's error code as a tag", () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 192.168.1.10:8080'), { code: 'ECONNREFUSED' })
    const failed = new TypeError('fetch failed', { cause: refused })
    const event = errorEvent(failed, { ...CONTEXT, build: 'server', mechanism: 'route', handled: true }, NOW, ID)
    expect(event.exception.values.map(({ type, value }) => ({ type, value }))).toEqual([
      { type: 'Error', value: undefined },
      { type: 'TypeError', value: 'fetch failed' },
    ])
    expect(event.tags).toEqual({ build: 'server', code: 'ECONNREFUSED' })
    expect(event.platform).toBe('node')
  })

  it('drops an error code that isn’t a system’s', () => {
    for (const code of ['The Matrix', 'x ECONNREFUSED', 'ECONNREFUSED 192.168.1.10', { toString: () => 'ECONNREFUSED' }]) {
      expect(errorEvent(Object.assign(new Error('x'), { code }), CONTEXT, NOW, ID).tags).toEqual({ build: 'app' })
    }
  })

  it('ends the chain at a cause of null, which caused nothing', () => {
    expect(errorEvent(new Error('x', { cause: null }), CONTEXT, NOW, ID).exception.values).toHaveLength(1)
  })

  it(`follows at most ${MAX_CAUSES} causes, so a cycle ends`, () => {
    const error = new Error('x')
    error.cause = error
    expect(errorEvent(error, CONTEXT, NOW, ID).exception.values).toHaveLength(MAX_CAUSES + 1)
  })

  it('goes without a user when there is no install ID, and without a transaction without a path', () => {
    const event = errorEvent(new Error('x'), { ...CONTEXT, installId: null }, NOW, ID)
    expect(event).not.toHaveProperty('user')
    expect(event).not.toHaveProperty('transaction')
  })

  it('sends an edge build to its own environment', () => {
    expect(errorEvent(new Error('x'), { ...CONTEXT, version: '1.3.0+abc1234' }, NOW, ID).environment).toBe('edge')
  })

  it("names the debug ID of each of the app's files its frames are in, once", () => {
    const error = errorWith(
      ['    at a (http://a.test/assets/index-1.js:1:1)', '    at b (http://a.test/assets/index-1.js:2:2)', '    at c (http://a.test/assets/en-2.js:3:3)', '    at d (http://a.test/assets/other.js:4:4)'].join('\n'),
    )
    const debugIds = { 'app:///assets/index-1.js': 'id-1', 'app:///assets/en-2.js': 'id-2' }
    expect(errorEvent(error, { ...CONTEXT, debugIds }, NOW, ID).debug_meta).toEqual({
      images: [
        { type: 'sourcemap', code_file: 'app:///assets/en-2.js', debug_id: 'id-2' },
        { type: 'sourcemap', code_file: 'app:///assets/index-1.js', debug_id: 'id-1' },
      ],
    })
  })

  it('carries no debug IDs when none of its files has one', () => {
    expect(errorEvent(errorWith('    at a (http://a.test/assets/x.js:1:1)'), { ...CONTEXT, debugIds: {} }, NOW, ID)).not.toHaveProperty('debug_meta')
  })

  it('gives each event an ID of its own, 32 hex digits', () => {
    expect(eventId()).toMatch(/^[0-9a-f]{32}$/)
    expect(eventId()).not.toBe(eventId())
  })
})

describe('errorEnvelope', () => {
  it('sends the event in an envelope whose header names the DSN', () => {
    const event = errorEvent(new Error('x'), CONTEXT, NOW, ID)
    const lines = errorEnvelope(event, TELEMETRY_PROJECTS.sentryDsn, NOW).split('\n')
    expect(lines.map((line) => (line ? JSON.parse(line) : line))).toEqual([
      { event_id: ID, sent_at: '2026-12-05T12:00:00.000Z', dsn: TELEMETRY_PROJECTS.sentryDsn, sdk: SDK },
      { type: 'event' },
      event,
      '',
    ])
  })
})

describe('routeOfUrl', () => {
  it.each([
    ['the server build’s page', 'https://kinopeer.example.com/title/movie/603?q=x', '/title/movie/:id'],
    ['the WebUI build’s page, routed after the #', 'http://192.168.1.10:8080/#/torrent/8c4f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f', '/torrent/:id'],
    ['a WebUI route with a query', 'http://192.168.1.10:8080/#/search?q=The%20Matrix', '/search'],
    ['a path alone', '/api/v2/torrents/info?hash=abc', '/api/v2/torrents/info'],
    ['a fragment that isn’t a route', 'https://kinopeer.example.com/settings#privacy', '/settings'],
    ['nothing', '', '/'],
    ['an address that isn’t one', 'http://', '/'],
  ])('gives %s as its template', (_, url, route) => {
    expect(routeOfUrl(url)).toBe(route)
  })

  // Kinopeer's own services, as the builds pass them: TMDB's API, the TMDB proxy (under a path of its worker's here), the relay.
  const SERVICES = ['https://api.themoviedb.org/3', 'https://tmdb.example.com/3', 'https://relay.example.com/relay']
  const WEBUI = pageOf('https://nas.example.org/johns-qbit/', true, SERVICES)
  const ROOT = pageOf('https://nas.example.org/#/downloads', true, SERVICES)

  it.each([
    ['the page itself', 'https://nas.example.org/johns-qbit/', '/'],
    ['the page without its last slash', 'https://nas.example.org/johns-qbit', '/'],
    ['the page by its file, before its router writes the #', 'https://nas.example.org/johns-qbit/index.html', '/'],
    ['a call to qBittorrent under it', 'https://nas.example.org/johns-qbit/api/v2/sync/maindata?rid=1', '/api/v2/sync/maindata'],
    ['a call relative to the page', 'api/v2/app/version', '/api/v2/app/version'],
    ['Prowlarr on the page’s origin, under a path of its own', 'https://nas.example.org/johns-prowlarr/api/v1/search?query=x', '/api/v1/search'],
    ['Prowlarr on another origin, with a URL Base', 'http://192.168.1.10:9696/johns-prowlarr/api/v1/indexer/12', '/api/v1/indexer/:id'],
    ['the TMDB proxy', 'https://tmdb.example.com/3/movie/603?language=en', '/:id/movie/:id'],
    ['the relay', 'https://relay.example.com/relay/posthog/batch/', '/relay/posthog/batch'],
    ['another origin with no API’s prefix', 'https://cdn.example.org/johns-files/poster.jpg', OTHER_ROUTE],
    ['a path on the page’s origin outside it', 'https://nas.example.org/johns-files/x', OTHER_ROUTE],
    ['another origin’s path that looks like the page’s', 'https://cdn.example.org/johns-qbit/poster.jpg', OTHER_ROUTE],
    ['a URL Base that holds an API’s prefix itself', 'https://nas.example.org/media/3/johns-prowlarr/api/v1/search', '/api/v1/search'],
    ['a URL Base that holds an API’s own prefix', 'https://nas.example.org/api/v1/johns-prowlarr/api/v1/search', '/api/v1/search'],
    ['an API’s version of two digits', 'https://nas.example.org/johns-prowlarr/api/v12/search', '/api/v12/search'],
  ])('reads %s against the WebUI page under a path, keeping none of a path of the person’s', (_, url, route) => {
    expect(routeOfUrl(url, WEBUI)).toBe(route)
  })

  it.each([
    ['Prowlarr under a path of its own beside it', 'https://nas.example.org/my-prowlarr/api/v1/search?query=x', '/api/v1/search'],
    ['a path of the origin with no API’s prefix', 'https://nas.example.org/my-files/x', OTHER_ROUTE],
    ['qBittorrent’s API', 'https://nas.example.org/api/v2/sync/maindata', '/api/v2/sync/maindata'],
    ['the page’s own route', 'https://nas.example.org/#/title/movie/603', '/title/movie/:id'],
    ['the page by its file', 'https://nas.example.org/index.html#/settings', '/settings'],
  ])('reads %s against the WebUI page at the root, keeping none of a path of the person’s', (_, url, route) => {
    expect(routeOfUrl(url, ROOT)).toBe(route)
  })

  it('reads a route after the # only on the page itself, not on an address the person saved', () => {
    expect(routeOfUrl('http://prowlarr.example.org/#/my-words', ROOT)).toBe(OTHER_ROUTE)
    expect(routeOfUrl('https://nas.example.org/my-prowlarr/#/my-words', ROOT)).toBe(OTHER_ROUTE)
  })

  it('starts from the last of Prowlarr’s and qBittorrent’s prefixes, else a service of Kinopeer’s own from its API’s path, so an id of 3 isn’t taken for TMDB’s', () => {
    expect(routeOfUrl('https://tmdb.example.com/3/movie/3/recommendations', WEBUI)).toBe('/:id/movie/:id/recommendations')
  })

  it.each([
    ['another origin’s `/3/`', 'https://cdn.example.org/3/johns-files', OTHER_ROUTE],
    ['another origin’s `/relay/`', 'https://cdn.example.org/relay/johns-files', OTHER_ROUTE],
    ['a path of a service’s origin outside its API', 'https://tmdb.example.com/johns-files/3/x', OTHER_ROUTE],
    ['a path that only starts like a service’s', 'https://relay.example.com/relayed/x', OTHER_ROUTE],
    ['TMDB’s API', 'https://api.themoviedb.org/3/search/movie?query=The%20Matrix', '/:id/search/movie'],
  ])('reads `/3/` and `/relay/` only on the service’s own origin, under its own path: %s', (_, url, route) => {
    expect(routeOfUrl(url, WEBUI)).toBe(route)
  })

  it('lets a service given without an API’s path claim nothing, even on the page’s own origin', () => {
    const page = pageOf('https://nas.example.org/qbt/', true, ['https://nas.example.org/', 'https://root.example.com'])
    expect(page.services).toEqual([])
    expect(routeOfUrl('https://nas.example.org/johns-prowlarr/1/download?apikey=x', page)).toBe(OTHER_ROUTE)
    expect(routeOfUrl('https://root.example.com/movie/603', page)).toBe(OTHER_ROUTE)
  })

  it('reads a service under a path of its own from its API’s last segment, and leaves out one that isn’t an address', () => {
    const page = pageOf('https://nas.example.org/', true, ['https://worker.example.com/kp/3', '', 'not an address', 'https://relay.example.com/relay/'])
    expect(page.services).toEqual([
      { origin: 'https://worker.example.com', path: '/kp/3' },
      { origin: 'https://relay.example.com', path: '/relay' },
    ])
    expect(routeOfUrl('https://worker.example.com/kp/3/movie/603', page)).toBe('/:id/movie/:id')
  })

  it('reads the server build’s page and its calls as they are', () => {
    const page = pageOf('http://192.168.1.10:8080/title/movie/603', false, SERVICES)
    expect(routeOfUrl('/qbt/api/v2/torrents/info', page)).toBe('/qbt/api/v2/torrents/info')
    expect(routeOfUrl('http://192.168.1.10:8080/settings', page)).toBe('/settings')
    // Another origin's, as in the WebUI build: from its API's prefix, and no route after its #.
    expect(routeOfUrl('https://api.themoviedb.org/3/movie/603', page)).toBe('/:id/movie/:id')
    expect(routeOfUrl('http://prowlarr.example.org/#/my-words', page)).toBe(OTHER_ROUTE)
  })
})

describe('pageOf', () => {
  it.each([
    ['https://nas.example.org/johns-qbit/', '/johns-qbit/'],
    ['https://nas.example.org/johns-qbit', '/johns-qbit/'],
    ['https://nas.example.org/johns-qbit/index.html#/settings', '/johns-qbit/'],
    ['http://192.168.1.10:8080/#/title/movie/603', '/'],
    ['http://192.168.1.10:8080/index.html', '/'],
  ])('serves the WebUI page at %s under %s', (url, base) => {
    expect(pageOf(url, true)).toEqual({ origin: new URL(url).origin, base, webui: true, services: [] })
  })

  it('serves the server build’s page at the root, whatever its route', () => {
    expect(pageOf('http://192.168.1.10:8080/title/movie/603', false)).toEqual({ origin: 'http://192.168.1.10:8080', base: '/', webui: false, services: [] })
  })
})

describe('scrubBreadcrumb', () => {
  it('keeps a navigation’s routes as templates', () => {
    expect(scrubBreadcrumb({ category: 'navigation', timestamp: 1, data: { from: '/#/search?q=The%20Matrix', to: '/#/title/movie/603' } })).toEqual({
      category: 'navigation',
      timestamp: 1,
      data: { from: '/search', to: '/title/movie/:id' },
    })
  })

  it.each(['fetch', 'xhr'])('keeps a %s call’s method, route template and status, without its address', (category) => {
    expect(
      scrubBreadcrumb({ type: 'http', category, level: 'error', data: { method: 'GET', url: 'http://192.168.1.10:9696/api/v1/search?query=The%20Matrix&apikey=k', status_code: 500, request_body_size: 10 } }),
    ).toEqual({ type: 'http', category, level: 'error', data: { url: '/api/v1/search', method: 'GET', status_code: 500 } })
  })

  it('drops a method or status that isn’t one', () => {
    expect(scrubBreadcrumb({ category: 'fetch', data: { method: 'The Matrix', url: '/a', status_code: '200' } })).toEqual({ category: 'fetch', data: { url: '/a' } })
    expect(scrubBreadcrumb({ category: 'fetch', data: { method: 'The GET', url: '/a' } })).toEqual({ category: 'fetch', data: { url: '/a' } })
    expect(scrubBreadcrumb({ category: 'fetch', data: { method: ['GET'], url: '/a' } })).toEqual({ category: 'fetch', data: { url: '/a' } })
  })

  it('drops the path a reverse proxy serves the WebUI build under, which the page and its calls sit under, and the path Prowlarr is saved under', () => {
    const base = pageOf('https://nas.example.org/johns-qbit/', true, ['https://proxy.example.org/3'])
    expect(scrubBreadcrumb({ category: 'fetch', data: { method: 'GET', url: 'https://nas.example.org/johns-prowlarr/api/v1/search?query=x' } }, base)).toEqual({ category: 'fetch', data: { method: 'GET', url: '/api/v1/search' } })
    expect(scrubBreadcrumb({ category: 'fetch', data: { method: 'GET', url: 'https://nas.example.org/johns-qbit/api/v2/sync/maindata?rid=1' } }, base)).toEqual({ category: 'fetch', data: { method: 'GET', url: '/api/v2/sync/maindata' } })
    expect(scrubBreadcrumb({ category: 'navigation', data: { from: 'https://nas.example.org/johns-qbit/', to: 'https://nas.example.org/johns-qbit/#/settings' } }, base)).toEqual({ category: 'navigation', data: { from: '/', to: '/settings' } })
    expect(scrubBreadcrumb({ category: 'xhr', data: { method: 'GET', url: 'https://proxy.example.org/3/movie/603' } }, base)).toEqual({ category: 'xhr', data: { method: 'GET', url: '/:id/movie/:id' } })
  })

  it('drops an empty type and level', () => {
    expect(scrubBreadcrumb({ type: '', level: '' as never, category: 'navigation', data: { from: '/', to: '/settings' } })).toEqual({ category: 'navigation', data: { from: '/', to: '/settings' } })
  })

  it('drops a timestamp that isn’t a number', () => {
    expect(scrubBreadcrumb({ category: 'navigation', timestamp: 'The Matrix' as unknown as number, data: { from: '/', to: '/settings' } })).toEqual({ category: 'navigation', data: { from: '/', to: '/settings' } })
  })

  it.each([
    ['a click, with the element’s text', { category: 'ui.click', message: 'button.ks-btn[aria-label="Download The Matrix"]' }],
    ['a console line', { category: 'console', message: 'The Matrix', data: { arguments: ['The Matrix'] } }],
    ['one of the app’s own', { category: 'app', message: 'x' }],
    ['one without a category', { message: 'x' }],
  ])('drops %s', (_, breadcrumb) => {
    expect(scrubBreadcrumb(breadcrumb)).toBeNull()
  })
})

describe('scrubEvent', () => {
  const PAGE = 'http://192.168.1.10:8080/#/title/movie/603?q=The%20Matrix'

  describe('with the error the event is of', () => {
    const CONTEXT = { url: PAGE, build: 'app', installId: null } as const
    const MESSAGE = 'Failed\n    at Dune (https://nas.example.org/assets/index-Bx1.js:1:2)'
    const sdkFrame = (fn: string, lineno: number) => ({ function: fn, filename: 'https://nas.example.org/assets/index-Bx1.js', abs_path: 'https://nas.example.org/assets/index-Bx1.js', lineno, colno: 1, in_app: true })
    const appFrame = (fn: string, lineno: number) => ({ function: fn, filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno, colno: 1, in_app: true })
    const withStack = <T extends Error>(error: T, frames: string): T => Object.assign(error, { stack: `${error.name}: ${error.message}\n${frames}` })

    it('reads the frames from the error’s own stack, without the message’s lines the SDK’s parser takes for frames', () => {
      const error = withStack(new Error(MESSAGE), '    at TitleCard (https://nas.example.org/assets/index-Bx1.js:12:1)')
      // The SDK skips only the header's first line: the message's next line reads to it as a frame.
      const event = { exception: { values: [{ type: 'Error', stacktrace: { frames: [sdkFrame('TitleCard', 12), sdkFrame('Dune', 1)] } }] } }
      const scrubbed = scrubEvent(event, { ...CONTEXT, error })
      expect(scrubbed.exception).toEqual({ values: [{ type: 'Error', stacktrace: { frames: [appFrame('TitleCard', 12)] } }] })
    })

    it('reads each error it was caused by from its own stack, the SDK listing the oldest first', () => {
      const cause = withStack(new TypeError('x'), '    at fetchTitle (https://nas.example.org/assets/index-Bx1.js:3:1)')
      const error = withStack(new Error('y', { cause }), '    at TitleCard (https://nas.example.org/assets/index-Bx1.js:12:1)')
      const event = { exception: { values: [{ type: 'TypeError', stacktrace: { frames: [] } }, { type: 'Error', stacktrace: { frames: [] } }] } }
      expect(scrubEvent(event, { ...CONTEXT, error }).exception).toEqual({
        values: [
          { type: 'TypeError', stacktrace: { frames: [appFrame('fetchTitle', 3)] } },
          { type: 'Error', stacktrace: { frames: [appFrame('TitleCard', 12)] } },
        ],
      })
    })

    it('lines the errors up from the error caught last, when the SDK lists fewer than it was caused by', () => {
      const cause = withStack(new TypeError('x'), '    at fetchTitle (https://nas.example.org/assets/index-Bx1.js:3:1)')
      const error = withStack(new Error('y', { cause }), '    at TitleCard (https://nas.example.org/assets/index-Bx1.js:12:1)')
      const event = { exception: { values: [{ type: 'Error', stacktrace: { frames: [] } }] } }
      expect(scrubEvent(event, { ...CONTEXT, error }).exception).toEqual({ values: [{ type: 'Error', stacktrace: { frames: [appFrame('TitleCard', 12)] } }] })
    })

    it('sends no frames of an exception that isn’t of the error or its causes', () => {
      const error = withStack(new Error(MESSAGE), '    at TitleCard (https://nas.example.org/assets/index-Bx1.js:12:1)')
      const event = { exception: { values: [{ type: 'RangeError', stacktrace: { frames: [sdkFrame('Dune', 1)] } }, { type: 'TypeError', stacktrace: { frames: [sdkFrame('Dune', 1)] } }] } }
      expect(scrubEvent(event, { ...CONTEXT, error }).exception).toEqual({ values: [{ type: 'RangeError' }, { type: 'TypeError' }] })
    })

    it('keeps the SDK’s frames when what was thrown isn’t an error, whose stack has no message', () => {
      const event = { exception: { values: [{ type: 'Error', stacktrace: { frames: [sdkFrame('TitleCard', 12)] } }] } }
      expect(scrubEvent(event, { ...CONTEXT, error: 'The Matrix' }).exception).toEqual({ values: [{ type: 'Error', stacktrace: { frames: [appFrame('TitleCard', 12)] } }] })
    })
  })

  it('keeps only what is safe of what the SDK made', () => {
    const event = {
      event_id: ID,
      timestamp: 1,
      platform: 'javascript',
      level: 'error',
      release: '1.3.0',
      environment: 'production',
      message: 'The Matrix',
      extra: { title: 'The Matrix' },
      tags: { host: '192.168.1.10' },
      user: { ip_address: '{{auto}}', username: 'someone' },
      sdk: { name: 'sentry.javascript.react', version: '11.20.0', integrations: ['GlobalHandlers'], settings: { infer_ip: 'auto' } },
      request: { url: PAGE, headers: { 'User-Agent': 'Mozilla/5.0', Referer: PAGE } },
      contexts: { trace: { trace_id: 't', span_id: 's', parent_span_id: 'p', data: { url: PAGE } }, culture: { locale: 'ru-RU' } },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: "Cannot read properties of undefined (reading 'name')",
            stacktrace: { frames: [{ filename: 'http://192.168.1.10:8080/assets/index-Bx1.js', function: 'TitleCard', lineno: 12, colno: 345, in_app: true, vars: { title: 'x' } }] },
            mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false, data: { url: PAGE } },
          },
        ],
      },
      breadcrumbs: [
        { category: 'navigation', data: { from: '/#/search?q=The%20Matrix', to: '/#/title/movie/603' } },
        { category: 'ui.click', message: 'Download The Matrix' },
      ],
      debug_meta: {
        images: [
          { type: 'sourcemap', code_file: 'http://192.168.1.10:8080/assets/index-Bx1.js', debug_id: 'id-1' },
          { type: 'sourcemap', code_file: 'chrome-extension://abc/x.js', debug_id: 'id-2' },
        ],
      },
    }
    expect(scrubEvent(event, { url: PAGE, build: 'webui', installId: 'install-1' })).toEqual({
      event_id: ID,
      timestamp: 1,
      platform: 'javascript',
      level: 'error',
      release: '1.3.0',
      environment: 'production',
      sdk: { name: 'sentry.javascript.react', version: '11.20.0', settings: { infer_ip: 'never' } },
      transaction: '/title/movie/:id',
      tags: { build: 'webui' },
      user: { id: 'install-1' },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: "Cannot read properties of undefined (reading '…')",
            stacktrace: { frames: [{ function: 'TitleCard', filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno: 12, colno: 345, in_app: true }] },
            mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false },
          },
        ],
      },
      breadcrumbs: [{ category: 'navigation', data: { from: '/search', to: '/title/movie/:id' } }],
      contexts: { trace: { trace_id: 't', span_id: 's', parent_span_id: 'p' } },
      request: { headers: { 'User-Agent': 'Mozilla/5.0' } },
      debug_meta: { images: [{ type: 'sourcemap', code_file: 'app:///assets/index-Bx1.js', debug_id: 'id-1' }] },
    })
  })

  it('keeps the mechanism of an unhandled rejection, the SDK’s longest', () => {
    const event = { exception: { values: [{ type: 'TypeError', mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false } }] } }
    expect(scrubEvent(event, { url: '/', build: 'app', installId: null }).exception).toEqual({
      values: [{ type: 'TypeError', mechanism: { type: 'auto.browser.global_handlers.onunhandledrejection', handled: false } }],
    })
  })

  it('drops a message the engines don’t own, a class name and a mechanism that aren’t the code’s, and another script’s frame, its function name too', () => {
    const event = {
      exception: {
        values: [
          {
            type: 'The Matrix',
            value: 'No releases for The Matrix',
            mechanism: { type: 'The Matrix' },
            stacktrace: { frames: [{ filename: 'chrome-extension://abc/x.js', function: 'LastPassInjectAutofill', lineno: 1, colno: 1 }, { filename: '<anonymous>', function: 'Array.map' }, { filename: '<anonymous>', function: 'LastPassInjectAutofill', lineno: 1, colno: 20 }, { filename: 'chrome-extension://abc/y.js', function: 'injectStyles' }, { filename: 'https://kinopeer.example.com/assets/index-Bx1.js', function: 'TitleCard', lineno: 1, colno: 2 }, { filename: 'node:internal/process/task_queues', function: 'processTicksAndRejections', lineno: 95, colno: 5 }] },
          },
        ],
      },
    }
    // Only the app's own frame keeps its function's name; Node's keeps its file alone; no other script's, an anonymous one's or the engine's own keeps anything.
    expect(scrubEvent(event, { url: '/', build: 'app', installId: null }).exception).toEqual({
      values: [
        {
          type: 'Error',
          stacktrace: {
            frames: [
              { function: 'TitleCard', filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno: 1, colno: 2, in_app: true },
              { filename: 'node:internal/process/task_queues', abs_path: 'node:internal/process/task_queues', lineno: 95, colno: 5, in_app: false },
            ],
          },
        },
      ],
    })
  })

  it('drops a frame left with neither a file nor a function, and a stack left with no frames', () => {
    const frames = [
      { filename: 'chrome-extension://abc/x.js', function: 'The Matrix (1999)', lineno: 1, colno: 1 },
      { filename: 'http://a.test/assets/index.js', function: 'f', lineno: 2, colno: 3 },
    ]
    expect(scrubEvent({ exception: { values: [{ type: 'Error', stacktrace: { frames } }] } }, { url: '/', build: 'app', installId: null }).exception).toEqual({
      values: [{ type: 'Error', stacktrace: { frames: [{ function: 'f', filename: 'app:///assets/index.js', abs_path: 'app:///assets/index.js', lineno: 2, colno: 3, in_app: true }] } }],
    })
    expect(scrubEvent({ exception: { values: [{ type: 'Error', stacktrace: { frames: frames.slice(0, 1) } }] } }, { url: '/', build: 'app', installId: null }).exception).toEqual({ values: [{ type: 'Error' }] })
  })

  it(`keeps the error and its ${MAX_CAUSES} nearest causes, and the newest ${MAX_FRAMES} frames`, () => {
    const frames = Array.from({ length: MAX_FRAMES + 5 }, (_, line) => ({ filename: 'http://a.test/assets/index.js', function: `f${line}`, lineno: line + 1, colno: 1 }))
    const values = Array.from({ length: MAX_CAUSES + 3 }, (_, n) => ({ type: `E${n}`, stacktrace: { frames } }))
    const scrubbed = scrubEvent({ exception: { values } }, { url: '/', build: 'app', installId: null }).exception as { values: { type: string; stacktrace: { frames: { function: string }[] } }[] }
    expect(scrubbed.values.map((value) => value.type)).toEqual(['E2', 'E3', 'E4', 'E5'])
    expect(scrubbed.values[0].stacktrace.frames).toHaveLength(MAX_FRAMES)
    expect(scrubbed.values[0].stacktrace.frames.at(-1)?.function).toBe(`f${MAX_FRAMES + 4}`)
  })

  it('drops a frame’s line and column that aren’t whole numbers, a class that isn’t a name, a handled that isn’t yes or no, and a stack without frames', () => {
    const event = {
      exception: {
        values: [
          { type: 'TypeError', mechanism: { type: 'onerror', handled: 'The Matrix' as unknown as boolean } },
          {
            type: { toString: () => 'TypeError' } as unknown as string,
            stacktrace: { frames: [{ filename: 'http://a.test/assets/index.js', lineno: '12' as unknown as number, colno: 1.5 }] },
          },
        ],
      },
    }
    expect(scrubEvent(event, { url: '/', build: 'app', installId: null }).exception).toEqual({
      values: [
        { type: 'TypeError', mechanism: { type: 'onerror' } },
        { type: 'Error', stacktrace: { frames: [{ filename: 'app:///assets/index.js', abs_path: 'app:///assets/index.js', in_app: true }] } },
      ],
    })
  })

  it('keeps the debug IDs of the source maps of the app’s files alone', () => {
    const images = [
      { type: 'macho', code_file: 'https://a.test/assets/a.js', debug_id: '1' },
      { type: 'sourcemap', debug_id: '2' },
      { type: 'sourcemap', code_file: 'https://a.test/assets/b.js', debug_id: 3 as unknown as string },
      { type: 'sourcemap', code_file: 'https://a.test/assets/c.js', debug_id: '4' },
    ]
    expect(scrubEvent({ debug_meta: { images } }, { url: '/', build: 'app', installId: null }).debug_meta).toEqual({ images: [{ type: 'sourcemap', code_file: 'app:///assets/c.js', debug_id: '4' }] })
  })

  it('keeps at most 512 characters of the User-Agent', () => {
    const agent = 'Mozilla/5.0 '.padEnd(600, 'x')
    expect(scrubEvent({ request: { headers: { 'User-Agent': agent } } }, { url: '/', build: 'app', installId: null }).request).toEqual({ headers: { 'User-Agent': agent.slice(0, 512) } })
  })

  it('goes under the route the WebUI build’s page shows, without the path a reverse proxy serves it under', () => {
    const event = { breadcrumbs: [{ category: 'fetch', data: { method: 'GET', url: 'https://nas.example.org/johns-qbit/api/v2/app/version' } }] }
    expect(scrubEvent(event, { url: 'https://nas.example.org/johns-qbit', page: pageOf('https://nas.example.org/johns-qbit', true), build: 'webui', installId: null })).toMatchObject({
      transaction: '/',
      breadcrumbs: [{ category: 'fetch', data: { method: 'GET', url: '/api/v2/app/version' } }],
    })
  })

  it('goes without a user, breadcrumbs, a trace, a request or debug IDs it doesn’t have', () => {
    expect(scrubEvent({ breadcrumbs: [{ category: 'console' }] }, { url: '/settings', build: 'app', installId: null })).toEqual({
      sdk: { name: undefined, version: undefined, settings: { infer_ip: 'never' } },
      transaction: '/settings',
      tags: { build: 'app' },
    })
  })
})
