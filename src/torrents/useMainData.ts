import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { UnauthorizedError, getMainData, unreachable, type Torrent, type Unreachable } from '../api/qbittorrent'
import { freeSpace } from './freeSpace'
import { checkMissingMatches } from './serverMatches'
import { currentOneOffTorrents, loadOneOffTorrents, subscribeOneOffTorrents } from './oneOffTorrents'
import { OFFLINE_POLL_INTERVAL_MS, POLL_INTERVAL_MS } from './pollIntervals'
import { EMPTY_SYNC_STATE, applyMainData, type SyncState } from './sync'
import { noteIncoming } from './useIncoming'
import { withExpected, type Expected, type TorrentRequests } from './torrentRequests'
import { TorrentRequestsContext } from './useTorrentRequests'
import { traceTorrentList } from '../telemetry/tracing'
import { timeoutReason } from '../logic/withTimeout'

/**
 * A poll that hasn't been answered in this long is given up and counts as a failure, so the screens
 * say qBittorrent isn't answering instead of showing ever older data while the request hangs. Five
 * intervals: a full answer for thousands of torrents from a small home server over Wi-Fi takes a
 * second or two, and by 10 s the data shown is already 12 s old, which is worth saying.
 */
export const POLL_TIMEOUT_MS = 10_000

export interface MainDataSnapshot {
  /** Null until the first response arrives. */
  data: SyncState | null
  /** The last request failed; `data` holds the last known state. */
  offline: boolean
  /** Who didn't answer it while `offline`: Kinopeer's server or qBittorrent (`unreachable`). Unset: qBittorrent. */
  unreachable?: Unreachable
  /** When `data` last arrived (ms since epoch), or null before the first response. */
  updatedAt: number | null
  /** When the request that brought `data` was sent: what happened before that is in `data`. */
  requestedAt: number | null
}

/** What the poll is doing, apart from the data, so what shows it renders without the screens. */
export interface PollState {
  /** A request is waiting for qBittorrent's answer. */
  inFlight: boolean
  /** The last request failed. */
  offline: boolean
  /** Who didn't answer it, as in MainDataSnapshot. */
  unreachable?: Unreachable
  /** When the last answer arrived (ms since epoch), or null before the first one. */
  updatedAt: number | null
}

/** The poll's state, for a component that subscribes to it on its own. */
export interface PollSource {
  subscribe: (listener: () => void) => () => void
  getPollState: () => PollState
}

export interface MainDataState extends MainDataSnapshot {
  /** Polls right away instead of waiting for the next tick. */
  refresh: () => void
  /** The poll's own state (`PollState`), which changes more often than the data. */
  poll: PollSource
}

/** One poll of /sync/maindata for everyone subscribed to it. */
export interface MainDataStore extends PollSource {
  getSnapshot: () => MainDataSnapshot
  /** Calls `listener` on every change, like `subscribe`, without starting the poll or keeping it on. */
  watch: (listener: () => void) => () => void
  refresh: () => void
  /** Called once if the session expires. */
  setUnauthorizedHandler: (handler: () => void) => void
}

/**
 * Polls /sync/maindata while anyone is subscribed and the page is visible, and right away when the
 * device comes back online. Calls the unauthorized handler once if the session expires, and stops for good.
 * The last state stays when the last subscriber leaves, so the next one starts from it, and the poll
 * keeps its rhythm: started again, it waits for what's left of the interval since its last answer.
 */
export function createMainDataStore(): MainDataStore {
  let onUnauthorized = () => {}
  let snapshot: MainDataSnapshot = { data: null, offline: false, updatedAt: null, requestedAt: null }
  let state = EMPTY_SYNC_STATE
  const listeners = new Set<() => void>()
  const watchers = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | undefined
  // When the next poll is due (ms since epoch) and the wait it was scheduled with, set as an answer
  // settles and cleared as a poll goes out, so a poll started again keeps the rhythm rather than
  // asking at once (#385). Null: nothing to wait for, so the next poll goes out at once.
  let dueAt: number | null = null
  let dueIn = 0
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let inFlight = false
  let pollState: PollState = { inFlight, offline: snapshot.offline, unreachable: snapshot.unreachable, updatedAt: snapshot.updatedAt }
  // Refreshed while a poll was in flight: that request went out before what the caller changed, so
  // poll again as soon as it's answered.
  let refreshed = false
  let unauthorized = false
  // Gives up the poll in flight without counting it as a failure.
  let dropInFlight = () => {}

  // The data's snapshot and the poll's state are separate objects, so a request going out renders
  // only what shows the poll, not every screen that reads the data. Called only when a request goes
  // out or settles, so the poll's state is new every time.
  const update = (changes: Partial<MainDataSnapshot>) => {
    if (Object.keys(changes).length > 0) snapshot = { ...snapshot, ...changes }
    pollState = { inFlight, offline: snapshot.offline, unreachable: snapshot.unreachable, updatedAt: snapshot.updatedAt }
    listeners.forEach((listener) => listener())
    watchers.forEach((watcher) => watcher())
  }

  const schedule = (delay: number) => {
    clearTimeout(timer)
    if (!running) return
    dueAt = Date.now() + delay
    dueIn = delay
    if (!document.hidden) timer = setTimeout(() => void poll(), delay)
  }

  const poll = async () => {
    if (inFlight || !running) return
    inFlight = true
    refreshed = false
    dueAt = null
    clearTimeout(timer)
    update({})
    const controller = new AbortController()
    // A timeout, so tracing reads it as one, not as a drop (#754).
    const timeout = setTimeout(() => controller.abort(timeoutReason()), POLL_TIMEOUT_MS)
    let dropped = false
    dropInFlight = () => {
      dropped = true
      controller.abort()
    }
    let delay = POLL_INTERVAL_MS
    let answered = false
    let changes: Partial<MainDataSnapshot>
    try {
      const requestedAt = Date.now()
      state = applyMainData(state, await getMainData(state.rid, controller.signal))
      answered = true
      // Speed metrics (#646): the page's first list of torrents, timed from the page's start.
      traceTorrentList()
      // No server checks which torrents qBittorrent no longer has for the WebUI build's matches.
      if (__WEBUI__) checkMissingMatches(state.torrents)
      noteIncoming(state.server)
      changes = { data: state, updatedAt: Date.now(), requestedAt, offline: false, unreachable: undefined }
    } catch (error) {
      if (running && error instanceof UnauthorizedError) {
        unauthorized = true
        stop()
        onUnauthorized()
        return
      }
      // Dropped: not qBittorrent's failure, so the screens keep what they showed.
      changes = dropped ? {} : { offline: true, unreachable: unreachable(error) }
      delay = OFFLINE_POLL_INTERVAL_MS
    } finally {
      clearTimeout(timeout)
      dropInFlight = () => {}
      inFlight = false
    }
    // Stopped meanwhile: the answer is dropped, and only the poll's state says nothing is in flight.
    update(running ? changes : {})
    schedule(refreshed ? 0 : delay)
    // A poll that brought no answer leaves nothing to wait for, so a poll started again goes out at
    // once: one dropped, or one that failed, since the device may come back online while nothing
    // uses the poll and so nothing listens for it.
    if (!answered) dueAt = null
  }

  // A poll in flight may hang until its timeout, so it's given up and sent again, at once, rather
  // than waited for (10 s, then the offline interval).
  const pollNow = () => {
    if (!inFlight) return void poll()
    refreshed = true
    dropInFlight()
  }
  // A hidden page drops its poll too: the timeout would mark it offline while nobody looks, and the
  // banner and the reconnected toast would flash on return. It polls again when it's back.
  const onVisibilityChange = () => {
    if (document.hidden) {
      clearTimeout(timer)
      dropInFlight()
    } else pollNow()
  }
  const onOnline = () => {
    if (!document.hidden) pollNow()
  }

  const start = () => {
    if (running || unauthorized) return
    running = true
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('online', onOnline)
    // The data a screen coming back shows is at most an interval old, and the poll's ring says how old.
    // Never longer than the wait it was due after, should the clock have been set back meanwhile.
    if (dueAt === null) void poll()
    else schedule(Math.min(dueIn, Math.max(0, dueAt - Date.now())))
  }

  function stop() {
    running = false
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('online', onOnline)
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      clearTimeout(idleTimer)
      start()
      return () => {
        listeners.delete(listener)
        // A screen that replaces another subscribes right after the old one leaves: keep polling.
        if (listeners.size === 0) idleTimer = setTimeout(() => listeners.size === 0 && stop(), 0)
      }
    },
    getSnapshot: () => snapshot,
    watch(watcher) {
      watchers.add(watcher)
      return () => watchers.delete(watcher)
    },
    getPollState: () => pollState,
    refresh: () => {
      if (inFlight) refreshed = true
      else if (running) void poll()
      // Asked for while nothing uses the poll: the next start polls at once rather than waiting.
      else dueAt = null
    },
    setUnauthorizedHandler: (handler) => {
      onUnauthorized = handler
    },
  }
}

/** The app's shared poll, provided by `MainDataProvider`. */
export const MainDataContext = createContext<MainDataStore | null>(null)

const NOTHING_EXPECTED: Expected = new Map()
const noRequests = () => () => {}
const nothingExpected = () => NOTHING_EXPECTED

/** The provider's store, or outside a provider the caller's own, with `onUnauthorized` if it has one. */
function useStore(onUnauthorized?: () => void): MainDataStore {
  const shared = useContext(MainDataContext)
  const [own] = useState(() => (shared ? null : createMainDataStore()))
  useEffect(() => {
    if (own && onUnauthorized) own.setUnauthorizedHandler(onUnauthorized)
  }, [own, onUnauthorized])
  return shared ?? own!
}

/**
 * qBittorrent's torrents and server state. Inside `MainDataProvider` every caller shares its poll
 * (and the provider's `onUnauthorized` applies); elsewhere, as in tests, the caller polls on its own.
 * Under a `TorrentRequestsProvider` a torrent shows the state a request gave it (paused, resumed)
 * from when qBittorrent took it until a poll sent after that has it.
 */
export function useMainData(onUnauthorized?: () => void): MainDataState {
  const requests = useContext(TorrentRequestsContext)
  const expected = useSyncExternalStore(requests?.subscribe ?? noRequests, requests?.getExpected ?? nothingExpected)
  const store = useStore(onUnauthorized)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return useMemo(
    () => ({
      ...snapshot,
      data: withExpected(snapshot.data, snapshot.requestedAt, expected),
      refresh: store.refresh,
      poll: store,
    }),
    [snapshot, expected, store],
  )
}

/**
 * What a screen makes of qBittorrent's torrents without starting the poll, for one that shows what's
 * in downloads only in passing (#460): `select` over the shared poll's last data, kept current while
 * a screen that polls is open and shown with what the torrent requests expect, as `useMainData`
 * shows it; else, while the poll has none on this page and isn't asking, one `torrents/info` for the
 * page (`oneOffTorrents.ts`); undefined until either has them. `select` runs inside the
 * subscription, and while `same` holds for what it gives, the caller gets the value it had and
 * doesn't render: a poll that changes nothing it shows renders nothing. Pass a stable `select`
 * (`useCallback`); a new one is a new subscription, which selects afresh.
 */
export function useLastTorrents<T>(select: (torrents: Torrent[] | undefined) => T, same: (a: T, b: T) => boolean = Object.is): T {
  const store = useContext(MainDataContext)
  const requests = useContext(TorrentRequestsContext)
  const source = useMemo(() => lastTorrentsSource(store, requests, select, same), [store, requests, select, same])
  useEffect(() => {
    const check = () => {
      if (!store?.getPollState().inFlight && !store?.getSnapshot().data) loadOneOffTorrents()
    }
    let cancelled = false
    // After the commit's other effects, where a screen beside this one (the sidebar) starts the poll.
    queueMicrotask(() => {
      if (!cancelled) check()
    })
    // Again as the poll settles: one in flight as the last screen that polled left is dropped
    // unanswered, the store having stopped, and one that failed brought nothing either.
    const unwatch = store?.watch(check)
    return () => {
      cancelled = true
      unwatch?.()
    }
  }, [store])
  return useSyncExternalStore(source.subscribe, source.getSnapshot)
}

/** `useLastTorrents`' subscription: selects again only when its inputs change, and keeps a value that's the same. */
function lastTorrentsSource<T>(
  store: MainDataStore | null,
  requests: TorrentRequests | null,
  select: (torrents: Torrent[] | undefined) => T,
  same: (a: T, b: T) => boolean,
) {
  let inputs: readonly unknown[] | undefined
  let value: T
  return {
    subscribe(listener: () => void) {
      const stops = [store?.watch(listener), requests?.subscribe(listener), subscribeOneOffTorrents(listener)]
      return () => stops.forEach((stop) => stop?.())
    },
    getSnapshot(): T {
      const snapshot = store?.getSnapshot()
      const expected = requests?.getExpected() ?? NOTHING_EXPECTED
      const oneOff = currentOneOffTorrents()
      const next = [snapshot?.data, snapshot?.requestedAt, expected, oneOff]
      if (inputs && next.every((input, index) => input === inputs![index])) return value
      const data = withExpected(snapshot?.data ?? null, snapshot?.requestedAt ?? null, expected)
      const selected = select(data ? Object.values(data.torrents) : oneOff)
      if (!inputs || !same(value, selected)) value = selected
      inputs = next
      return value
    },
  }
}

/**
 * qBittorrent's free space (`freeSpace`), through the same poll as `useMainData` but rendering only
 * when it changes, not on every poll, for a screen that needs nothing else from it.
 */
export function useFreeSpace(): number | undefined {
  const store = useStore()
  return useSyncExternalStore(store.subscribe, () => freeSpace(store.getSnapshot().data?.server.free_space_on_disk))
}
