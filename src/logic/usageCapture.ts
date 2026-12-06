import { installIdFrom } from './installId.ts'
import { allowedCommonProperties, allowedProperties, type UsageBuild, type UsageEventName, type UsageProperties } from './usageEvents.ts'

/**
 * The one way usage statistics are sent: `capture` keeps only what the event contract
 * (`usageEvents.ts`) allows and queues it while usage statistics may be sent, `flush` hands the
 * queue to the transport. The browser and the server each give it their transport and
 * their switch; it reads neither the browser nor Node.
 *
 * Pure logic the server will send through too (#648): `.ts` import paths.
 */

/** An event as PostHog's batch API takes it. */
export interface CapturedEvent {
  readonly event: string
  readonly distinct_id: string
  /** When it was captured, as the queue may send it later. */
  readonly timestamp: string
  readonly properties: Readonly<Record<string, string | boolean>>
}

/** Sends a batch; rejects when it wasn't taken. */
export type UsageTransport = (events: readonly CapturedEvent[]) => Promise<void>

export interface UsageCaptureOptions {
  readonly transport: UsageTransport
  /**
   * Whether usage statistics may be sent now: the switch on and its notice seen, known. While it
   * isn't, an event is dropped, not kept for later.
   */
  readonly allowed: () => boolean
  /**
   * The install ID, or null where there's none to keep (qBittorrent before 5.2, a store with no
   * room, a data directory the server can't write). Read for each event, as a reset changes it.
   */
  readonly installId: () => string | null
  readonly version: string
  readonly build: UsageBuild
  readonly now?: () => Date
  /** How many events wait at most; the oldest go first. */
  readonly maxQueued?: number
}

export interface UsageCapture {
  /** Queues the event; whether it did: not while usage statistics may not be sent, nor an event the contract doesn't name. */
  capture<E extends UsageEventName>(event: E, properties: UsageProperties<E>): boolean
  /** Sends what's queued while allowed, else drops it. */
  flush(): Promise<void>
  /** How many events wait. */
  queued(): number
}

/** Enough for a session's worth of screens between two flushes, and a batch well under `fetch`'s `keepalive` limit of 64 KiB. */
export const MAX_QUEUED = 100

interface QueuedEvent {
  readonly event: string
  /** The distinct ID as the event was captured. */
  readonly distinctId: string
  readonly timestamp: string
  readonly properties: Readonly<Record<string, string | boolean>>
}

export function createUsageCapture(options: UsageCaptureOptions): UsageCapture {
  const { transport, allowed, installId, version, build, now = () => new Date(), maxQueued = MAX_QUEUED } = options
  let queue: QueuedEvent[] = []
  // Where there's no install ID to keep, the events of one run share an ID that isn't kept anywhere.
  let runId: string | undefined

  // From random bytes, as the install ID is: `crypto.randomUUID` needs a secure context, which
  // qBittorrent serving the WebUI build over plain HTTP isn't.
  const distinctId = () => installId() ?? (runId ??= installIdFrom(crypto.getRandomValues(new Uint8Array(16))))
  // Held to the contract like the rest: a version or a build it doesn't allow is left out, not sent.
  const common = allowedCommonProperties({ version, build })

  return {
    capture(event, properties) {
      if (!allowed()) return false
      const kept = allowedProperties(event, properties)
      if (!kept) return false
      queue.push({
        event,
        // The ID the event had when it happened: one queued before a reset of the install ID goes
        // under the old one, so the reset leaves no event of before it under the new.
        distinctId: distinctId(),
        timestamp: now().toISOString(),
        // PostHog keeps no person profile for these: the install ID is all it knows of who sent them.
        properties: { ...kept, ...common, $process_person_profile: false },
      })
      if (queue.length > maxQueued) queue.shift()
      return true
    },

    async flush() {
      const batch = queue.map(({ distinctId: id, ...queued }) => ({ ...queued, distinct_id: id }))
      queue = []
      if (!allowed() || batch.length === 0) return
      // A batch that didn't go is dropped, not sent again: statistics can lose a few events, and
      // a retry would hold them, and the requests, while the relay or PostHog is down.
      await transport(batch).catch(() => {})
    },

    queued: () => queue.length,
  }
}
