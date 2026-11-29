/**
 * The server's watcher of finished downloads. A torrent whose notification is on carries
 * qBittorrent's tag NOTIFY_TAG, which works as "notify once": every NOTIFY_INTERVAL_MS the server
 * asks qBittorrent for the torrents with that tag (`torrents/info?tag=`, through the bridge with
 * the server's session, never `sync/maindata`, whose `rid` the browsers' poll holds), sends each
 * finished one through every channel that's set up, then takes the tag off. Nothing is kept on
 * disk: a torrent that finished while Kinopeer was down still has its tag and is notified on the
 * first pass, and one that's checked and finishes again has no tag left, so it isn't notified twice.
 *
 * A channel may also follow the unfinished ones (`observe`): the Live Activities show their progress.
 *
 * With no channel set up it asks qBittorrent nothing. A channel that refuses a message for good
 * (`rejected`) is done with it; one that doesn't answer is asked again after RETRY_DELAYS_MS, or
 * after the wait it asked for, and the tag stays until every channel is done.
 */

/** The tag that switches a torrent's notification on; Kinopeer's client adds and removes it too. */
export const NOTIFY_TAG = 'kinopeer:notify'

export const NOTIFY_INTERVAL_MS = 30_000

/** How long to wait before sending again through a channel that didn't answer: 30 s, 2 min, then every 10 min. */
export const RETRY_DELAYS_MS = [30_000, 2 * 60_000, 10 * 60_000] as const

/** What the watcher reads of a torrent. */
export interface NotifyTorrent {
  hash: string
  name: string
  tags: string
  progress: number
  state: string
  /** Bytes a second; read for Live Activities. */
  dlspeed?: number
  /** Seconds left, 8640000 when qBittorrent can't tell; read for Live Activities. */
  eta?: number
}

/**
 * A way to send a notification: Telegram, Web Push or a Live Activity. `send` resolves `sent`, or `rejected` when the
 * channel refused it for good; it rejects when the channel didn't answer, with `retryAfterMs` on the
 * error when the channel said how long to wait.
 */
export interface NotifyChannel {
  /** A name of its own among the channels, for the log. */
  id: string
  /** Whether it's set up to send. */
  ready: () => boolean
  send: (torrent: NotifyTorrent) => Promise<'sent' | 'rejected'>
  /** Drops what the channel keeps for a torrent it was sending again, once that torrent is gone or untagged. */
  forget?: (hash: string) => void
  /**
   * Sees every tagged torrent of the pass, finished or not, once the finished ones are sent, with the
   * pass's start (`now()` as it began), which their sends didn't move: the Live Activities show the
   * rest's progress from it. A rejection is logged, and the pass goes on.
   */
  observe?: (torrents: NotifyTorrent[], at: number) => Promise<void>
}

/**
 * The states of a torrent whose wanted files are all there: seeding, or stopped, queued or stalled
 * after it. Checking, moving and an error don't count, even at 100 %.
 */
const FINISHED_STATES = new Set(['uploading', 'stalledUP', 'queuedUP', 'forcedUP', 'pausedUP', 'stoppedUP'])

export function isFinished(torrent: Pick<NotifyTorrent, 'progress' | 'state'>): boolean {
  return torrent.progress >= 1 && FINISHED_STATES.has(torrent.state)
}

export interface NotifierDeps {
  channels: NotifyChannel[]
  /** The torrents with NOTIFY_TAG, or undefined when qBittorrent didn't answer with them. */
  tagged: () => Promise<NotifyTorrent[] | undefined>
  /** Takes NOTIFY_TAG off these torrents; rejects when qBittorrent didn't. */
  untag: (hashes: string[]) => Promise<void>
  now?: () => number
  log?: (message: string) => void
}

interface Delivery {
  done: boolean
  attempts: number
  /** Not sent again before then. */
  nextAt: number
}

function retryAfter(error: unknown): number {
  const ms = (error as { retryAfterMs?: unknown } | null)?.retryAfterMs
  return typeof ms === 'number' && ms > 0 ? ms : 0
}

/** One pass of the watcher, `check`, run by `startNotifier`; apart for the tests. */
export function createNotifier(deps: NotifierDeps): { check: () => Promise<void> } {
  const now = deps.now ?? Date.now
  const log = deps.log ?? ((message: string) => console.warn(`[kinopeer] ${message}`))
  // Per torrent, per channel: what's been sent, so a channel that answered isn't asked again while
  // another is retried, or while the tag couldn't be taken off yet.
  const deliveries = new Map<string, Map<string, Delivery>>()
  let running = false

  // `started` is the pass's start: the notifier's own wait counts from it, so the pass that wait
  // later sends again however long this send took.
  const deliver = async (torrent: NotifyTorrent, channel: NotifyChannel, sent: Map<string, Delivery>, started: number) => {
    const delivery = sent.get(channel.id) ?? { done: false, attempts: 0, nextAt: 0 }
    sent.set(channel.id, delivery)
    // A channel turned off since the pass began (or set to another bot) sends nothing now, and the tag
    // stays for when it's set up again.
    if (delivery.done || started < delivery.nextAt || !channel.ready()) return
    try {
      const result = await channel.send(torrent)
      delivery.done = true
      if (result === 'rejected') log(`${channel.id} refused the notification for a finished download`)
    } catch (error) {
      delivery.attempts += 1
      const wait = RETRY_DELAYS_MS[Math.min(delivery.attempts, RETRY_DELAYS_MS.length) - 1]
      // The notifier's own wait counts from the pass's start, so the pass that wait later sends again;
      // a wait the channel asked for counts from its answer, as the service counts it.
      delivery.nextAt = Math.max(started + wait, now() + retryAfter(error))
      log(`${channel.id} didn't answer; sending again in ${Math.round((delivery.nextAt - now()) / 1000)} s`)
    }
  }

  const pass = async () => {
    const started = now()
    const ready = deps.channels.filter((channel) => channel.ready())
    if (ready.length === 0) return
    const torrents = await deps.tagged()
    if (!torrents) return
    const present = new Set(torrents.map((torrent) => torrent.hash))
    // A torrent whose tag was taken off elsewhere, or that was deleted, is forgotten, by the channels too.
    for (const hash of deliveries.keys()) {
      if (present.has(hash)) continue
      deliveries.delete(hash)
      for (const channel of deps.channels) channel.forget?.(hash)
    }

    const notified: string[] = []
    for (const torrent of torrents.filter(isFinished)) {
      const sent = deliveries.get(torrent.hash) ?? new Map<string, Delivery>()
      deliveries.set(torrent.hash, sent)
      for (const channel of ready) await deliver(torrent, channel, sent, started)
      if (ready.every((channel) => sent.get(channel.id)?.done)) notified.push(torrent.hash)
    }
    // After the finished ones' messages, so a channel that follows slowly doesn't hold them back.
    for (const channel of ready) {
      await channel.observe?.(torrents, started).catch(() => log(`${channel.id} couldn’t follow the downloads`))
    }
    if (notified.length === 0) return
    try {
      await deps.untag(notified)
      for (const hash of notified) deliveries.delete(hash)
    } catch {
      // Sent, and remembered as sent: the next pass takes the tag off without sending again.
      log(`couldn't take the ${NOTIFY_TAG} tag off; trying again on the next pass`)
    }
  }

  return {
    check: async () => {
      if (running) return
      running = true
      try {
        await pass()
      } catch {
        // qBittorrent unreachable: the next pass asks again.
      } finally {
        running = false
      }
    },
  }
}

/**
 * Runs the watcher every `intervalMs`; returns a function that stops it, resolving once the pass
 * that's running is through, so nothing it sends comes after what the server does as it stops.
 */
export function startNotifier(deps: NotifierDeps, intervalMs = NOTIFY_INTERVAL_MS): () => Promise<void> {
  const { check } = createNotifier(deps)
  let running: Promise<void> | undefined
  const timer = setInterval(() => {
    running ??= check().finally(() => (running = undefined))
  }, intervalMs)
  // Never keeps the process alive on its own (tests, `vite build`).
  timer.unref()
  return async () => {
    clearInterval(timer)
    await running
  }
}

type Get = (path: string) => Promise<Response>
type Post = (path: string, form: URLSearchParams) => Promise<Response>

/** The torrents with NOTIFY_TAG through the bridge's `get`, or undefined when qBittorrent didn't answer with a list. */
export async function taggedTorrents(get: Get): Promise<NotifyTorrent[] | undefined> {
  const response = await get(`/api/v2/torrents/info?${new URLSearchParams({ tag: NOTIFY_TAG })}`)
  if (!response.ok) return undefined
  const torrents: unknown = await response.json()
  if (!Array.isArray(torrents)) return undefined
  return torrents.flatMap((torrent: unknown) => {
    const { hash, name, tags, progress, state, dlspeed, eta } = (torrent ?? {}) as Partial<Record<keyof NotifyTorrent, unknown>>
    return typeof hash === 'string' && typeof progress === 'number' && typeof state === 'string'
      ? [
          {
            hash,
            name: typeof name === 'string' ? name : hash,
            tags: typeof tags === 'string' ? tags : '',
            progress,
            state,
            ...(typeof dlspeed === 'number' && { dlspeed }),
            ...(typeof eta === 'number' && { eta }),
          },
        ]
      : []
  })
}

/** Takes NOTIFY_TAG off `hashes` through the bridge's `post`; rejects when qBittorrent didn't. */
export async function removeNotifyTag(post: Post, hashes: string[]): Promise<void> {
  const response = await post('/api/v2/torrents/removeTags', new URLSearchParams({ hashes: hashes.join('|'), tags: NOTIFY_TAG }))
  if (!response.ok) throw new Error(`qBittorrent answered ${response.status}`)
}
