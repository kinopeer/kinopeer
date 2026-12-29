import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { SettingsError, saveDownloadDefaults, type DownloadDefaults } from '../api/settings'
import { getSharedServerSettings } from '../api/sharedAnswers'
import { tmdbLanguage } from '../api/tmdb'
import {
  DEFAULT_SORT,
  NO_REMEMBERED_FILTERS,
  knownReleaseFilters,
  knownReleaseSort,
  type RememberedFilters,
  type Sort,
} from '../releases/filterReleases'
import { retryAsConnected } from '../logic/connected'
import { DEFAULT_FREE_UP_ORDER, knownFreeUpOrder, type FreeUpSort } from '../torrents/freeUpSpace'
import { knownOrder, type DownloadSort } from '../torrents/sort'

/**
 * Preferences from the Settings screen, kept in this browser. The download defaults (categories,
 * start paused, sequential, first and last pieces first) are also kept on the Kinopeer server, so
 * every device has the same: the server's win when they load, and changes go to both. Without the
 * server they stay in this browser only. Connection settings live on the server alone. In the WebUI
 * build qBittorrent keeps what the server would (src/api/settings/webui.ts).
 */
export interface Settings {
  /** qBittorrent category for new movie downloads; undefined picks one named like "Movies". */
  movieCategory?: string
  /** The same for series ("TV Shows", "Сериалы"). */
  tvCategory?: string
  /** New downloads start stopped. */
  startPaused: boolean
  /** New downloads fetch pieces in order. */
  sequential: boolean
  /** New downloads fetch the start and end of each file first (with sequential, a player can open it early). */
  firstLastPieces: boolean
  /** New downloads tell when they finish, while a channel is set up; off, as most downloads need no message. */
  notify: boolean
  /** New movie downloads get their files named for a media server; off, as most people have none. */
  mediaNames: boolean
  /** Naming for a media server adds the title's TMDB id to its folder (`{tmdb-ID}`); off, keeping the names people read. */
  tmdbIds: boolean
  /** Language of titles and overviews from TMDB; 'app' follows the interface language. */
  tmdbLanguage: 'app' | 'en-US' | 'ru-RU'
  /** How the downloads list is shown on a phone or tablet. */
  downloadsView: 'list' | 'grid'
  /** The same on desktop, kept apart because the layouts differ: a table or a wider grid. */
  downloadsDesktopView: 'list' | 'grid'
  /** How the downloads list is ordered. */
  downloadsSort: DownloadSort
  /** Its direction; set together with the sort. */
  downloadsSortDescending: boolean
  /** How the torrents to free space from are ordered, apart from the downloads list. */
  freeUpSort: FreeUpSort
  /** Its direction; set together with the sort. */
  freeUpSortDescending: boolean
  /** The release filters picked last, which the next title's search starts from. */
  releaseFilters: RememberedFilters
  /** How releases are ordered. */
  releaseSort: Sort
  /**
   * The offer to set a permanent qBittorrent password (#800) was answered in this browser: set, there
   * or in Settings, or said to be permanent already. Kinopeer can't tell qBittorrent's temporary
   * password from a permanent one, and in the WebUI build qBittorrent's login comes back whenever its
   * session ends, so without this the offer would follow every login; Settings offers it after that.
   * An offer only shown doesn't count (#830): after a reload the WebUI build's first setup makes it
   * again, elsewhere the next login typed.
   */
  passwordOfferAnswered: boolean
}

export const SETTINGS_STORAGE_KEY = 'kinopeer.settings'

export const DEFAULT_SETTINGS: Settings = {
  startPaused: false,
  sequential: false,
  firstLastPieces: false,
  notify: false,
  mediaNames: false,
  tmdbIds: false,
  tmdbLanguage: 'app',
  downloadsView: 'list',
  downloadsDesktopView: 'grid',
  downloadsSort: 'priority',
  downloadsSortDescending: false,
  freeUpSort: DEFAULT_FREE_UP_ORDER.key,
  freeUpSortDescending: DEFAULT_FREE_UP_ORDER.descending,
  releaseFilters: NO_REMEMBERED_FILTERS,
  releaseSort: DEFAULT_SORT,
  passwordOfferAnswered: false,
}

type ServerKey = keyof DownloadDefaults

/** The settings the server keeps too: a Record, so a default added to DownloadDefaults fails typecheck until it's here. */
const SERVER_KEY_SET: Record<ServerKey, true> = {
  movieCategory: true,
  tvCategory: true,
  startPaused: true,
  sequential: true,
  firstLastPieces: true,
  notify: true,
  mediaNames: true,
  tmdbIds: true,
}
const SERVER_KEYS = Object.keys(SERVER_KEY_SET) as ServerKey[]

let current: Settings | undefined
// The stored string the settings were last read from or saved as, so another tab's event that brings
// nothing new changes nothing here.
let lastStored: string | null | undefined
const listeners = new Set<() => void>()

function read(): Settings {
  try {
    lastStored = localStorage.getItem(SETTINGS_STORAGE_KEY)
    const stored = JSON.parse(lastStored ?? '{}') as Partial<Settings>
    const order = knownOrder(stored.downloadsSort, stored.downloadsSortDescending)
    const freeUp = knownFreeUpOrder(stored.freeUpSort, stored.freeUpSortDescending)
    return {
      ...DEFAULT_SETTINGS,
      ...stored,
      // Checked here, so a value from another version or a hand edit can't break a screen that reads them.
      downloadsSort: order.key,
      downloadsSortDescending: order.descending,
      freeUpSort: freeUp.key,
      freeUpSortDescending: freeUp.descending,
      releaseFilters: knownReleaseFilters(stored.releaseFilters),
      releaseSort: knownReleaseSort(stored.releaseSort),
    }
  } catch {
    // Unreadable or blocked storage: start from the defaults.
    return DEFAULT_SETTINGS
  }
}

export function getSettings(): Settings {
  current ??= read()
  return current
}

function apply(changes: Partial<Settings>): void {
  current = { ...getSettings(), ...changes }
  const stored = JSON.stringify(current)
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, stored)
    lastStored = stored
  } catch {
    // Not persisted; the change still applies until the page reloads.
  }
  notify()
}

function notify(): void {
  listeners.forEach((listener) => listener())
}

/** The download defaults among `settings`, as the server keeps them (null: pick automatically). */
function serverPart(settings: Partial<Settings>): Partial<DownloadDefaults> {
  const part: Partial<DownloadDefaults> = {}
  for (const key of SERVER_KEYS) {
    if (!(key in settings)) continue
    if (key === 'movieCategory' || key === 'tvCategory') part[key] = settings[key] ?? null
    else part[key] = settings[key] ?? DEFAULT_SETTINGS[key]
  }
  return part
}

// Loading the server's download defaults: once per page, again a minute after a failure.
const RETRY_MS = 60_000
let loaded = false
let loading: Promise<void> | undefined
let failedAt: number | undefined
// Bumped by resetSettings, so a load from before it is ignored.
let generation = 0
// Changed on this page before the server's defaults came, so they don't overwrite them.
const changedBeforeLoaded = new Set<ServerKey>()

/** Saves download defaults on the server. */
function share(defaults: Partial<DownloadDefaults>): void {
  if (Object.keys(defaults).length === 0) return
  // If the server doesn't save them, this browser keeps them until a page load brings the server's.
  saveDownloadDefaults(defaults).catch(() => {})
}

async function load(started: number): Promise<void> {
  let saved: Partial<DownloadDefaults> | undefined
  try {
    saved = (await getSharedServerSettings()).downloads ?? {}
  } catch {
    // No server, or it didn't answer: this browser's defaults apply.
  }
  if (started !== generation) return
  loading = undefined
  if (saved === undefined) {
    failedAt = Date.now()
    notify()
    return
  }
  loaded = true
  failedAt = undefined

  const local = getSettings()
  const taken: Partial<Settings> = {}
  const missing: Partial<Settings> = {}
  for (const key of SERVER_KEYS) {
    if (changedBeforeLoaded.has(key)) continue
    const value = saved[key]
    if (value !== undefined) Object.assign(taken, { [key]: value ?? undefined })
    else if (local[key] !== DEFAULT_SETTINGS[key]) Object.assign(missing, { [key]: local[key] })
  }
  if (Object.keys(taken).length > 0) apply(taken)
  else notify()
  // In the WebUI build, not said when qBittorrent has no room for them: they still apply here, and
  // the next change the user makes says so.
  share(serverPart(missing))
}

/**
 * Takes the server's download defaults. A default the server doesn't have yet but this browser
 * changed is sent to it, so what was set before the defaults moved to the server isn't lost.
 */
export function loadServerSettings(): void {
  if (loaded || loading || (failedAt !== undefined && Date.now() - failedAt < RETRY_MS)) return
  loading = load(generation)
  notify()
}

retryAsConnected({
  onItsWay: () => loading,
  failed: () => failedAt !== undefined,
  again: () => {
    failedAt = undefined
    loadServerSettings()
  },
})

/** Applies `changes` here; answers the download defaults among them, to be kept for every device. */
function applyChanges(changes: Partial<Settings>): Partial<DownloadDefaults> {
  apply(changes)
  const shared = serverPart(changes)
  if (!loaded) for (const key of Object.keys(shared) as ServerKey[]) changedBeforeLoaded.add(key)
  return shared
}

export function updateSettings(changes: Partial<Settings>): void {
  share(applyChanges(changes))
}

/**
 * What became of download defaults sent to be kept for every device: `store-full` when the WebUI
 * build's qBittorrent had no room for them (src/api/settings/webui.ts), so they're saved in this
 * browser alone, and a reload brings back the value qBittorrent keeps, if any (`load`); else
 * undefined, a failure of any other kind kept here as `updateSettings` keeps it.
 */
export type SharedOutcome = 'store-full' | undefined

/**
 * `updateSettings` for the WebUI build's Settings, which says when qBittorrent's store had no room
 * for the defaults: apart, so the server build, which never meets a full store, carries none of it.
 */
export async function updateAndShareSettings(changes: Partial<Settings>): Promise<SharedOutcome> {
  const shared = applyChanges(changes)
  if (Object.keys(shared).length === 0) return undefined
  try {
    await saveDownloadDefaults(shared)
  } catch (error) {
    if (error instanceof SettingsError && error.code === 'store-full') return 'store-full'
  }
  return undefined
}

/**
 * Sets the categories' download defaults that name one of `deleted` back to Automatic, kept for
 * every device as a change in Settings is: once qBittorrent no longer has a category, a default
 * naming it would come back if one of that name were created again. By the server's defaults, so it
 * waits for them while they're on their way (#906): this browser's may name another category.
 */
export async function forgetCategoryDefaults(deleted: string[]): Promise<SharedOutcome> {
  // One that failed for want of the session is sent anew as it connects.
  while (loading) await loading
  const settings = getSettings()
  const changes: Partial<Settings> = {}
  if (settings.movieCategory && deleted.includes(settings.movieCategory)) changes.movieCategory = undefined
  if (settings.tvCategory && deleted.includes(settings.tvCategory)) changes.tvCategory = undefined
  // No change sends nothing.
  if (__WEBUI__) return updateAndShareSettings(changes)
  updateSettings(changes)
  return undefined
}

/** For tests. */
export function resetSettings(): void {
  current = undefined
  lastStored = undefined
  generation += 1
  loaded = false
  loading = undefined
  failedAt = undefined
  changedBeforeLoaded.clear()
  try {
    localStorage.removeItem(SETTINGS_STORAGE_KEY)
  } catch {
    // Nothing to clear.
  }
}

/**
 * Follows the settings another tab saves, or storage cleared there: reads them again, so this tab
 * shows them and its next change doesn't write its old copy over them. Called once at startup;
 * returns a function that stops it.
 */
export function initSettingsSync(): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea !== localStorage) return
    if (event.key !== SETTINGS_STORAGE_KEY && event.key !== null) return
    let stored: string | null
    try {
      stored = localStorage.getItem(SETTINGS_STORAGE_KEY)
    } catch {
      return
    }
    if (stored === lastStored) return
    current = read()
    notify()
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSettings(): [Settings, (changes: Partial<Settings>) => void] {
  useEffect(loadServerSettings, [])
  const settings = useSyncExternalStore(subscribe, getSettings)
  return [settings, useCallback((changes: Partial<Settings>) => updateSettings(changes), [])]
}

/**
 * Whether the server's download defaults aren't on their way: they have come, or failed and this
 * browser's apply. The app may open before either (#906), and what sends something by them waits until
 * then. Beside `useSettings`, which loads them.
 */
export function useServerSettingsSettled(): boolean {
  return useSyncExternalStore(subscribe, () => loading === undefined)
}

/**
 * Whether this browser answered the offer of a permanent password, in this tab or another. Apart from
 * `useSettings`, which loads the server's settings: the app reads this before qBittorrent connects.
 */
export function usePasswordOfferAnswered(): boolean {
  return useSyncExternalStore(subscribe, () => getSettings().passwordOfferAnswered)
}

/** The TMDB language tag to request: the chosen one, or the interface language's. */
export function useTmdbLanguage(): string {
  const { i18n } = useTranslation()
  const [settings] = useSettings()
  return settings.tmdbLanguage === 'app' ? tmdbLanguage(i18n.resolvedLanguage ?? i18n.language) : settings.tmdbLanguage
}
