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
 * Pure logic the server will send through too (#648): no imports but types, `.ts` paths.
 */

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
    "Every event carries the install ID (where none could be kept, a random ID for the visit, kept nowhere), the time it happened, PostHog's `$process_person_profile: false`, which keeps no profile of whoever sent it, and:"
  const sections = [[intro, '', ...header, ...propertyRows(COMMON_PROPERTIES)].join('\n')]
  for (const [name, spec] of Object.entries(USAGE_EVENTS) as [string, EventSpec][]) {
    sections.push([`\`${name}\`: ${spec.description}.`, '', ...header, ...propertyRows(spec.properties)].join('\n'))
  }
  return sections.join('\n\n')
}
