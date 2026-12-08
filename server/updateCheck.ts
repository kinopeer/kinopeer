import type { TelemetrySwitch, UpdateInstall, UpdateStatus } from '../src/api/settings/types.ts'
import { installMethod } from '../src/logic/installMethod.ts'
import { LATEST_RELEASE_URL, UPDATE_CHECK_ENV, UPDATE_CHECK_EVERY_MS, isReleaseVersion, newerRelease } from '../src/logic/releaseVersion.ts'

/**
 * The update check of the server build (#715): once a day the server asks GitHub for Kinopeer's
 * latest release, and `GET /api/settings` says a newer one (`ServerSettings.updates`), which Settings
 * → About and a dot on Settings in the navigation show. Only where nothing else offers the update:
 * the image run on its own and Docker Compose (`updateInstall`). Umbrel, TrueNAS and Unraid offer
 * updates themselves, and an edge build follows `main`.
 *
 * The first check runs as the jobs start, the next every `UPDATE_CHECK_TICK_MS`: a check asks GitHub
 * when the switch is on (`allowed`) and no check answered in the last `UPDATE_CHECK_EVERY_MS`. A
 * check that failed (no answer, a refusal such as GitHub's rate limit, an answer it can't read)
 * changes nothing shown and is tried again at the next tick. What it found is kept in memory only:
 * a restart, an update among them, asks again.
 */

/** How often the server looks whether a check is due: an hour, so a failed one is tried again within it. */
export const UPDATE_CHECK_TICK_MS = 60 * 60_000

/** How long GitHub has to answer. */
export const UPDATE_CHECK_TIMEOUT_MS = 15_000

/**
 * The `User-Agent` GitHub's API asks for: Kinopeer's name without its version, which GitHub doesn't
 * need to answer, so the call tells it no more than that a Kinopeer asks (docs/TELEMETRY_LAW.md).
 */
export const UPDATE_CHECK_USER_AGENT = 'Kinopeer'

/**
 * What `KINOPEER_UPDATE_CHECK` sets: undefined when it's unset or empty. Throws for a value other than
 * `on` or `off` (in any case, spaces around it ignored), so the server doesn't start, as for the
 * telemetry switches: an operator who meant to turn it off and mistyped would otherwise have it on.
 */
export function updateCheckEnv(env: Record<string, string | undefined>): boolean | undefined {
  const value = env.KINOPEER_UPDATE_CHECK?.trim().toLowerCase()
  if (!value) return undefined
  if (value !== 'on' && value !== 'off') throw new Error(`${UPDATE_CHECK_ENV} must be "on" or "off", not "${env.KINOPEER_UPDATE_CHECK}"`)
  return value === 'on'
}

/**
 * How this install updates, where Kinopeer says a new version is out: the image on its own or Docker
 * Compose (`KINOPEER_INSTALL`); undefined where the platform offers updates itself (Umbrel, TrueNAS,
 * Unraid, an install method it doesn't know) and for a build that is no release (an edge build, whose
 * version carries its commit in `KINOPEER_COMMIT`, or a version that isn't `<major>.<minor>.<patch>`).
 */
export function updateInstall(env: Record<string, string | undefined>, version: string): UpdateInstall | undefined {
  if (env.KINOPEER_COMMIT?.trim() || !isReleaseVersion(version)) return undefined
  const method = installMethod(env.KINOPEER_INSTALL)
  return method === 'docker' || method === 'compose' ? method : undefined
}

/** The switch: the environment's, else the one saved from the app, else on. */
export function updateCheckSwitch(saved: unknown, env: boolean | undefined): TelemetrySwitch {
  if (env !== undefined) return { on: env, source: 'env' }
  if (typeof saved === 'boolean') return { on: saved, source: 'saved' }
  return { on: true, source: null }
}

/** The update check as the settings' routes read it, given only where the server checks for updates. */
export interface UpdatesConfig {
  readonly install: UpdateInstall
  /** What `KINOPEER_UPDATE_CHECK` sets (`updateCheckEnv`). */
  readonly env: boolean | undefined
  /** What the last check that answered found (`UpdateCheck.available`). */
  readonly available: () => string | null
}

/** The update check as `GET /api/settings` says it: nothing found is shown while the switch is off. */
export function updateStatus(saved: unknown, config: UpdatesConfig): UpdateStatus {
  const check = updateCheckSwitch(saved, config.env)
  return { check, install: config.install, available: check.on ? config.available() : null }
}

export interface UpdateCheckOptions {
  /** The running version, `package.json`'s. */
  readonly current: string
  /** Whether a check may ask GitHub now: the switch on, read at each tick before the request; a request on its way when it turns off goes on, and what it finds isn't shown while it's off (`updateStatus`). */
  readonly allowed: () => boolean
  readonly fetch?: typeof fetch
  readonly now?: () => number
  readonly tickMs?: number
  readonly timeoutMs?: number
}

export interface UpdateCheck {
  /** Starts the checks; gives back the stop, which also gives up a request on its way. */
  start(): () => void
  /** The newer release's version the last check that answered found (`1.5.0`); null without one. */
  available(): string | null
}

export function updateCheck(options: UpdateCheckOptions): UpdateCheck {
  const { current, allowed, now = Date.now } = options
  let available: string | null = null
  return {
    available: () => available,
    start() {
      const controller = new AbortController()
      // When the last check that answered started; none yet, so the first is due at once.
      let answeredAt = -Infinity
      let checking = false
      const check = async () => {
        if (checking || !allowed() || now() - answeredAt < UPDATE_CHECK_EVERY_MS) return
        checking = true
        // The day counts from the check, so the same hourly tick is due a day later.
        const startedAt = now()
        // A timer of the server's own rather than AbortSignal.timeout, so tests can move it.
        const timeout = new AbortController()
        const timer = setTimeout(() => timeout.abort(new DOMException('The update check timed out', 'TimeoutError')), options.timeoutMs ?? UPDATE_CHECK_TIMEOUT_MS)
        try {
          const signal = AbortSignal.any([controller.signal, timeout.signal])
          const found = await latestRelease(current, options.fetch ?? fetch, signal)
          if (controller.signal.aborted) return
          available = found
          answeredAt = startedAt
        } catch (error) {
          // Not GitHub's text, which is no one's to log; nothing shown changes.
          const why = error instanceof CheckFailed ? error.message : 'GitHub not reached'
          if (!controller.signal.aborted) console.warn(`[kinopeer] the update check failed (${why}); it tries again within the hour`)
        } finally {
          clearTimeout(timer)
          checking = false
        }
      }
      void check()
      const interval = setInterval(() => void check(), options.tickMs ?? UPDATE_CHECK_TICK_MS)
      interval.unref?.()
      return () => {
        controller.abort()
        clearInterval(interval)
      }
    },
  }
}

/**
 * Asks GitHub for the latest release: its version when it's newer than `current`, null when it isn't.
 * Throws when the check failed: no answer, an answer other than 200, or one it can't read.
 */
async function latestRelease(current: string, fetcher: typeof fetch, signal: AbortSignal): Promise<string | null> {
  const response = await fetcher(LATEST_RELEASE_URL, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': UPDATE_CHECK_USER_AGENT, 'X-GitHub-Api-Version': '2022-11-28' },
    signal,
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new CheckFailed(`GitHub answered ${response.status}`)
  }
  // A body given up on the way is GitHub not reached, not an answer it can't read.
  const body: unknown = await response.json().catch((error: unknown) => {
    if (signal.aborted) throw error
    return undefined
  })
  const found = newerRelease(body, current)
  if (found === undefined) throw new CheckFailed("GitHub's answer names no release")
  return found
}

/** A check GitHub answered, but not with a release this server reads; said in the log as it is. */
class CheckFailed extends Error {}
