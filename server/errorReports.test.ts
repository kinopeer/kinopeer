import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TracedTransaction } from '../src/logic/tracing.ts'
import { TELEMETRY_PROJECTS } from '../src/test/fixtures.ts'
import { FLUSH_MS, MAX_REPORTS_PER_MINUTE, MAX_TRACES_PER_MINUTE, errorReporter, ownFile, reportUncaught, serverVersion, startErrorReports, type ErrorReporter, type ErrorReporterDeps } from './errorReports.ts'

const ENVELOPE_URL = 'https://o1.ingest.de.sentry.test/api/42/envelope/'
const WHERE = { mechanism: 'route', handled: true, path: '/api/settings/telegram?token=x' } as const
const TRACED: TracedTransaction = { traceId: 'a'.repeat(32), parentSpanId: 'b'.repeat(16), spanId: 'd'.repeat(16), op: 'http.server', name: 'GET /qbt/api/v2/torrents/info', start: 1000, end: 1500, status: 'ok', spans: [] }

/** A reporter over a fake Sentry that answers `answer`, with the calls it got. */
function setup(deps: Partial<ErrorReporterDeps> = {}, answer = () => new Response('{}', { status: 200 })) {
  const sentry = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => answer())
  let at = Date.UTC(2026, 11, 5, 12)
  const reporter = errorReporter({
    consent: () => ({ errors: true, installId: 'install-1' }),
    version: '1.3.0',
    dsn: TELEMETRY_PROJECTS.sentryDsn,
    projects: TELEMETRY_PROJECTS,
    fetch: sentry as typeof fetch,
    now: () => at,
    ...deps,
  })
  const events = () => sentry.mock.calls.map(([, init]) => JSON.parse(new TextDecoder().decode(init?.body as Uint8Array).split('\n')[2]) as Record<string, unknown>)
  return { reporter, sentry, events, later: (ms: number) => (at += ms) }
}

/** A process whose `uncaughtException` listener the test calls, with its exits. */
function fakeProcess() {
  let listener: ((error: Error) => void) | undefined
  const exit = vi.fn()
  const on = vi.fn((event: string, handler: (error: Error) => void) => {
    if (event === 'uncaughtException') listener = handler
  })
  return { process: { on, exit } as never, on, exit, raise: (error: Error) => listener?.(error) }
}

describe('errorReporter', () => {
  it("sends the error to Kinopeer's Sentry project through the relay's checks, as an event of the server", async () => {
    const { reporter, sentry, events } = setup()
    await reporter.report(new TypeError('fetch failed'), WHERE)
    expect(sentry).toHaveBeenCalledOnce()
    expect(String(sentry.mock.calls[0][0])).toBe(ENVELOPE_URL)
    expect(events()[0]).toMatchObject({
      platform: 'node',
      release: '1.3.0',
      environment: 'production',
      transaction: '/api/settings/telegram',
      tags: { build: 'server' },
      user: { id: 'install-1' },
      exception: { values: [{ type: 'TypeError', value: 'fetch failed', mechanism: { type: 'route', handled: true } }] },
    })
  })

  it('sends the frames of its own files only, without a function’s name, read against the files that are there', async () => {
    const { reporter, events } = setup()
    const error = new Error('x')
    // A message's line read as a frame of a made-up file in the server's folder, and a real one of this test.
    error.stack = `Error: x\n    at Dune (${fileURLToPath(new URL('./The.Matrix.ts', import.meta.url))}:1:2)\n    at run (${fileURLToPath(import.meta.url)}:3:4)`
    await reporter.report(error, WHERE)
    expect(events()[0]).toMatchObject({ exception: { values: [{ stacktrace: { frames: [{ filename: 'app:///server/errorReports.test.ts', lineno: 3, colno: 4, in_app: true }] } }] } })
    expect(JSON.stringify(events()[0])).not.toMatch(/Matrix|Dune|"run"/)
  })

  it('sends to the DSN it was given when no projects are, the relay checking the envelope against that DSN', async () => {
    const { reporter, sentry } = setup({ projects: undefined })
    await reporter.report(new Error('x'), WHERE)
    expect(sentry.mock.calls.map(([url]) => String(url))).toEqual([ENVELOPE_URL])
  })

  it('sends nothing without a DSN, until Kinopeer’s Sentry project exists', async () => {
    const { reporter, sentry } = setup({ dsn: '' })
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).not.toHaveBeenCalled()
  })

  it.each([
    ['while the switch isn’t known', undefined],
    ['with error reports off', { errors: false }],
  ])('sends nothing %s', async (_, consent) => {
    const { reporter, sentry } = setup({ consent: () => consent })
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).not.toHaveBeenCalled()
  })

  it('reads the switch and the install ID for every error, so turning reports off stops the next one', async () => {
    let consent: { errors: boolean; installId: string | null } = { errors: true, installId: 'install-1' }
    const { reporter, sentry, events } = setup({ consent: () => consent })
    await reporter.report(new Error('x'), WHERE)
    consent = { errors: true, installId: null }
    await reporter.report(new Error('x'), WHERE)
    consent = { errors: false, installId: 'install-1' }
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledTimes(2)
    expect(events()[0].user).toEqual({ id: 'install-1' })
    expect(events()[1]).not.toHaveProperty('user')
  })

  it(`sends at most ${MAX_REPORTS_PER_MINUTE} a minute, and again after it`, async () => {
    const { reporter, sentry, later } = setup()
    for (let i = 0; i < MAX_REPORTS_PER_MINUTE + 3; i++) await reporter.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledTimes(MAX_REPORTS_PER_MINUTE)
    later(59_999)
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledTimes(MAX_REPORTS_PER_MINUTE)
    later(1)
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledTimes(MAX_REPORTS_PER_MINUTE + 1)
  })

  it('sends a traced request’s transaction to Kinopeer’s Sentry project, with the install ID, as a server event', async () => {
    const { reporter, sentry } = setup({ version: '1.3.0+abc1234' })
    await reporter.trace(TRACED)
    expect(String(sentry.mock.calls[0][0])).toBe(ENVELOPE_URL)
    const [, item, body] = new TextDecoder().decode(sentry.mock.calls[0][1]?.body as Uint8Array).trimEnd().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(item).toEqual({ type: 'transaction' })
    expect(body).toMatchObject({ type: 'transaction', platform: 'node', release: '1.3.0+abc1234', environment: 'edge', transaction: 'GET /qbt/api/v2/torrents/info', user: { id: 'install-1' }, tags: { build: 'server' } })
    expect(body.event_id).toMatch(/^[0-9a-f]{32}$/)
  })

  it.each([
    ['while the switch isn’t known', { consent: () => undefined }],
    ['with error reports off', { consent: () => ({ errors: false }) }],
    ['without a DSN', { dsn: '' }],
  ])('sends no transaction %s', async (_, deps) => {
    const { reporter, sentry } = setup(deps)
    await reporter.trace(TRACED)
    expect(sentry).not.toHaveBeenCalled()
  })

  it('says whether Sentry took a transaction: not when it’s refused, held, over the minute’s limit, not sent, failed or its switches unreadable (#646)', async () => {
    const answers = [200, 500, 429]
    const taken = setup({}, () => new Response(null, { status: answers.shift() }))
    expect(await taken.reporter.trace(TRACED)).toBe(true)
    expect(await taken.reporter.trace(TRACED)).toBe(false)
    expect(await taken.reporter.trace(TRACED)).toBe(false)
    // Held by that 429 now.
    expect(await taken.reporter.trace(TRACED)).toBe(false)
    expect(await setup({ consent: () => ({ errors: false }) }).reporter.trace(TRACED)).toBe(false)
    expect(await setup({}, () => { throw new TypeError('fetch failed') }).reporter.trace(TRACED)).toBe(false)
    // The switches unreadable: the send gives up in its catch.
    expect(
      await setup({
        consent: () => {
          throw new Error('unreadable')
        },
      }).reporter.trace(TRACED),
    ).toBe(false)
    const limited = setup()
    for (let n = 0; n < MAX_TRACES_PER_MINUTE; n++) await limited.reporter.trace(TRACED)
    expect(await limited.reporter.trace(TRACED)).toBe(false)
  })

  it(`sends at most ${MAX_TRACES_PER_MINUTE} transactions a minute, apart from the reports’ limit, and again after it`, async () => {
    const { reporter, sentry, later } = setup()
    for (let n = 0; n < MAX_TRACES_PER_MINUTE + 3; n++) await reporter.trace(TRACED)
    expect(sentry).toHaveBeenCalledTimes(MAX_TRACES_PER_MINUTE)
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledTimes(MAX_TRACES_PER_MINUTE + 1)
    later(60_000)
    await reporter.trace(TRACED)
    expect(sentry).toHaveBeenCalledTimes(MAX_TRACES_PER_MINUTE + 2)
  })

  it.each([
    ['a transaction', 'transactions', (reporter: ErrorReporter) => reporter.trace(TRACED), (reporter: ErrorReporter) => reporter.report(new Error('x'), WHERE)],
    ['a report', 'reports', (reporter: ErrorReporter) => reporter.report(new Error('x'), WHERE), (reporter: ErrorReporter) => reporter.trace(TRACED)],
  ])('holds only %s’s kind while Sentry’s 429 to it asks to wait, so a full quota of %s doesn’t silence the other', async (_, __, send, other) => {
    let answers = 0
    const { reporter, sentry } = setup({}, () => new Response(null, answers++ === 0 ? { status: 429, headers: { 'Retry-After': '120' } } : { status: 200 }))
    await send(reporter)
    await send(reporter)
    expect(sentry).toHaveBeenCalledOnce()
    await other(reporter)
    expect(sentry).toHaveBeenCalledTimes(2)
  })

  it('waits as long as Sentry’s 429 asks before sending again', async () => {
    const { reporter, sentry, later } = setup({}, () => new Response(null, { status: 429, headers: { 'Retry-After': '120' } }))
    await reporter.report(new Error('x'), WHERE)
    later(119_999)
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledOnce()
    later(1)
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledTimes(2)
  })

  it('waits a minute after a 429 that names no wait', async () => {
    const { reporter, sentry, later } = setup({}, () => new Response(null, { status: 429 }))
    await reporter.report(new Error('x'), WHERE)
    later(59_999)
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledOnce()
    later(1)
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledTimes(2)
  })

  it('resolves when Sentry can’t be reached, so a report never takes the server down', async () => {
    const { reporter } = setup({ fetch: async () => Promise.reject(new TypeError('fetch failed')) })
    await expect(reporter.report(new Error('x'), WHERE)).resolves.toBeUndefined()
  })

  it('resolves when the switch can’t be read', async () => {
    const { reporter, sentry } = setup({
      consent: () => {
        throw new Error('unreadable')
      },
    })
    await expect(reporter.report(new Error('x'), WHERE)).resolves.toBeUndefined()
    expect(sentry).not.toHaveBeenCalled()
  })

  it('sends an uncaught exception past the minute’s limit, which a route failing on every request may have used up', async () => {
    const { reporter, sentry } = setup()
    for (let i = 0; i < MAX_REPORTS_PER_MINUTE; i++) await reporter.report(new Error('x'), WHERE)
    await reporter.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledTimes(MAX_REPORTS_PER_MINUTE)
    await reporter.report(new Error('x'), { mechanism: 'uncaught', handled: false })
    expect(sentry).toHaveBeenCalledTimes(MAX_REPORTS_PER_MINUTE + 1)
  })

  it('holds an uncaught exception too while Sentry’s 429 asks to wait', async () => {
    const { reporter, sentry } = setup({}, () => new Response(null, { status: 429, headers: { 'Retry-After': '120' } }))
    await reporter.report(new Error('x'), WHERE)
    await reporter.report(new Error('x'), { mechanism: 'uncaught', handled: false })
    expect(sentry).toHaveBeenCalledOnce()
  })

  it('resolves when the event can’t be made', async () => {
    const { reporter, sentry } = setup({
      consent: () => ({
        errors: true,
        get installId(): string {
          throw new Error('unreadable')
        },
      }),
    })
    await expect(reporter.report(new Error('x'), WHERE)).resolves.toBeUndefined()
    expect(sentry).not.toHaveBeenCalled()
  })
})

describe('startErrorReports', () => {
  it('reports an uncaught exception to Kinopeer’s Sentry project, then exits with 1', async () => {
    const { process, exit, raise } = fakeProcess()
    const sentry = vi.fn(async () => new Response('{}', { status: 200 }))
    const reporter = startErrorReports(
      { official: true, consent: () => ({ errors: true, installId: null }), version: '1.3.0', dsn: TELEMETRY_PROJECTS.sentryDsn, projects: TELEMETRY_PROJECTS, fetch: sentry as typeof fetch },
      process,
      () => {},
    )
    raise(new Error('x'))
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
    expect(sentry).toHaveBeenCalledOnce()
    await reporter?.report(new Error('x'), WHERE)
    expect(sentry).toHaveBeenCalledTimes(2)
  })

  it('makes no reporter where the build isn’t an official one, and leaves an uncaught exception to Node (#838)', () => {
    const { process, on } = fakeProcess()
    const deps = { consent: () => ({ errors: true, installId: null }), version: '1.3.0', dsn: TELEMETRY_PROJECTS.sentryDsn, projects: TELEMETRY_PROJECTS, fetch: vi.fn<typeof fetch>() }
    expect(startErrorReports({ ...deps, official: false }, process)).toBeUndefined()
    expect(on).not.toHaveBeenCalled()
  })
})

describe('ownFile', () => {
  const ROOT = fileURLToPath(new URL('..', import.meta.url))
  const HERE = fileURLToPath(import.meta.url)

  it.each([
    ['a path', HERE],
    ['a file URL', pathToFileURL(HERE).href],
  ])('takes a file that is there in Kinopeer’s folder, as %s', (_, location) => {
    expect(ownFile(location)).toBe(true)
    expect(ownFile(location, ROOT)).toBe(true)
  })

  it.each([
    ['a file that isn’t there', fileURLToPath(new URL('./The.Matrix.ts', import.meta.url))],
    ['a file outside the folder', HERE],
    // A file that is there, which the path reaches only by climbing out of Kinopeer's folder.
    ['a path that climbs out of it', `${ROOT}server/${'../'.repeat(30)}etc/hosts`],
    ['a URL that isn’t a file’s', 'file://nas.example.org/server/main.ts'],
    ['what isn’t a path', 'node:internal/process/task_queues'],
  ])('takes nothing for %s', (name, location) => {
    expect(ownFile(location, name === 'a file outside the folder' ? `${ROOT}src/` : ROOT)).toBe(false)
  })

  it('takes a file only by its name as it is on the disk, not in other letter cases, which a disk that ignores them finds too', () => {
    const name = HERE.slice(HERE.lastIndexOf('/') + 1)
    expect(ownFile(`${HERE.slice(0, -name.length)}${name.toUpperCase()}`)).toBe(false)
  })

  it('takes no link in the folder, to a file in it or out of it, but the file itself', () => {
    // The temporary folder's own path may go through a link (macOS's `/var`), so it's taken as the disk names it.
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kinopeer-')))
    onTestFinished(() => rmSync(root, { recursive: true }))
    writeFileSync(join(root, 'main.js'), '')
    symlinkSync(join(root, 'main.js'), join(root, 'link.js'))
    symlinkSync(HERE, join(root, 'outside.ts'))
    expect(ownFile(join(root, 'main.js'), root)).toBe(true)
    expect(ownFile(join(root, 'link.js'), root)).toBe(false)
    expect(ownFile(join(root, 'outside.ts'), root)).toBe(false)
  })

  it('reads a folder given without its last slash as the folder, not a name it starts', () => {
    // `server/` starts with `serv`: a folder of that name doesn't hold it.
    expect(ownFile(HERE, `${ROOT}serv`)).toBe(false)
    expect(ownFile(HERE, `${ROOT}server`)).toBe(true)
  })
})

describe('serverVersion', () => {
  it('names the commit an edge image was built from after the version', () => {
    expect(serverVersion('1.3.0', 'abc1234')).toBe('1.3.0+abc1234')
    expect(serverVersion('1.3.0', ' abc1234 ')).toBe('1.3.0+abc1234')
  })

  it.each([undefined, '', '  '])('is the version alone for a release, whose commit is %j', (commit) => {
    expect(serverVersion('1.3.0', commit)).toBe('1.3.0')
  })
})

describe('reportUncaught', () => {
  it('logs the error, reports it, then exits with 1, as Node would', async () => {
    const { process, exit, raise } = fakeProcess()
    const report = vi.fn(async () => {})
    const log = vi.fn()
    reportUncaught({ report }, process, log)
    const error = new Error('x')
    raise(error)
    expect(log).toHaveBeenCalledWith(error)
    expect(report).toHaveBeenCalledWith(error, { mechanism: 'uncaught', handled: false })
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
  })

  it('exits with 1 when the report rejects', async () => {
    const { process, exit, raise } = fakeProcess()
    reportUncaught({ report: () => Promise.reject(new Error('report')) }, process, () => {})
    raise(new Error('x'))
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
  })

  it(`exits after ${FLUSH_MS} ms when the report hangs`, async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const { process, exit, raise } = fakeProcess()
    reportUncaught({ report: () => new Promise(() => {}) }, process, () => {})
    raise(new Error('x'))
    await vi.advanceTimersByTimeAsync(FLUSH_MS - 1)
    expect(exit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(exit).toHaveBeenCalledWith(1)
  })

  it('logs but doesn’t report a second error raised while the first is reported', async () => {
    const { process, raise } = fakeProcess()
    const report = vi.fn(() => new Promise<void>(() => {}))
    const log = vi.fn()
    reportUncaught({ report }, process, log)
    raise(new Error('first'))
    raise(new Error('second'))
    expect(report).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledTimes(2)
  })
})
