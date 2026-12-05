// The telemetry switches as the page knows them (#641), outside React, so the senders of telemetry
// (Sentry, PostHog) read them without a screen. Fed by every answer of the settings (`client.ts`:
// `getServerSettings` and each answer kept under `SERVER_SETTINGS_KEY`), and by a switch changed in
// Settings at once, before the save is answered, so turning one off stops the sending at once, while
// one turned on starts it only once saved. The senders read it through ./telemetry.ts.
import type { TelemetryBody, TelemetryConsent, TelemetryKind, TelemetryStatus } from './types'

/** The switches as the settings last said them; undefined until an answer said them. */
let known: TelemetryStatus | undefined
/** Each switch changed on this page whose save is on its way, by the save that changed it last. */
const pending = new Map<TelemetryKind, { on: boolean; save: number }>()
let saves = 0
/**
 * Switches a save failed to change, kept off for the senders until an answer of the settings says
 * them, since the save may have reached the server with its answer lost.
 */
const doubted = new Set<TelemetryKind>()
/**
 * Moves on with every save settled, so an answer asked for before can be told: the server may have
 * read the switches before the save. One that comes while the save is on its way is replaced by the
 * save's own answer, or by the settings asked afresh when it fails.
 */
let epoch = 0
/** What `telemetryStatus` answers: one object per change, so a React store reads it as unchanged in between. */
let shown: TelemetryStatus | undefined
let consent: TelemetryConsent | undefined
const listeners = new Set<(consent: TelemetryConsent) => void>()
const statusListeners = new Set<() => void>()

function update(): void {
  const before = consent
  const switchOf = (status: TelemetryStatus, kind: TelemetryKind) => {
    const held = pending.get(kind)
    return held ? { ...status[kind], on: held.on } : status[kind]
  }
  shown = known && { errors: switchOf(known, 'errors'), usage: switchOf(known, 'usage') }
  // A switch on its way off, or failed to go off, sends nothing; one on its way on waits for its save.
  const sends = (status: TelemetryStatus, kind: TelemetryKind) => status[kind].on && pending.get(kind)?.on !== false && !doubted.has(kind)
  const next = known && { errors: sends(known, 'errors'), usage: sends(known, 'usage') }
  const same = next !== undefined && before !== undefined && next.errors === before.errors && next.usage === before.usage
  consent = same ? before : next
  statusListeners.forEach((listener) => listener())
  if (next && !same) listeners.forEach((listener) => listener(next))
}

/** The epoch each answer's switches were asked for at, kept with the object wherever the answer goes. */
const askedAt = new WeakMap<TelemetryStatus, number>()

/**
 * Marks an answer's switches with the epoch its request was sent at (`telemetryEpoch`, read before
 * it), so `takeTelemetry` tells it wherever the answer is kept: the page's settings answer carries
 * the same object, and a copy of it (`{ ...settings }`) too.
 */
export function stampTelemetry(status: TelemetryStatus | undefined, asked: number): void {
  if (status) askedAt.set(status, asked)
}

/**
 * Takes the switches an answer of the settings says; an answer without them (an older server)
 * changes nothing, nor one asked for at an `epoch` a save has moved on from (`stampTelemetry`),
 * which may be from before the save.
 */
export function takeTelemetry(status: TelemetryStatus | undefined): void {
  const asked = status && askedAt.get(status)
  if (!status || (asked !== undefined && asked !== epoch)) return
  known = status
  doubted.clear()
  update()
}

/** The epoch to hand `takeTelemetry` with the answer of a request sent now. */
export function telemetryEpoch(): number {
  return epoch
}

/**
 * Applies `changes` at once, for a save on its way; the returned call ends it, after which each
 * switch is what the settings say, unless a later save changed it meanwhile. Ended as `failed`, each
 * switch it changed stays off for the senders until an answer of the settings says it.
 */
export function holdTelemetry(changes: TelemetryBody): (failed: boolean) => void {
  const save = ++saves
  for (const [kind, on] of Object.entries(changes) as [TelemetryKind, boolean | undefined][]) {
    if (on !== undefined) pending.set(kind, { on, save })
  }
  update()
  return (failed) => {
    epoch++
    for (const [kind, held] of pending) if (held.save === save) pending.delete(kind)
    if (failed) for (const kind of Object.keys(changes)) doubted.add(kind as TelemetryKind)
    update()
  }
}

/**
 * Whether each kind of telemetry may be sent now; undefined while the setting isn't known (before
 * Kinopeer's sign-in or qBittorrent's login, or from a server too old to say), when nothing is sent.
 */
export function telemetryConsent(): TelemetryConsent | undefined {
  return consent
}

/** Calls `listener` with the consent each time it changes from now on; until the returned call. */
export function followTelemetryConsent(listener: (consent: TelemetryConsent) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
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
  doubted.clear()
  shown = undefined
  consent = undefined
}
