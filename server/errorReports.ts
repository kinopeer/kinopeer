import { realpathSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorEnvelope, errorEvent, eventId, type ErrorMechanism } from '../src/logic/errorReports.ts'
import { transactionEnvelope, transactionEvent, type TracedTransaction } from '../src/logic/tracing.ts'
import { retryAfterSeconds } from '../src/logic/retryAfter.ts'
import { RELAY_PATHS, SENTRY_DSN } from '../src/logic/telemetryConfig.ts'
import { relay, RELAY_PROJECTS, type RelayProjects } from './telemetryRelay.ts'

/**
 * The server's error reports to Sentry (#643): an uncaught exception, which ends the server, and an
 * error a route threw, which the server answers with a 500. Our own small reporter rather than
 * Sentry's Node SDK, so the image stays without `node_modules` (SPEC's decision log, 2026-12-05): each
 * error becomes the event `errorEvent` makes in pure logic, by the rules the browser builds' scrubber
 * keeps too, and
 * goes through the relay's own checks (`relay` in ./telemetryRelay.ts), so it reaches only
 * Kinopeer's Sentry project, by the same path the browser's envelopes take.
 */

export interface ErrorReporter {
  /** Sends `error`, when the error reports switch allows it; never rejects, and resolves once it's sent or given up. */
  report: (error: unknown, where: { mechanism: ErrorMechanism; handled: boolean; path?: string }) => Promise<void>
  /**
   * Sends a request's transaction (#645, `requestTracing`), when the error reports switch allows it,
   * as an error report goes, at most `MAX_TRACES_PER_MINUTE` a minute; resolves with whether Sentry took it.
   */
  trace: (traced: TracedTransaction) => Promise<boolean>
}

export interface ErrorReporterDeps {
  /**
   * Whether error reports may be sent now, and the install ID (#642) they go with, read for every
   * error (`KinopeerServer.telemetry.consent`): undefined while the switch isn't known, when nothing
   * is sent; no install ID sends the error without a user.
   */
  consent: () => { errors: boolean; installId?: string | null } | undefined
  /** Kinopeer's version, with the commit for an edge build (`serverVersion`). */
  version: string
  /** Kinopeer's Sentry DSN; empty sends nothing. */
  dsn?: string
  fetch?: typeof fetch
  projects?: RelayProjects
  now?: () => number
  /** For tests: which of a stack's files are Kinopeer's own (`ownFile`). */
  isOwnFile?: (location: string) => boolean
}

/**
 * Kinopeer's own folder, the one `server/` is in, wherever it was installed. From the module's path, not
 * a `URL` object, which a test's jsdom replaces with its own, one Node's `fileURLToPath` refuses.
 */
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

/**
 * Whether a stack's location, a path or a file URL, is a file inside Kinopeer's own folder that is
 * there, named as it is on the disk: the only files the server's frames name, so a line of a message
 * that reads as a frame of a made-up file carries none of its words (`errorEvent`'s `isOwnFile`). As
 * it is on the disk: one that ignores letter case (macOS) finds a file named in other cases too, and a
 * link could lead out of the folder.
 */
export function ownFile(location: string, root = ROOT): boolean {
  try {
    const path = resolve(location.startsWith('file:') ? fileURLToPath(location) : location)
    // Throws for a file that isn't there.
    return path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`) && realpathSync.native(path) === path
  } catch {
    return false
  }
}

/** At most this many reports a minute, so a route that fails on every request doesn't send one each time. */
export const MAX_REPORTS_PER_MINUTE = 10

/**
 * At most this many traced requests a minute: a sampled screen's calls, which last as long as its
 * transaction, and no more, even for a client that marks every request sampled.
 */
export const MAX_TRACES_PER_MINUTE = 30

/** Whether one more may go this minute, `max` at most. */
function perMinute(max: number, now: () => number): () => boolean {
  let windowStart = -Infinity
  let sent = 0
  return () => {
    const at = now()
    if (at - windowStart >= 60_000) {
      windowStart = at
      sent = 0
    }
    if (sent >= max) return false
    sent++
    return true
  }
}

/** The version the server reports: package.json's, with the commit an edge image was built from. */
export function serverVersion(version: string, commit: string | undefined): string {
  return commit?.trim() ? `${version}+${commit.trim()}` : version
}

export function errorReporter(deps: ErrorReporterDeps): ErrorReporter {
  const dsn = deps.dsn ?? SENTRY_DSN
  const now = deps.now ?? Date.now
  const reports = perMinute(MAX_REPORTS_PER_MINUTE, now)
  const traces = perMinute(MAX_TRACES_PER_MINUTE, now)
  // Each kind's own wait, since Sentry keeps a quota for each: a month's transactions used up mustn't hold the errors.
  const pausedUntil = { error: -Infinity, transaction: -Infinity }

  // Builds the envelope only while the switch is on and Sentry hasn't asked to wait for its kind, and
  // sends it; says whether Sentry took it.
  const send = async (kind: keyof typeof pausedUntil, envelope: (installId: string | null) => string | undefined): Promise<boolean> => {
    try {
      const consent = deps.consent()
      if (!dsn || consent?.errors !== true || now() < pausedUntil[kind]) return false
      const body = envelope(consent.installId ?? null)
      if (body === undefined) return false
      const request = new Request(`http://kinopeer.invalid${RELAY_PATHS.sentry}`, { method: 'POST', headers: { 'Content-Type': 'application/x-sentry-envelope' }, body })
      const answer = await relay(request, { fetch: deps.fetch, projects: deps.projects ?? { ...RELAY_PROJECTS, sentryDsn: dsn } })
      await answer.arrayBuffer().catch(() => {})
      if (answer.status === 429) {
        // Sentry's wait, at most ten minutes (`retryAfterSeconds`), else a minute.
        pausedUntil[kind] = now() + (retryAfterSeconds(answer.headers.get('retry-after')) ?? 60) * 1000
      }
      return answer.ok
    } catch {
      // A report that couldn't be made or sent is dropped: it mustn't take the server down with it.
      return false
    }
  }

  return {
    // An uncaught exception goes past the minute's limit, which a route failing on every request may
    // have used up, as the one report that says why the server stopped; Sentry's 429 holds it too.
    report: async (error, where) =>
      void (await send('error', (installId) =>
        where.mechanism === 'uncaught' || reports() ? errorEnvelope(errorEvent(error, { version: deps.version, build: 'server', installId, isOwnFile: deps.isOwnFile ?? ownFile, ...where }, now()), dsn, now()) : undefined,
      )),
    trace: (traced) =>
      send('transaction', (installId) =>
        traces() ? transactionEnvelope(transactionEvent(traced, { build: 'server', version: deps.version, installId, id: eventId() }), dsn, now()) : undefined,
      ),
  }
}

/**
 * The production server's reporter, its uncaught exceptions reported too: `main()` alone calls it. None
 * where the build it serves isn't an official one (`isOfficialBuild`, #838): an uncaught exception is Node's then.
 */
export function startErrorReports(deps: ErrorReporterDeps & { official: boolean }, process: Pick<NodeJS.Process, 'on' | 'exit'>, log?: (error: unknown) => void): ErrorReporter | undefined {
  if (!deps.official) return undefined
  const reporter = errorReporter(deps)
  reportUncaught(reporter, process, log)
  return reporter
}

/** How long an uncaught exception waits for its report before the server exits. */
export const FLUSH_MS = 2000

/**
 * Reports an uncaught exception (and an unhandled rejection, which Node raises as one) before the
 * server exits, as Node would without the listener: the error on stderr, exit code 1. Waits for the
 * report at most FLUSH_MS.
 */
export function reportUncaught(reporter: Pick<ErrorReporter, 'report'>, process: Pick<NodeJS.Process, 'on' | 'exit'>, log: (error: unknown) => void = console.error): void {
  let exiting = false
  process.on('uncaughtException', (error) => {
    log(error)
    // A second error while the first is reported doesn't wait or send again.
    if (exiting) return
    exiting = true
    const flushed = new Promise<void>((resolve) => setTimeout(resolve, FLUSH_MS).unref())
    // A report that rejects despite its promise still lets the server exit.
    const reported = reporter.report(error, { mechanism: 'uncaught', handled: false }).catch(() => {})
    void Promise.race([reported, flushed]).then(() => process.exit(1))
  })
}
