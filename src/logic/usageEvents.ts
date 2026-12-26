/**
 * The usage statistics' event contract: every event Kinopeer sends to PostHog, each property it
 * may carry and the values it may take. The capture (`usageCapture.ts`) drops whatever isn't here,
 * README's privacy section lists these fields (`usageFieldsMarkdown`, which a test holds it to), and
 * TypeScript refuses a capture of an event, a property or a named value it doesn't hold (a version is
 * any text to the types, and the capture's filter refuses one that doesn't match `VERSION_PATTERN`),
 * so every new field shows in review.
 *
 * Never here (the red line of the Telemetry milestone): titles, TMDB ids, search queries, release
 * names, torrent hashes, indexer or tracker names, qBittorrent and Prowlarr addresses, file paths,
 * keys, IP addresses. That's why a property takes one of a few named values, a yes or no, or a
 * version number, and never free text or a number: a count goes as a bucket. When unsure whether a
 * field may reveal one of these, it isn't sent.
 *
 * Pure logic the server sends through too: `.ts` paths, and only modules the `Dockerfile` copies.
 */

import { INDEXER_BUCKETS, TORRENT_BUCKETS } from './heartbeat.ts'
import { INSTALL_METHODS } from './installMethod.ts'

/** One of the named values. */
export interface EnumRule {
  readonly kind: 'enum'
  readonly values: readonly string[]
}

/** Yes or no. */
export interface BooleanRule {
  readonly kind: 'boolean'
}

/** A version number as Kinopeer, qBittorrent and Prowlarr write theirs (`VERSION_PATTERN`). */
export interface VersionRule {
  readonly kind: 'version'
}

export type PropertyRule = EnumRule | BooleanRule | VersionRule

export interface PropertySpec {
  readonly rule: PropertyRule
  /** What it says, for README's privacy section. */
  readonly description: string
}

export interface EventSpec {
  /** When it's sent, for README's privacy section. */
  readonly description: string
  readonly properties: Readonly<Record<string, PropertySpec>>
}

/**
 * A version number with up to four parts, a leading `v` (qBittorrent's) and a short build suffix
 * of letters, digits and dots (an edge build's `+abc1234`, a `-beta.1`): nothing longer, so no
 * free text rides in a version.
 */
export const VERSION_PATTERN = /^v?\d{1,6}(\.\d{1,6}){0,3}([-+][0-9A-Za-z.]{1,16})?$/

/**
 * The app's routes as templates, the only form a page's address is sent in: never the address
 * itself, which holds a title's TMDB id, a torrent's hash or a search's query.
 */
export const USAGE_ROUTES = [
  '/',
  '/search',
  '/torrent/:hash',
  '/title/:type/:id',
  '/title/:type/:id/releases',
  '/settings',
] as const

export type UsageRoute = (typeof USAGE_ROUTES)[number]

/** Which build sends it. */
export const USAGE_BUILDS = ['server', 'webui'] as const

export type UsageBuild = (typeof USAGE_BUILDS)[number]

/** How many releases a search listed, as the `releases_listed` event sends it. */
export const RESULT_BUCKETS = ['0', '1-10', '11-50', '51+'] as const

export type ResultBucket = (typeof RESULT_BUCKETS)[number]

export function resultBucket(count: number): ResultBucket {
  if (count <= 0) return '0'
  if (count <= 10) return '1-10'
  if (count <= 50) return '11-50'
  return '51+'
}

/** Where a title page was opened from, as the `title_opened` event sends it (`titleOpened`). */
export const TITLE_FROM = ['search', 'browse', 'downloads', 'related', 'direct', 'other'] as const

export type TitleFrom = (typeof TITLE_FROM)[number]

/** How many torrents a selection in Downloads holds, as the `selection_action` event sends it. */
export const SELECTION_BUCKETS = ['1', '2-5', '6-20', '21+'] as const

export type SelectionBucket = (typeof SELECTION_BUCKETS)[number]

export function selectionBucket(count: number): SelectionBucket {
  if (count <= 1) return '1'
  if (count <= 5) return '2-5'
  if (count <= 20) return '6-20'
  return '21+'
}

// The sorts and the filters' values as the screens have them (`DOWNLOAD_SORTS`, `STATUS_FILTERS`,
// `TYPE_FILTERS`, `SORT_KEYS`, `RESOLUTIONS`, `AUDIO`, `SOURCES`, `MIN_SEEDS`), written out here
// since the server's image has none of those modules; `usageEvents.test.ts` holds them to each other.
const DOWNLOAD_SORT_VALUES = ['priority', 'added', 'name', 'progress', 'status', 'size', 'speed', 'eta'] as const
const RELEASE_SORT_VALUES = ['seeds', 'size', 'date'] as const

/** What every event carries, added by the capture itself. */
export const COMMON_PROPERTIES = {
  version: { rule: { kind: 'version' }, description: "Kinopeer's version" },
  build: { rule: { kind: 'enum', values: USAGE_BUILDS }, description: 'Which build sends it: Kinopeer with its server, or the qBittorrent Alternative WebUI' },
} as const satisfies Record<string, PropertySpec>

export const USAGE_EVENTS = {
  $pageview: {
    description: 'A screen is opened',
    properties: {
      $pathname: { rule: { kind: 'enum', values: USAGE_ROUTES }, description: "The screen's route as a template, such as `/title/:type/:id`, never its address" },
      // The browser's own setup, which only the page knows (#648): the server's heartbeat can't say it.
      language: { rule: { kind: 'enum', values: ['en', 'ru'] }, description: "The interface's language" },
      theme: { rule: { kind: 'enum', values: ['system', 'dark', 'light'] }, description: 'The theme chosen, or following the system' },
      display: { rule: { kind: 'enum', values: ['browser', 'app'] }, description: 'Opened in a browser tab, or as the app installed to the Home Screen or the Dock' },
      layout: { rule: { kind: 'enum', values: ['phone', 'desktop'] }, description: "The layout the screen is counted in: the phone's, or the desktop's in a window at least 1024px wide" },
    },
  },
  heartbeat: {
    description: "Once a day per install, by Kinopeer's server, or in the Alternative WebUI by the page: how many installs are active and how they're set up",
    properties: {
      install_method: { rule: { kind: 'enum', values: INSTALL_METHODS }, description: 'How Kinopeer was installed, as its package says' },
      qbittorrent_version: { rule: { kind: 'version' }, description: "qBittorrent's version" },
      prowlarr_version: { rule: { kind: 'version' }, description: "Prowlarr's version" },
      indexers: { rule: { kind: 'enum', values: INDEXER_BUCKETS }, description: 'How many indexers Prowlarr has enabled, as a range' },
      flaresolverr_proxy: { rule: { kind: 'boolean' }, description: 'Prowlarr has a FlareSolverr proxy' },
      flaresolverr_indexers: { rule: { kind: 'enum', values: INDEXER_BUCKETS }, description: "How many enabled indexers Prowlarr's definitions mark as needing FlareSolverr, as a range (never which)" },
      flaresolverr_untagged: { rule: { kind: 'enum', values: INDEXER_BUCKETS }, description: 'How many of those share no tag with a FlareSolverr proxy, so Prowlarr reaches them without it, as a range' },
      flaresolverr_untagged_on_hold: { rule: { kind: 'enum', values: INDEXER_BUCKETS }, description: 'How many of those untagged ones Prowlarr holds off now after failures, for whatever reason, as a range' },
      torrents: { rule: { kind: 'enum', values: TORRENT_BUCKETS }, description: 'How many torrents qBittorrent has, as a range' },
      own_tmdb_key: { rule: { kind: 'boolean' }, description: "A TMDB key of the user's own is set, not Kinopeer's shared one (never the key)" },
      telegram: { rule: { kind: 'boolean' }, description: 'Telegram notifications are set up, whether or not Telegram still takes them (never the bot or the chat)' },
      push: { rule: { kind: 'boolean' }, description: 'Some device gets push notifications' },
      live_activities: { rule: { kind: 'boolean' }, description: 'Live Activities are set up for an iPhone, whether or not it still takes them' },
      kinopeer_login: { rule: { kind: 'boolean' }, description: "Kinopeer's own login is on" },
      error_reports: { rule: { kind: 'boolean' }, description: 'Error reports are on' },
      start_paused: { rule: { kind: 'boolean' }, description: 'New downloads start stopped' },
      sequential: { rule: { kind: 'boolean' }, description: 'New downloads fetch pieces in order' },
      first_last_pieces: { rule: { kind: 'boolean' }, description: "New downloads fetch each file's first and last pieces first" },
      notify_by_default: { rule: { kind: 'boolean' }, description: 'New downloads tell when they finish' },
      media_names: { rule: { kind: 'boolean' }, description: 'New downloads get their files named for a media server' },
      tmdb_ids: { rule: { kind: 'boolean' }, description: "Naming for a media server adds the title's TMDB id to the folder (never the id)" },
    },
  },
  search_submitted: {
    description: 'A search for titles goes to TMDB, once the typing pauses (never the query)',
    properties: {
      type: { rule: { kind: 'enum', values: ['all', 'movie', 'tv'] }, description: 'The type searched for' },
      with_year: { rule: { kind: 'boolean' }, description: 'A year narrows it (never the year)' },
    },
  },
  title_opened: {
    description: "A title's page or its releases is opened (never the title or its TMDB id)",
    properties: {
      type: { rule: { kind: 'enum', values: ['movie', 'tv'] }, description: 'A movie or a series' },
      from: { rule: { kind: 'enum', values: TITLE_FROM }, description: "The screen it was opened from: Search's results or its suggestions, Downloads or a torrent, another title, another screen, or none (a link, a reload)" },
    },
  },
  releases_listed: {
    description: "A search for a title's releases answers (never the query, a release or an indexer)",
    properties: {
      outcome: {
        rule: { kind: 'enum', values: ['found', 'none', 'setup', 'rejected', 'error', 'unreachable', 'unread'] },
        description: "Releases found, none, Prowlarr not set up, its key refused, Prowlarr failing, Kinopeer's server not answering, or (the Alternative WebUI) Prowlarr's address and key not read from qBittorrent",
      },
      results: { rule: { kind: 'enum', values: RESULT_BUCKETS }, description: 'How many releases, as a range' },
      edited_query: { rule: { kind: 'boolean' }, description: 'Searched by a query the user edited (never the query)' },
    },
  },
  release_added: {
    description: 'Download is pressed in the add sheet and qBittorrent answers (never the release, its hash or its size)',
    properties: {
      outcome: {
        rule: { kind: 'enum', values: ['added', 'added_unnamed', 'already_there', 'refused', 'maybe_there', 'kinopeer_unreachable', 'qbittorrent_failed'] },
        description: "Added; added but its files not named for a media server; qBittorrent has it already; refused, and it doesn't have it or couldn't read the torrent file; refused, and it may have it; Kinopeer's server or qBittorrent not answering",
      },
      source: { rule: { kind: 'enum', values: ['torrent', 'magnet', 'link'] }, description: 'Sent as a .torrent file, a magnet link, or a link qBittorrent fetches' },
      media_names: { rule: { kind: 'boolean' }, description: 'Its files to be named for a media server' },
      notify: { rule: { kind: 'boolean' }, description: 'To tell when it finishes' },
      start_paused: { rule: { kind: 'boolean' }, description: 'To start stopped' },
      files_skipped: { rule: { kind: 'boolean' }, description: 'Some of its files left out' },
    },
  },
  selection_action: {
    description: "Pause, Resume or Delete is pressed for the torrents selected in Downloads (never which)",
    properties: {
      action: { rule: { kind: 'enum', values: ['pause', 'resume', 'delete'] }, description: 'The action pressed' },
      selected: { rule: { kind: 'enum', values: SELECTION_BUCKETS }, description: 'How many torrents are selected, as a range' },
    },
  },
  space_freed: {
    description: "Torrents deleted from the add sheet's Free up space are gone (never which, or how much space)",
    properties: {
      from: { rule: { kind: 'enum', values: ['warning', 'files'] }, description: 'Opened from the warning that space is short, or from the list of files' },
    },
  },
  files_renamed: {
    description: "A torrent's files are named for a media server, or given back their names, from its More menu, and qBittorrent answers (never the torrent or a name)",
    properties: {
      mode: { rule: { kind: 'enum', values: ['name', 'restore'] }, description: 'Named for a media server, or given back the names the torrent came with' },
      type: { rule: { kind: 'enum', values: ['movie', 'tv'] }, description: 'A movie or a series' },
      outcome: { rule: { kind: 'enum', values: ['renamed', 'failed'] }, description: 'qBittorrent took every rename, or not' },
    },
  },
  notifications_set_up: {
    description: 'A way to tell when a download finishes is set up in Settings, or set up again for another chat or device (never the bot, the chat, the device or a key)',
    properties: {
      channel: { rule: { kind: 'enum', values: ['telegram', 'push', 'live_activities'] }, description: "Telegram (a chat chosen), this device's push notifications, or Live Activities" },
    },
  },
  downloads_sorted: {
    description: 'A sort or its direction is picked in Downloads',
    properties: {
      sort: { rule: { kind: 'enum', values: DOWNLOAD_SORT_VALUES }, description: 'What the downloads are sorted by' },
      descending: { rule: { kind: 'boolean' }, description: 'Sorted in descending order' },
    },
  },
  downloads_filtered: {
    description: 'A status or a type is picked in Downloads, each picked on its own (never what the name filter has)',
    properties: {
      status: { rule: { kind: 'enum', values: ['all', 'downloading', 'seeding', 'paused', 'completed', 'error'] }, description: 'The status picked' },
      type: { rule: { kind: 'enum', values: ['all', 'movie', 'tv'] }, description: 'The type picked: all, movies or series' },
    },
  },
  releases_sorted: {
    description: "A sort or its direction is picked for a title's releases",
    properties: {
      sort: { rule: { kind: 'enum', values: RELEASE_SORT_VALUES }, description: 'What the releases are sorted by' },
      descending: { rule: { kind: 'boolean' }, description: 'Sorted in descending order' },
    },
  },
  releases_filtered: {
    description: "A filter value is picked or cleared for a title's releases, each on its own (never an indexer's name)",
    properties: {
      resolution: { rule: { kind: 'enum', values: ['2160p', '1080p', '720p', 'SD', 'none'] }, description: 'The resolution, `none` for not stated' },
      audio: { rule: { kind: 'enum', values: ['dub', 'mvo', 'avo2', 'avo1', 'orig', 'none', 'subs'] }, description: 'The voice-over (dubbing, multi-voice, two or one voice, the original), `none` for not stated, or subtitles' },
      source: { rule: { kind: 'enum', values: ['REMUX', 'BluRay', 'BDRip', 'WEB-DL', 'WEBRip', 'HDRip', 'HDTV', 'DVD', 'CAM', 'none'] }, description: 'The source, `none` for not stated' },
      indexer: { rule: { kind: 'boolean' }, description: 'An indexer, never which' },
      picked: { rule: { kind: 'boolean' }, description: 'With a resolution, a voice-over, a source or an indexer: picked, or cleared' },
      min_seeds: { rule: { kind: 'enum', values: ['0', '10', '50', '100'] }, description: 'The minimum of seeds picked, `0` for any' },
    },
  },
} as const satisfies Record<string, EventSpec>

export type UsageEventName = keyof typeof USAGE_EVENTS

type ValueOf<R> = R extends { readonly kind: 'enum'; readonly values: readonly (infer V)[] }
  ? V
  : R extends { readonly kind: 'boolean' }
    ? boolean
    : string

/** The properties a capture of `E` may pass, each with the values its rule allows. */
export type UsageProperties<E extends UsageEventName> = {
  [P in keyof (typeof USAGE_EVENTS)[E]['properties']]?: (typeof USAGE_EVENTS)[E]['properties'][P] extends { readonly rule: infer R } ? ValueOf<R> : never
}

/** Whether `value` is one `rule` allows. */
export function allows(rule: PropertyRule, value: unknown): boolean {
  switch (rule.kind) {
    case 'enum':
      return typeof value === 'string' && rule.values.includes(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'version':
      return typeof value === 'string' && VERSION_PATTERN.test(value)
  }
}

export function isUsageEvent(name: string): name is UsageEventName {
  return Object.hasOwn(USAGE_EVENTS, name)
}

/**
 * The properties of `properties` the contract allows for `event`, each with a value its rule
 * allows; the rest are dropped. Null for an event the contract doesn't name.
 */
export function allowedProperties(event: string, properties: Readonly<Record<string, unknown>>): Record<string, string | boolean> | null {
  if (!isUsageEvent(event)) return null
  return kept(USAGE_EVENTS[event].properties, properties)
}

/** The properties every event carries (`COMMON_PROPERTIES`) of `values`, each only with a value its rule allows. */
export function allowedCommonProperties(values: Readonly<Record<string, unknown>>): Record<string, string | boolean> {
  return kept(COMMON_PROPERTIES, values)
}

function kept(specs: Readonly<Record<string, PropertySpec>>, properties: Readonly<Record<string, unknown>>): Record<string, string | boolean> {
  const allowed: Record<string, string | boolean> = {}
  for (const [name, value] of Object.entries(properties)) {
    const spec = Object.hasOwn(specs, name) ? specs[name] : undefined
    if (spec && allows(spec.rule, value)) allowed[name] = value as string | boolean
  }
  return allowed
}

/**
 * The template of the route `pathname` is on, or null when it's none of the app's: a `:name`
 * segment stands for any one segment.
 */
export function routeTemplate(pathname: string): UsageRoute | null {
  const segments = pathname.split('/').filter(Boolean)
  return (
    USAGE_ROUTES.find((route) => {
      const parts = route.split('/').filter(Boolean)
      return parts.length === segments.length && parts.every((part, i) => part.startsWith(':') || part === segments[i])
    }) ?? null
  )
}

/**
 * A screen the app showed: its path, whether Search had a query there, and for a torrent opened over
 * a page (`page`), that page's path, the title showing under it.
 */
export interface UsageLocation {
  readonly pathname: string
  readonly searched: boolean
  readonly page?: string
}

/** The title a path is on (its page or its releases), or null for any other screen. */
function titleOf(pathname: string): { type: 'movie' | 'tv'; id: string } | null {
  const template = routeTemplate(pathname)
  if (template !== '/title/:type/:id' && template !== '/title/:type/:id/releases') return null
  const [, type, id] = pathname.split('/').filter(Boolean)
  return type === 'movie' || type === 'tv' ? { type, id } : null
}

function openedFrom(previous: UsageLocation | null): TitleFrom {
  if (!previous) return 'direct'
  switch (routeTemplate(previous.pathname)) {
    case '/search':
      return previous.searched ? 'search' : 'browse'
    case '/':
    case '/torrent/:hash':
      return 'downloads'
    case '/title/:type/:id':
    case '/title/:type/:id/releases':
      return 'related'
    default:
      return 'other'
  }
}

/**
 * The `title_opened` event's properties when the app goes from `previous` (null: the first screen
 * shown, a link or a reload) to a screen showing `pathname`'s page, or null when that opens no
 * title: another screen, or the same title showing again (its page and releases, either way, or
 * the page under a torrent opened over it). Where from is the screen itself, a torrent's for one
 * opened over a page. The id is read only to tell titles apart.
 */
export function titleOpened(previous: UsageLocation | null, pathname: string): UsageProperties<'title_opened'> | null {
  const title = titleOf(pathname)
  if (!title) return null
  const before = previous && titleOf(previous.page ?? previous.pathname)
  if (before && before.type === title.type && before.id === title.id) return null
  return { type: title.type, from: openedFrom(previous) }
}

function ruleText(rule: PropertyRule): string {
  switch (rule.kind) {
    case 'enum':
      return rule.values.map((value) => `\`${value}\``).join(', ')
    case 'boolean':
      return 'yes or no'
    case 'version':
      return 'a version number'
  }
}

function propertyRows(properties: Readonly<Record<string, PropertySpec>>): string[] {
  return Object.entries(properties).map(([name, spec]) => `| \`${name}\` | ${spec.description} | ${ruleText(spec.rule)} |`)
}

/**
 * The contract as README's privacy section lists it: the fields every event carries, then each
 * event with its own. A test checks README holds exactly this between its markers.
 */
export function usageFieldsMarkdown(): string {
  const header = ['| Field | What it says | Values |', '| --- | --- | --- |']
  const intro =
    "Every event carries the install ID (where none could be kept, a random ID for the visit or the server's run, kept nowhere), the time it happened, PostHog's `$process_person_profile: false`, which keeps no profile of whoever sent it, and:"
  const sections = [[intro, '', ...header, ...propertyRows(COMMON_PROPERTIES)].join('\n')]
  for (const [name, spec] of Object.entries(USAGE_EVENTS) as [string, EventSpec][]) {
    sections.push([`\`${name}\`: ${spec.description}.`, '', ...header, ...propertyRows(spec.properties)].join('\n'))
  }
  return sections.join('\n\n')
}
