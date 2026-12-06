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
    },
  },
  heartbeat: {
    description: "Once a day per install, by Kinopeer's server, or in the Alternative WebUI by the page: how many installs are active and how they're set up",
    properties: {
      install_method: { rule: { kind: 'enum', values: INSTALL_METHODS }, description: 'How Kinopeer was installed, as its package says' },
      qbittorrent_version: { rule: { kind: 'version' }, description: "qBittorrent's version" },
      prowlarr_version: { rule: { kind: 'version' }, description: "Prowlarr's version" },
      indexers: { rule: { kind: 'enum', values: INDEXER_BUCKETS }, description: 'How many indexers Prowlarr has enabled, as a range' },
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
