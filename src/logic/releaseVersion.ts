// Kinopeer's releases as the update check reads them (#715): GitHub's latest release, of which only a
// tag that parses as `v<major>.<minor>.<patch>` counts, compared as semver with the running version.
// Nothing else of GitHub's answer is read: the app shows the parsed version and a link built from it.

/** GitHub's latest release of Kinopeer, which leaves out drafts and pre-releases. */
export const LATEST_RELEASE_URL = 'https://api.github.com/repos/kinopeer/kinopeer/releases/latest'

/** How often an install asks GitHub: once a day. */
export const UPDATE_CHECK_EVERY_MS = 24 * 60 * 60_000

// Each part at most nine digits, so it reads as a safe integer; no leading zeros, as semver has it.
const PART = '(0|[1-9]\\d{0,8})'
const VERSION = new RegExp(`^${PART}\\.${PART}\\.${PART}$`)
const TAG = new RegExp(`^v${PART}\\.${PART}\\.${PART}$`)

/** Whether `version` is a release's version, `1.4.0`: no pre-release, no build, no commit. */
export function isReleaseVersion(version: unknown): version is string {
  return typeof version === 'string' && VERSION.test(version)
}

/** The version a release's tag names (`v1.4.0` → `1.4.0`); undefined for any other tag or value. */
export function releaseVersion(tag: unknown): string | undefined {
  return typeof tag === 'string' && TAG.test(tag) ? tag.slice(1) : undefined
}

/** Whether release version `candidate` comes after `current`, both as `isReleaseVersion` takes them. */
export function isNewer(candidate: string, current: string): boolean {
  const [a, b] = [candidate, current].map((version) => version.split('.').map(Number))
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0
}

/** The variable that sets the update check's switch on the server, which Settings names when it does. */
export const UPDATE_CHECK_ENV = 'KINOPEER_UPDATE_CHECK'

const majorOf = (version: string) => version.split('.')[0]

/**
 * What an answer of `LATEST_RELEASE_URL` says to an install running `current`: the release's version
 * when it's newer within `current`'s major, null when it isn't (or `current` is no release's version,
 * which nothing can be compared with), and undefined when the answer can't be read (no `tag_name`, or a tag that isn't
 * `v<major>.<minor>.<patch>`), which counts as a check that failed.
 */
export function newerRelease(answer: unknown, current: string): string | null | undefined {
  const version = latestVersion(answer)
  return version === undefined ? undefined : newerVersion(version, current)
}

/** The release version an answer of `LATEST_RELEASE_URL` names; undefined when it names none. */
export function latestVersion(answer: unknown): string | undefined {
  return typeof answer === 'object' && answer !== null ? releaseVersion((answer as { tag_name?: unknown }).tag_name) : undefined
}

/**
 * Release version `version` when it's newer than `current` within `current`'s major, else null, as
 * `newerRelease` reads an answer; null too when either is no release's version, which nothing compares with.
 */
export function newerVersion(version: string | undefined, current: string): string | null {
  // A newer major isn't offered: the images' `:1` tag and the Compose file follow the newest 1.x, so
  // pulling again wouldn't reach it, and the notice would stay up after the update it asks for.
  return isReleaseVersion(version) && isReleaseVersion(current) && majorOf(version) === majorOf(current) && isNewer(version, current) ? version : null
}

/**
 * Whether an install whose last check that answered was at `checkedAt` (ms, a device's clock) asks
 * again at `now` (#716): with none yet, a day after it, and when it's later than `now`, as a device
 * whose clock ran ahead would keep it, so a clock wrong once doesn't stop the checks for as long.
 */
export function updateCheckDue(checkedAt: number | undefined, now: number): boolean {
  return checkedAt === undefined || now < checkedAt || now - checkedAt >= UPDATE_CHECK_EVERY_MS
}
