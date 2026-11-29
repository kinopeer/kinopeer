import type { NotifyLanguage } from '../src/api/settings/types.ts'
import { isFinished, type NotifyChannel, type NotifyTorrent } from './notifier.ts'
import { notifyText } from './notifyText.ts'
import { NotifyAppUnavailable, notifyAppClient, type ActivityContent, type NotifyAppClient, type NotifyAppDevice, type NotifyAppOptions } from './notifyApp.ts'
import type { SettingsStore, StoredLiveActivity } from './settings.ts'

/** An activity is updated at most this often, and only when what it shows changed. */
export const ACTIVITY_UPDATE_MS = 60_000

/** Notify! keeps at most five Live Activities on a device; more downloads wait for a place. */
export const MAX_ACTIVITIES = 5

/** An activity this close to the end Apple gives it (8 hours) is replaced with a fresh one. */
export const RENEW_BEFORE_MS = 10 * 60_000

/** How long a finished download's activity stays on the Lock Screen, in seconds. */
export const FINISHED_KEEP_S = 30 * 60

/** No start is tried for this long after the device couldn't show one. */
export const DEVICE_RETRY_MS = 10 * 60_000

/** No start is tried for this long after Notify! didn't answer one, unless it asked for longer. */
export const START_RETRY_MS = 2 * 60_000

/** Passes start on a timer that may fire late, so two passes a minute apart may count a little less. */
export const UPDATE_SLACK_MS = 5_000

/** The SF Symbol a download's activity shows. */
export const ACTIVITY_SYMBOL = 'arrow.down.circle.fill'

/** The accent's teal (`--accent` in the dark theme, tokens.json's `color.accent`), Notify! taking a hex of its own. */
export const ACTIVITY_TINT = '#2CC5CC' // a raw value: Notify! draws it, not our CSS

/** qBittorrent's ETA when it can't estimate one (100 days), as the app's `ETA_INFINITY`. */
const ETA_INFINITY = 8_640_000

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/** Bytes per second in the language's style, as the app's `speed` formatter writes it: 4.3 MB/s. */
export function speedText(language: NotifyLanguage, bytesPerSecond: number): string {
  let value = Math.max(0, bytesPerSecond || 0)
  let unit = 0
  while (value >= 1000 && unit < SIZE_UNITS.length - 1) {
    value /= 1000
    unit++
  }
  const digits = unit === 0 || value >= 100 ? 0 : value < 10 && unit >= 3 ? 2 : 1
  const number = new Intl.NumberFormat(language, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
  return notifyText(language, 'speed', { value: `${number}\u00a0${notifyText(language, SIZE_UNITS[unit])}` })
}

/** Seconds left, as the app's `eta` formatter writes them: 12 min, 1h 5m, 2d 3h; undefined when unknown. */
export function etaText(language: NotifyLanguage, seconds: number): string | undefined {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds >= ETA_INFINITY) return undefined
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60) return notifyText(language, 'etaMinutes', { minutes: String(minutes) })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return notifyText(language, 'etaHours', { hours: String(hours), minutes: String(minutes % 60) })
  return notifyText(language, 'etaDays', { days: String(Math.floor(hours / 24)), hours: String(hours % 24) })
}

/** Downloading but not moving data: queued, or checking its files. Paused and failed ones aren't shown at all. */
const QUEUED = new Set(['queuedDL'])
const CHECKING = new Set(['checkingDL', 'checkingUP', 'checkingResumeData', 'moving'])
/** A download that has stopped, by the user or by an error: its activity ends and comes back when it runs again. */
const STOPPED = new Set(['pausedDL', 'stoppedDL', 'error', 'missingFiles', 'unknown'])

/** Whether an unfinished torrent shows an activity: running, queued or checking, not stopped or failed. */
export function showsActivity(torrent: Pick<NotifyTorrent, 'progress' | 'state'>): boolean {
  return !isFinished(torrent) && !STOPPED.has(torrent.state)
}

/** What a download's activity shows besides its title: its progress, and its speed and time left, or why it isn't moving. */
export function activityContent(torrent: NotifyTorrent, language: NotifyLanguage): ActivityContent {
  const progress = Math.floor(Math.min(1, Math.max(0, torrent.progress)) * 100)
  let body: string
  if (QUEUED.has(torrent.state)) body = notifyText(language, 'activityQueued')
  else if (CHECKING.has(torrent.state)) body = notifyText(language, 'activityChecking')
  else {
    const speed = speedText(language, torrent.dlspeed ?? 0)
    const eta = etaText(language, torrent.eta ?? ETA_INFINITY)
    body = eta ? notifyText(language, 'activityDownloading', { speed, eta }) : speed
  }
  return { body, progress }
}

/** A Live Activity Kinopeer started for a download. */
interface Activity {
  id: string
  /** The device it was started on: an activity outlives the settings it was started with. */
  device: NotifyAppDevice
  /** The language it was started in, which its last state is written in too. */
  language: NotifyLanguage
  expiresAt: number
  /** What it was last sent, to tell a change, and when. */
  shown: string
  shownAt: number
}

export interface LiveActivityChannelConfig {
  store: SettingsStore
  /** The title to name a torrent by in `language` (`finishedTitle`), else undefined. */
  title: (torrent: NotifyTorrent, language: NotifyLanguage) => Promise<string | undefined>
  /** Notify!'s address and how long it may take (tests). */
  notifyApp?: Omit<NotifyAppOptions, 'signal'>
  /** Overridable for tests. */
  client?: NotifyAppClient
  now?: () => number
  log?: (message: string) => void
}

export interface LiveActivityChannel extends NotifyChannel {
  /** The notifier's pass, at its start; the channel's own clock when a caller doesn't say. */
  observe: (torrents: NotifyTorrent[], at?: number) => Promise<void>
  /** Ends every activity it started, as the device is turned off or replaced in Settings, or the server stops. */
  endAll: () => Promise<void>
  /** Lets the downloads' activities start and update at once, as a test that went through shows Notify! and the device take them. */
  liftWait: () => void
}

/** The device as Settings saved it, or undefined when none is. */
const deviceOf = (stored: StoredLiveActivity | undefined): NotifyAppDevice | undefined =>
  stored ? { id: stored.device, token: stored.token } : undefined

const sameDevice = (a: NotifyAppDevice, b: NotifyAppDevice | undefined) => a.id === b?.id && a.token === b.token

/**
 * Live Activities through Notify! (server/notifyApp.ts) on the iPhone saved in Settings: one per
 * download with Notify when finished on, showing its title, progress, speed and time left. The
 * notifier hands it every tagged torrent on each pass (`observe`), so it reads nothing of its own: it
 * starts an activity for a download that runs (five at most, as Notify! keeps), updates it at most
 * once a minute and only when what it shows changed, and ends it when the download stops, loses its
 * tag or goes away. A finished one is `send`: its activity ends showing "Download finished" for
 * FINISHED_KEEP_S. One the user swiped away isn't started again while the download keeps its tag;
 * one near Apple's 8 hours is replaced with a fresh one, as Notify!'s docs advise.
 *
 * What Notify! refused is kept in the settings, as Telegram's is: the token (then nothing is sent until
 * the device is saved again or a test goes through) or the device (starts wait DEVICE_RETRY_MS). A
 * start it didn't answer waits START_RETRY_MS, or the wait it asked for (Apple holding starts back, 429).
 */
export function liveActivityChannel(config: LiveActivityChannelConfig): LiveActivityChannel {
  const client = config.client ?? notifyAppClient
  const now = config.now ?? Date.now
  const log = config.log ?? ((message: string) => console.warn(`[kinopeer] ${message}`))
  const options = config.notifyApp ?? {}
  const activities = new Map<string, Activity>()
  /** Downloads whose activity was swiped away, or refused, while they keep their tag. */
  const dismissed = new Set<string>()
  /** The titles activities are started with, kept while the download is shown. */
  const titles = new Map<string, string>()
  let startsAfter = 0
  /** No update is sent before then: Notify! didn't answer one. */
  let updatesAfter = 0

  /** Keeps what Notify! refused, for the device it was sent to, not for one saved since. */
  const refuse = async (device: NotifyAppDevice, refused: StoredLiveActivity['refused']) => {
    await config.store
      .updateLiveActivity((current) =>
        current && sameDevice(device, deviceOf(current)) && current.refused !== refused ? { ...current, refused } : current,
      )
      .catch(() => log('could not write settings.json; is the data directory writable?'))
  }

  /** Ends an activity, taking it off the Lock Screen; one Notify! doesn't answer stays until Apple ends it. */
  const end = async (activity: Activity, content: ActivityContent = {}, keepForS = 0) => {
    try {
      const result = await client.end(activity.device, activity.id, content, keepForS, options)
      if (result !== 'ended') log(`Notify! refused to end a Live Activity: the ${result}`)
    } catch (error) {
      if (!(error instanceof NotifyAppUnavailable)) throw error
      log('Notify! didn’t answer when ending a Live Activity')
    }
  }

  /** Starts a download's activity; false when Notify! refused the token, so nothing more is sent. */
  const start = async (torrent: NotifyTorrent, stored: StoredLiveActivity, at: number): Promise<boolean> => {
    const device = { id: stored.device, token: stored.token }
    let title = titles.get(torrent.hash)
    if (title === undefined) {
      title = ((await config.title(torrent, stored.language).catch(() => undefined)) ?? torrent.name).slice(0, 120)
      // Never half a character (an emoji's pair cut at the 120th unit), which Notify! may refuse.
      if (/[\uD800-\uDBFF]$/.test(title)) title = title.slice(0, -1)
      titles.set(torrent.hash, title)
    }
    const content = activityContent(torrent, stored.language)
    let started: Awaited<ReturnType<NotifyAppClient['start']>>
    try {
      started = await client.start(device, { title, symbol: ACTIVITY_SYMBOL, tint: ACTIVITY_TINT, ...content }, options)
    } catch (error) {
      if (!(error instanceof NotifyAppUnavailable)) throw error
      startsAfter = at + (error.retryAfterMs ?? START_RETRY_MS)
      log(`Notify! didn’t start a Live Activity; trying again in ${Math.round((startsAfter - at) / 1000)} s`)
      return true
    }
    if (started === 'token' || started === 'device') {
      if (started === 'device') startsAfter = at + DEVICE_RETRY_MS
      log(`Notify! refused a Live Activity: the ${started}`)
      await refuse(device, started)
      return started === 'device'
    }
    const activity = { id: started.activityId, device, language: stored.language, expiresAt: started.expiresAt, shown: JSON.stringify(content), shownAt: at }
    if (sameDevice(device, deviceOf(config.store.current.liveActivity))) {
      activities.set(torrent.hash, activity)
      // Clears a refusal kept for the device; writes nothing when there's none.
      await refuse(device, undefined)
    } else {
      // Turned off or replaced in Settings while it started: it belongs to a device no longer set up.
      await end(activity)
    }
    return true
  }

  /** Sends a download's activity what changed; false when Notify! refused the token, so nothing more is sent. */
  const update = async (torrent: NotifyTorrent, activity: Activity, at: number): Promise<boolean> => {
    const content = activityContent(torrent, activity.language)
    const shown = JSON.stringify(content)
    if (at - activity.shownAt < ACTIVITY_UPDATE_MS - UPDATE_SLACK_MS || shown === activity.shown) return true
    let result: Awaited<ReturnType<NotifyAppClient['update']>>
    try {
      result = await client.update(activity.device, activity.id, content, options)
    } catch (error) {
      if (!(error instanceof NotifyAppUnavailable)) throw error
      // The pass's other updates wait too, so a Notify! that's down costs one wait a pass, not one per
      // download; the next pass sends them, unless Notify! asked for longer.
      updatesAfter = Math.max(updatesAfter, at + (error.retryAfterMs ?? 1))
      return true
    }
    if (result === 'updated') {
      activity.shown = shown
      activity.shownAt = at
      // The device shows them: a refusal kept for it (a Test Notify! refused while five were shown) goes.
      await refuse(activity.device, undefined)
      return true
    }
    activities.delete(torrent.hash)
    if (result === 'token') {
      await refuse(activity.device, 'token')
      return false
    }
    if (result === 'device') {
      // Live Activities turned off for Notify! meanwhile, say: a fresh one once the device can show it.
      // Ended, since a 400 for its content leaves it showing, and counting among the device's five.
      startsAfter = at + DEVICE_RETRY_MS
      await refuse(activity.device, 'device')
      await end(activity)
      return true
    }
    // Swiped away, or ended otherwise: not started again while the download keeps its tag.
    dismissed.add(torrent.hash)
    return true
  }

  const observe = async (torrents: NotifyTorrent[], at = now()) => {
    const stored = config.store.current.liveActivity
    const device = deviceOf(stored)
    const present = new Map(torrents.map((torrent) => [torrent.hash, torrent]))
    for (const hash of [...dismissed, ...titles.keys()]) {
      if (present.has(hash)) continue
      dismissed.delete(hash)
      titles.delete(hash)
    }
    // A finished download's activity is `send`'s to end; one that stopped, lost its tag, went away or
    // was started on a device no longer set up ends now.
    for (const [hash, activity] of activities) {
      const torrent = present.get(hash)
      if (torrent && sameDevice(activity.device, device) && (isFinished(torrent) || showsActivity(torrent))) continue
      activities.delete(hash)
      await end(activity)
    }
    if (!stored || stored.refused === 'token') return

    for (const torrent of torrents) {
      if (!showsActivity(torrent) || dismissed.has(torrent.hash)) continue
      const activity = activities.get(torrent.hash)
      if (activity && at < activity.expiresAt - RENEW_BEFORE_MS) {
        if (at < updatesAfter) continue
        if (!(await update(torrent, activity, at))) return
        continue
      }
      if (at < startsAfter || (!activity && activities.size >= MAX_ACTIVITIES)) continue
      if (activity) {
        activities.delete(torrent.hash)
        await end(activity)
      }
      if (!(await start(torrent, stored, at))) return
    }
  }

  return {
    id: 'Live Activity',
    ready: () => Boolean(config.store.current.liveActivity),
    observe,
    send: async (torrent) => {
      const activity = activities.get(torrent.hash)
      if (!activity) return 'sent'
      // Not answered: thrown, so the notifier ends it again later.
      const finished = { progress: 100, body: notifyText(activity.language, 'pushFinished') }
      const result = await client.end(activity.device, activity.id, finished, FINISHED_KEEP_S, options)
      activities.delete(torrent.hash)
      if (result === 'ended') return 'sent'
      if (result === 'token') await refuse(activity.device, 'token')
      return 'rejected'
    },
    endAll: async () => {
      const ending = [...activities.values()]
      activities.clear()
      dismissed.clear()
      titles.clear()
      startsAfter = 0
      updatesAfter = 0
      // The device saved again with a token Notify! renewed: the old one may no longer be taken.
      const saved = deviceOf(config.store.current.liveActivity)
      await Promise.all(ending.map((activity) => end(saved?.id === activity.device.id ? { ...activity, device: saved } : activity)))
    },
    liftWait: () => {
      startsAfter = 0
      updatesAfter = 0
    },
  }
}
