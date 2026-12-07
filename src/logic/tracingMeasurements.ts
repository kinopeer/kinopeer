/**
 * Speed metrics (#646): the numbers a transaction may carry as Sentry's `measurements`, each by name
 * with its unit, and the Web Vitals of one screen worked out from the browser's performance entries.
 * Pure logic: the tracers hand in plain numbers, and a measurement is only ever a number, never a
 * string, so nothing of what's shown or downloaded can ride in one.
 */

/** Each measurement a transaction may carry and its unit, as Sentry reads them; nothing else goes. */
export const MEASUREMENT_UNITS = {
  /** The page load's Largest Contentful Paint, from when the page opened. */
  lcp: 'millisecond',
  /** The screen's Cumulative Layout Shift, as Sentry has it: no unit. */
  cls: '',
  /** The screen's slowest interaction, from input to the next paint. */
  inp: 'millisecond',
  /** From when the page opened to the first list of torrents the poll answered with. */
  torrent_list: 'millisecond',
  /** A release search, from its start to Prowlarr's answer, when it answered while its screen was traced. */
  search: 'millisecond',
  /** How many indexers that search's releases came from, and how many Prowlarr says failed during it: counts, no names. */
  indexers_with_results: 'none',
  indexers_failed: 'none',
  /** The server's memory as a traced request ends. */
  'memory.rss': 'byte',
  'memory.heap_used': 'byte',
  /** From the server's process starting to its listening, on one traced request Sentry takes. */
  'server.start': 'millisecond',
} as const

export type MeasurementName = keyof typeof MEASUREMENT_UNITS
export type MeasurementValues = Partial<Record<MeasurementName, number | undefined>>
export type SentryMeasurements = Partial<Record<MeasurementName, { value: number; unit: (typeof MEASUREMENT_UNITS)[MeasurementName] }>>

/**
 * The measurements as Sentry takes them: only the names above, each a finite number from 0, rounded
 * (to whole milliseconds and bytes, CLS to four places), or none when no value is left.
 */
export function sentryMeasurements(values: MeasurementValues | undefined): SentryMeasurements | undefined {
  const out: SentryMeasurements = {}
  for (const name of Object.keys(MEASUREMENT_UNITS) as MeasurementName[]) {
    // `Number.isFinite` takes a number only: undefined, a string or NaN is left out.
    const value = values?.[name] as number
    if (!Number.isFinite(value) || value < 0) continue
    const unit = MEASUREMENT_UNITS[name]
    out[name] = { value: unit === '' ? Math.round(value * 10_000) / 10_000 : Math.round(value), unit }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** A layout shift as the browser reports it, its time in milliseconds since the epoch. */
export interface Shift {
  at: number
  value: number
  /** A shift right after the person's input, which Web Vitals doesn't count. */
  input: boolean
}

/** CLS's session windows: a shift this long or longer after the last starts a new window… */
export const SHIFT_GAP_MS = 1000
/** …as does one this long or longer after the window's first, as Web Vitals has it. */
export const SHIFT_WINDOW_MS = 5000

/**
 * A screen's CLS: Web Vitals' rule (the largest session window of shifts without recent input) over
 * the shifts from `from` to `to`, so one screen's shifts don't count toward the next's.
 */
export function screenCls(shifts: readonly Shift[], from: number, to: number): number {
  let largest = 0
  let sum = 0
  // The current window's first shift and its last, none before the first counted.
  let first: number | undefined
  let last = 0
  for (const shift of shifts) {
    if (shift.input || shift.at < from || shift.at > to) continue
    if (first === undefined || shift.at - last >= SHIFT_GAP_MS || shift.at - first >= SHIFT_WINDOW_MS) {
      sum = 0
      first = shift.at
    }
    sum += shift.value
    last = shift.at
    largest = Math.max(largest, sum)
  }
  return largest
}

/** An interaction's event as the browser reports it: when its input came (ms since the epoch) and how long to the next paint. */
export interface Interaction {
  at: number
  duration: number
}

/**
 * A screen's INP: the slowest interaction whose next paint came from `from` to `to`, so the tap that
 * opened the screen counts with it, since its paint is the screen's first. The largest rather than
 * Web Vitals' 98th percentile: a screen until it settles sees a few interactions, not fifty. Undefined
 * with none.
 */
export function screenInp(interactions: readonly Interaction[], from: number, to: number): number | undefined {
  let slowest: number | undefined
  for (const { at, duration } of interactions) {
    const painted = at + duration
    if (painted >= from && painted <= to) slowest = Math.max(slowest ?? duration, duration)
  }
  return slowest
}

/**
 * The page load's LCP: the latest largest paint by `to`, from when the page opened, or undefined with
 * none. The browser reports paints from the page's start, so none comes before `opened`.
 */
export function pageLcp(paints: readonly number[], opened: number, to: number): number | undefined {
  let latest: number | undefined
  for (const at of paints) if (at <= to) latest = Math.max(latest ?? at, at)
  return latest === undefined ? undefined : latest - opened
}

/**
 * The browser's performance entries a screen's Web Vitals come from, as plain numbers. A kind the
 * browser doesn't report (Safari reports no layout shifts) is undefined, so its measurement is left
 * out rather than sent as 0.
 */
export interface VitalsEntries {
  shifts?: readonly Shift[]
  interactions?: readonly Interaction[]
  paints?: readonly number[]
}

/** A screen's Web Vitals from `entries`, within its transaction's times: LCP for a page load only. */
export function screenVitals(entries: VitalsEntries, screen: { pageload: boolean; start: number; end: number }): MeasurementValues {
  const { start, end } = screen
  return {
    ...(entries.shifts && { cls: screenCls(entries.shifts, start, end) }),
    ...(entries.interactions && { inp: screenInp(entries.interactions, start, end) }),
    ...(screen.pageload && entries.paints && { lcp: pageLcp(entries.paints, start, end) }),
  }
}
