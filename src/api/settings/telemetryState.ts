// The telemetry switches as the page knows them (#641), outside React, so the senders of telemetry
// (Sentry, PostHog) read them without a screen. Learned only from an answer of the settings asked
// with no telemetry save on its way or settled since (`client.ts`: `getServerSettings`); a save's
// own answer, or one asked while it was on its way, may be from before it. A switch changed in
// Settings shows at once, and every telemetry save stops the senders from its start until such an
// answer comes after it settles, which `saveTelemetry` asks for. The senders read it through
// ./telemetry.ts.
import type { TelemetryBody, TelemetryConsent, TelemetryKind, TelemetryStatus } from './types'

/** The switches as the last answer taken said them; undefined until one did, or once one didn't. */
let known: TelemetryStatus | undefined
/**
 * Each switch changed on this page since the last answer taken, by the save that changed it last,
 * shown in its place: on its way, or saved and waiting for the settings to say it.
 */
const pending = new Map<TelemetryKind, { on: boolean; save: number }>()
let saves = 0
/** Telemetry saves on their way. */
let saving = 0
/**
 * Whether this visit has told the install about telemetry (`noticeTelemetry` or `dismissTelemetry`
 * started), so it isn't asked again in the visit, kept or not; the senders don't read it.
 */
let told = false
/**
 * Whether this visit has dismissed Downloads' sheet about telemetry (`dismissTelemetry` started), so
 * the sheet stays closed for the visit, kept or not, and before the settings say it.
 */
let dismissed = false
/**
 * Moves on as each telemetry save starts and settles, so an answer asked before can be told; the
 * senders send only while the last answer taken was asked at the current one.
 */
let epoch = 0
let takenAt = -1
/** What `telemetryStatus` answers: one object per change, so a React store reads it as unchanged in between. */
let shown: TelemetryStatus | undefined
let consent: TelemetryConsent | undefined
const listeners = new Set<(consent: TelemetryConsent | undefined) => void>()
const statusListeners = new Set<() => void>()

function update(): void {
  const before = consent
  const switchOf = (status: TelemetryStatus, kind: TelemetryKind) => {
    const held = pending.get(kind)
    return held ? { ...status[kind], on: held.on } : status[kind]
  }
  shown = known && { ...known, errors: switchOf(known, 'errors'), usage: switchOf(known, 'usage'), noticed: known.noticed || told, dismissed: known.dismissed || dismissed }
  // A save on its way has moved the epoch on, and no answer is taken until it settles; and nothing is
  // sent before the install was told about telemetry (GDPR Art. 13 and 21(4)).
  const sends = takenAt === epoch && known?.noticed === true
  const next = known && { errors: sends && known.errors.on, usage: sends && known.usage.on, installId: known.installId }
  const same =
    next === before ||
    (next !== undefined && before !== undefined && next.errors === before.errors && next.usage === before.usage && next.installId === before.installId)
  consent = same ? before : next
  statusListeners.forEach((listener) => listener())
  if (!same) listeners.forEach((listener) => listener(next))
}

/**
 * Takes the switches an answer of the settings says, asked at `asked` (`telemetryEpoch`, read before
 * the request), unless a telemetry save is on its way or settled since. An answer without them (a
 * server that can't read its settings.json) forgets them, so nothing is sent.
 */
export function takeTelemetry(status: TelemetryStatus | undefined, asked: number): void {
  if (saving > 0 || asked !== epoch) return
  known = status
  takenAt = epoch
  pending.clear()
  update()
}

/** The epoch to hand `takeTelemetry` with the answer of a request sent now. */
export function telemetryEpoch(): number {
  return epoch
}

/**
 * Applies `changes` at once, for a save on its way, and stops the senders until an answer asked after
 * it settles; the returned call settles it. Ended as `failed`, each switch it changed is put back to
 * what the settings said, unless a later save changed it meanwhile. `mark` shows the install told
 * about telemetry (`notice`), or that and Downloads' sheet dismissed (`dismiss`), from now on in this
 * visit; the senders still wait for an answer after it.
 */
export function holdTelemetry(changes: TelemetryBody, mark?: 'notice' | 'dismiss'): (failed: boolean) => void {
  const save = ++saves
  if (mark) told = true
  if (mark === 'dismiss') dismissed = true
  saving++
  epoch++
  for (const [kind, on] of Object.entries(changes) as [TelemetryKind, boolean | undefined][]) {
    if (on !== undefined) pending.set(kind, { on, save })
  }
  update()
  return (failed) => {
    saving--
    epoch++
    if (failed) for (const [kind, held] of pending) if (held.save === save) pending.delete(kind)
    update()
  }
}

/**
 * Whether each kind of telemetry may be sent now; undefined while the setting isn't known (before
 * Kinopeer's sign-in or qBittorrent's login, or while the server can't read its settings.json), when
 * nothing is sent.
 */
export function telemetryConsent(): TelemetryConsent | undefined {
  return consent
}

/** Calls `listener` with the consent each time it changes from now on; until the returned call. */
export function followTelemetryConsent(listener: (consent: TelemetryConsent | undefined) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether this visit has told the install about telemetry, known settings or not (`noticeTelemetry` asks once). */
export function telemetryTold(): boolean {
  return told
}

/**
 * Shows Downloads' sheet dismissed from now on in this visit, for a dismissal that changes nothing the
 * senders read: the last answer taken says the install told already (`telemetryKeptTold`).
 */
export function dismissTelemetryLine(): void {
  dismissed = true
  update()
}

/** Whether the last answer taken says the install was told about telemetry, which is what the senders read. */
export function telemetryKeptTold(): boolean {
  return known?.noticed === true
}

/** Whether this visit has dismissed Downloads' sheet about telemetry, known settings or not (`dismissTelemetry` asks once). */
export function telemetryDismissed(): boolean {
  return dismissed
}

/** The switches with where each comes from, for Settings; undefined while not known. */
export function telemetryStatus(): TelemetryStatus | undefined {
  return shown
}

/** Calls `listener` whenever `telemetryStatus` changes, as React's `useSyncExternalStore` subscribes. */
export function followTelemetryStatus(listener: () => void): () => void {
  statusListeners.add(listener)
  return () => statusListeners.delete(listener)
}

/** For tests: nothing known, nothing on its way. Followers stay, as the shared requests' do. */
export function resetTelemetry(): void {
  known = undefined
  pending.clear()
  saving = 0
  told = false
  dismissed = false
  takenAt = -1
  shown = undefined
  consent = undefined
}
