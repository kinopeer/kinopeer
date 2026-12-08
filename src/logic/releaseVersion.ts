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
export function isReleaseVersion(version: string): boolean {
  return VERSION.test(version)
}

/** The version a release's tag names (`v1.4.0` → `1.4.0`); undefined for any other tag or value. */
export function releaseVersion(tag: unknown): string | undefined {
  return typeof tag === 'string' && TAG.test(tag) ? tag.slice(1) : undefined
}

/** Whether release version `candidate` comes after `current`, both as `isReleaseVersion` takes them. */
export function isNewer(candidate: string, current: string): boolean {
  const a = candidate.split('.').map(Number)
  const b = current.split('.').map(Number)
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return a[index] > b[index]
  }
  return false
}

/**
 * What an answer of `LATEST_RELEASE_URL` says to an install running `current`: the release's version
 * when it's newer, null when it isn't (or `current` is no release's version, which nothing can be
 * compared with), and undefined when the answer can't be read (no `tag_name`, or a tag that isn't
 * `v<major>.<minor>.<patch>`), which counts as a check that failed.
 */
export function newerRelease(answer: unknown, current: string): string | null | undefined {
  if (typeof answer !== 'object' || answer === null) return undefined
  const version = releaseVersion((answer as { tag_name?: unknown }).tag_name)
  if (version === undefined) return undefined
  return isReleaseVersion(current) && isNewer(version, current) ? version : null
}
