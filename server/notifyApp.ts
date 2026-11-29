/**
 * Notify!'s Live Activity API (https://getnotifyapp.com/apidocs/), as Kinopeer's Live Activities
 * use it: the user's iPhone, by the device ID and token Notify!'s app shows, which only the server
 * knows. Every call goes to `${base}/live-activity/<id>?token=<token>`: a start to the device's ID
 * with `new=1` (a tile of its own, as several downloads run at once), an update and an end to the
 * activity's ID. The token is in the query, so nothing here logs a URL or passes one on in an error.
 *
 * A call Notify! refuses is answered as what it refused: the token (403, the same for an ID it doesn't
 * know), the device (it can't show Live Activities now: 400, 409, a start Apple turned down for good),
 * or, for an update, the activity (410: swiped away or ended). One it doesn't answer, or answers with
 * a 5xx or, for a start, a 429, throws `NotifyAppUnavailable`, with how long to wait when it said.
 */

export const NOTIFY_APP_API = 'https://push.getnotifyapp.com'

/** How long a call may take before it's given up as unanswered. */
export const NOTIFY_APP_TIMEOUT_MS = 15_000

/** How long Apple lets a Live Activity live, when a start doesn't say. */
export const ACTIVITY_LIFETIME_MS = 8 * 60 * 60_000

/**
 * A device ID or token as Notify!'s app shows it: letters, digits, `_` and `-`. Checked before
 * anything is sent, so neither can steer the path or the query.
 */
const CREDENTIAL = /^[A-Za-z0-9_-]{4,128}$/


export function isNotifyAppCredential(value: string): boolean {
  return CREDENTIAL.test(value)
}

/** The iPhone Notify!'s app runs on, as its Settings show it. */
export interface NotifyAppDevice {
  id: string
  token: string
}

/** What a Live Activity shows, as Notify! takes it; a field left out keeps what was sent before. */
export interface ActivityContent {
  title?: string
  body?: string
  /** An SF Symbol's name. */
  symbol?: string
  /** `#RRGGBB`. */
  tint?: string
  /** 0 to 100. */
  progress?: number
}

/**
 * Notify! didn't answer, or answered that it can't now; `retryAfterMs` when it said how long to wait,
 * `heldByApple` when a start was refused because Apple holds new ones back on the device (a 429, or
 * a 502 for a start Apple didn't deliver, with a wait), not because Notify! itself can't answer.
 */
export class NotifyAppUnavailable extends Error {
  readonly retryAfterMs?: number
  readonly heldByApple: boolean

  constructor(retryAfterMs?: number, heldByApple = false) {
    super('Notify! did not answer')
    this.name = 'NotifyAppUnavailable'
    this.retryAfterMs = retryAfterMs
    this.heldByApple = heldByApple
  }
}

export interface NotifyAppOptions {
  /** NOTIFY_APP_API by default; the tests point it at a fake. */
  base?: string
  signal?: AbortSignal
  timeoutMs?: number
  now?: () => number
}

interface Answer {
  status: number
  body: Record<string, unknown>
  retryAfterMs?: number
}

/** A wait in seconds, from the body's `retryAfterSeconds` or the `Retry-After` header, in ms. */
function waitOf(body: Record<string, unknown>, header: string | null): number | undefined {
  const seconds = typeof body.retryAfterSeconds === 'number' ? body.retryAfterSeconds : Number(header)
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined
}

async function call(
  device: NotifyAppDevice,
  id: string,
  method: 'GET' | 'POST' | 'DELETE',
  query: Record<string, string>,
  content: object | undefined,
  options: NotifyAppOptions,
): Promise<Answer> {
  if (!isNotifyAppCredential(id) || !isNotifyAppCredential(device.token)) return { status: 403, body: {} }
  const signal = AbortSignal.any([
    ...(options.signal ? [options.signal] : []),
    AbortSignal.timeout(options.timeoutMs ?? NOTIFY_APP_TIMEOUT_MS),
  ])
  const search = new URLSearchParams({ token: device.token, ...query })
  let response: Response
  try {
    response = await fetch(`${options.base ?? NOTIFY_APP_API}/live-activity/${id}?${search}`, {
      method,
      ...(content && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(content) }),
      redirect: 'error',
      signal,
    })
  } catch {
    // Never the fetch's own error: it may carry the URL, and with it the token.
    throw new NotifyAppUnavailable()
  }
  // Anything but an object answers undefined for each field read.
  const answer = ((await response.json().catch(() => undefined)) ?? {}) as Record<string, unknown>
  return { status: response.status, body: answer, retryAfterMs: waitOf(answer, response.headers.get('Retry-After')) }
}

/** Throws for an answer that says Notify! can't now: a 5xx (a start's 502 aside), a 429. */
function unavailable(answer: Answer): never {
  throw new NotifyAppUnavailable(answer.retryAfterMs)
}

export type Started = { activityId: string; expiresAt: number }

/**
 * Starts a Live Activity of its own on the device (`new=1`), answering its ID and when Apple ends it,
 * or what Notify! refused. A start whose delivery Notify! doesn't know (Apple didn't answer it) counts
 * as started, since the tile may yet appear and starting again could show two; one Apple turned down
 * with a wait throws with that wait.
 */
export async function startActivity(
  device: NotifyAppDevice,
  content: ActivityContent & { title: string },
  options: NotifyAppOptions = {},
): Promise<Started | 'token' | 'device'> {
  const answer = await call(device, device.id, 'POST', { new: '1' }, content, options)
  const now = (options.now ?? Date.now)()
  const { activityId, expiresAt, deliveryState } = answer.body
  const started = (): Started | undefined => {
    // Notify!'s docs give `LA` and six capitals or digits; any ID that can go back in a path is taken,
    // since a tile it started and Kinopeer didn't follow would stay until Apple ends it.
    if (typeof activityId !== 'string' || !isNotifyAppCredential(activityId)) return undefined
    const ends = typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN
    return { activityId, expiresAt: Number.isFinite(ends) ? ends : now + ACTIVITY_LIFETIME_MS }
  }
  if (answer.status === 200) return started() ?? unavailable(answer)
  if (answer.status === 403) return 'token'
  if (answer.status === 400 || answer.status === 409 || answer.status === 410) return 'device'
  if (answer.status === 502) {
    if (deliveryState === 'unknown') return started() ?? unavailable(answer)
    // Apple refused it: with a wait, it's worth starting again after it; without one, not.
    if (answer.retryAfterMs === undefined && deliveryState === 'not-delivered') return 'device'
    // Apple's own only when Notify! says Apple didn't deliver it, not a gateway's in front of Notify!.
    throw new NotifyAppUnavailable(answer.retryAfterMs, deliveryState === 'not-delivered')
  }
  if (answer.status === 429) throw new NotifyAppUnavailable(answer.retryAfterMs, true)
  return unavailable(answer)
}

/** Updates an activity with what changed; `gone` when it was swiped away or ended. */
export async function updateActivity(
  device: NotifyAppDevice,
  activityId: string,
  content: ActivityContent,
  options: NotifyAppOptions = {},
): Promise<'updated' | 'token' | 'device' | 'gone'> {
  const answer = await call(device, activityId, 'POST', {}, content, options)
  if (answer.status === 200) return 'updated'
  if (answer.status === 403) return 'token'
  if (answer.status === 410) return 'gone'
  if (answer.status === 400 || answer.status === 409) return 'device'
  return unavailable(answer)
}

/**
 * Ends an activity, showing `content` for `keepForS` seconds on the Lock Screen (0 takes it off at
 * once). Ending one already ended or swiped away is answered as ended, as Notify! does.
 */
export async function endActivity(
  device: NotifyAppDevice,
  activityId: string,
  content: ActivityContent,
  keepForS: number,
  options: NotifyAppOptions = {},
): Promise<'ended' | 'token' | 'device'> {
  const answer = await call(device, activityId, 'DELETE', {}, { ...content, keepFor: keepForS }, options)
  if (answer.status === 200 || answer.status === 410) return 'ended'
  if (answer.status === 403) return 'token'
  if (answer.status === 400 || answer.status === 409) return 'device'
  return unavailable(answer)
}

/** Whether Notify! knows the device by this ID and token, asked by reading its activities. */
export async function checkDevice(device: NotifyAppDevice, options: NotifyAppOptions = {}): Promise<'ok' | 'token'> {
  const answer = await call(device, device.id, 'GET', {}, undefined, options)
  if (answer.status === 200) return 'ok'
  if (answer.status === 403) return 'token'
  return unavailable(answer)
}

/** The calls a Live Activity needs, apart so the channel's tests can fake them. */
export interface NotifyAppClient {
  start: typeof startActivity
  update: typeof updateActivity
  end: typeof endActivity
}

export const notifyAppClient: NotifyAppClient = { start: startActivity, update: updateActivity, end: endActivity }
