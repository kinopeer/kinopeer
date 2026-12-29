// Requests shared by key across the page: callers that ask for the same key while one request is on
// its way get its answer, and later callers get that answer while it's as fresh as they ask for.
// `useRequest` reads it with its `freshFor` option, and code outside React (the settings' load) calls
// it directly. Only answers are kept: a failure is for the callers that waited for it, and the next
// one asks again.

/** What a caller asks of a shared request. */
export interface ShareOptions {
  /** How old an answer, in ms, the caller takes instead of asking again; 0 takes only one on its way. */
  freshFor: number
  /** Gives up waiting; the request itself is cancelled once no one else waits for it. */
  signal?: AbortSignal
  /** Sends a new request whatever is kept or on its way, as a retry does; its answer replaces the kept one. */
  renew?: boolean
}

/** How a request's answer is kept. */
export interface KeepOptions<T> {
  /**
   * Whether an answer is whole. One that isn't (a part of it failed) serves those that waited for it and
   * is the key's `last`, but isn't kept as fresh, so the next caller asks again. Without it every answer is.
   */
  whole?: (data: T) => boolean
}

export interface SharedRequests {
  /** The key's answer: one on its way, else a fresh enough kept one, else a new request's. */
  get: <T>(key: string, load: (signal: AbortSignal) => Promise<T>, options: ShareOptions & KeepOptions<T>) => Promise<T>
  /** A kept answer fresh enough for `freshFor`, for a caller that renders it without waiting. */
  peek: <T>(key: string, freshFor: number) => { data: T } | undefined
  /**
   * The key's last answer however old, also while a newer request is on its way, was given up or
   * failed, for a caller that shows it until its own comes (#828).
   */
  last: <T>(key: string) => T | undefined
  /** Calls `listener` after each new last answer of any key, not after `clear`, until the returned call. */
  followLast: (listener: () => void) => () => void
  /**
   * Has the key's last answer learn what another request said of it without answering it whole (a
   * refusal); `change` gives it changed, or undefined to leave it. A kept answer is set anew, as `set`
   * does. While a newer request is on its way, or after it failed, only `last` changes: nothing counts
   * as fresh for it, and the next answer takes its place.
   */
  amend: <T>(key: string, change: (last: T) => T | undefined) => void
  /** Keeps an answer the app got otherwise, such as a save that answers with what it saved, and tells the key's followers. */
  set: <T>(key: string, data: T) => void
  /**
   * Calls `listener` with each answer `set` keeps for the key from now on, so a caller that shows the
   * key's answer follows a save sent from elsewhere (a Settings left and opened again); until the returned call.
   */
  follow: <T>(key: string, listener: (data: T) => void) => () => void
  /** Forgets everything kept and cancels what's on its way (tests); followers stay. */
  clear: () => void
}

/**
 * Whether an answer kept since `settledAt` is fresh at `now` for a caller that takes `freshFor` ms.
 * An answer from the future, the clock having been set back since, isn't: its age can't be told.
 */
export function isFresh(settledAt: number, now: number, freshFor: number): boolean {
  return now >= settledAt && now - settledAt < freshFor
}

interface Entry {
  promise: Promise<unknown>
  controller: AbortController
  /** The callers waiting that can give up and haven't; read only while the request is on its way. */
  waiting: number
  /** Someone waits who can't give up (no signal), which keeps the request going. */
  held?: boolean
  /** When the answer came, while it's kept. */
  settledAt?: number
  data?: unknown
}

export function createSharedRequests(now: () => number = () => Date.now()): SharedRequests {
  const entries = new Map<string, Entry>()
  const answers = new Map<string, unknown>()
  const followers = new Map<string, Set<(data: unknown) => void>>()
  const lastFollowers = new Set<() => void>()

  const remember = (key: string, data: unknown) => {
    answers.set(key, data)
    lastFollowers.forEach((listener) => listener())
  }

  const start = <T>(key: string, load: (signal: AbortSignal) => Promise<T>, whole?: (data: T) => boolean): Entry => {
    const controller = new AbortController()
    const entry: Entry = { promise: Promise.resolve(), controller, waiting: 0 }
    entry.promise = load(controller.signal).then(
      (data) => {
        entry.settledAt = now()
        entry.data = data
        // Not one overtaken by a save's answer or a newer request, which are newer.
        if (entries.get(key) === entry) {
          if (whole?.(data) === false) entries.delete(key)
          remember(key, data)
        }
        return data
      },
      (error: unknown) => {
        // Only answers are kept; a newer request under the key stays.
        if (entries.get(key) === entry) entries.delete(key)
        throw error
      },
    )
    entries.set(key, entry)
    return entry
  }

  /** The caller's wait on an entry, which it gives up with its signal. */
  const wait = <T>(key: string, entry: Entry, signal: AbortSignal | undefined): Promise<T> => {
    if (!signal) {
      entry.held = true
      return entry.promise as Promise<T>
    }
    entry.waiting += 1
    return new Promise<T>((resolve, reject) => {
      const leave = () => {
        reject(signal.reason)
        entry.waiting -= 1
        // The last one waiting for a request on its way cancels it, and the key forgets it.
        if (entry.waiting === 0 && !entry.held && entry.settledAt === undefined) {
          // With the last one's reason, so a request given up for time reads as a timeout (#754).
          entry.controller.abort(signal.reason)
          if (entries.get(key) === entry) entries.delete(key)
        }
      }
      // An abort after the answer only rejects a settled wait, which does nothing.
      signal.addEventListener('abort', leave)
      void entry.promise.then((data) => resolve(data as T), reject)
    })
  }

  const kept = (key: string, freshFor: number): Entry | undefined => {
    const entry = entries.get(key)
    if (entry?.settledAt === undefined) return undefined
    return isFresh(entry.settledAt, now(), freshFor) ? entry : undefined
  }

  const set = (key: string, data: unknown) => {
    remember(key, data)
    entries.set(key, { promise: Promise.resolve(data), controller: new AbortController(), waiting: 0, settledAt: now(), data })
    followers.get(key)?.forEach((listener) => listener(data))
  }

  return {
    get: <T>(key: string, load: (signal: AbortSignal) => Promise<T>, { freshFor, signal, renew = false, whole }: ShareOptions & KeepOptions<T>) => {
      if (signal?.aborted) return Promise.reject(signal.reason)
      const entry = entries.get(key)
      const onItsWay = entry !== undefined && entry.settledAt === undefined
      const reused = renew ? undefined : onItsWay ? entry : kept(key, freshFor)
      return wait<T>(key, reused ?? start(key, load, whole), signal)
    },
    peek: <T>(key: string, freshFor: number) => {
      const entry = kept(key, freshFor)
      return entry ? { data: entry.data as T } : undefined
    },
    last: <T>(key: string) => answers.get(key) as T | undefined,
    followLast: (listener) => {
      lastFollowers.add(listener)
      return () => lastFollowers.delete(listener)
    },
    amend: <T>(key: string, change: (last: T) => T | undefined) => {
      if (!answers.has(key)) return
      const changed = change(answers.get(key) as T)
      if (changed === undefined) return
      if (kept(key, Infinity)) set(key, changed)
      else remember(key, changed)
    },
    set,
    follow: <T>(key: string, listener: (data: T) => void) => {
      const follower = listener as (data: unknown) => void
      followers.set(key, (followers.get(key) ?? new Set()).add(follower))
      // A key is followed while something shows it: one per title opened, say, so an emptied one goes.
      return () => {
        const ofKey = followers.get(key)
        ofKey?.delete(follower)
        if (ofKey?.size === 0) followers.delete(key)
      }
    },
    clear: () => {
      // Followers stay: they're the mounted callers', which leave by themselves.
      // Aborting a settled request's controller does nothing.
      for (const entry of entries.values()) entry.controller.abort()
      entries.clear()
      answers.clear()
    },
  }
}

/** The page's shared requests. */
export const sharedRequests = createSharedRequests()
