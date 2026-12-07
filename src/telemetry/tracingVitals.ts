import type { VitalsEntries } from '../logic/tracingMeasurements'

/**
 * The browser's performance entries the Web Vitals of a traced screen are worked out from (#646):
 * each layout shift, each interaction's time to its next paint and each largest paint, in
 * milliseconds since the epoch.
 */
export interface Vitals {
  /** What was observed so far, the browser's undelivered entries included. */
  read: () => VitalsEntries
}

/** At most this many of each kind are kept, the newest: a screen reads only its own seconds of them. */
export const MAX_ENTRIES = 300

/** An interaction under this long isn't reported: the lowest the browser takes. */
const INTERACTION_THRESHOLD_MS = 16

type Kind = keyof VitalsEntries

/**
 * Observes the page's layout shifts, interactions and largest paints from the page's start (`buffered`),
 * each kind only where the browser supports it. Nothing goes anywhere from here: the tracer reads it as
 * a traced screen ends.
 */
export function observeVitals(origin = performance.timeOrigin): Vitals {
  const kept: { [K in Kind]?: NonNullable<VitalsEntries[K]>[number][] } = {}
  const observers: [Kind, PerformanceObserver][] = []
  const keep = <K extends Kind>(kind: K, entry: NonNullable<VitalsEntries[K]>[number]) => {
    const list = (kept[kind] ??= []) as NonNullable<VitalsEntries[K]>[number][]
    list.push(entry)
    if (list.length > MAX_ENTRIES) list.shift()
  }
  const take: Record<Kind, (entry: PerformanceEntry) => void> = {
    shifts: (entry) => {
      const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean }
      keep('shifts', { at: origin + shift.startTime, value: shift.value, input: shift.hadRecentInput })
    },
    interactions: (entry) => {
      // Each event of an interaction is reported; only those of one (a key, a tap) count.
      if ((entry as PerformanceEntry & { interactionId?: number }).interactionId) keep('interactions', { at: origin + entry.startTime, duration: entry.duration })
    },
    paints: (entry) => keep('paints', origin + entry.startTime),
  }
  const types: Record<Kind, string> = { shifts: 'layout-shift', interactions: 'event', paints: 'largest-contentful-paint' }
  const supported = typeof PerformanceObserver === 'undefined' ? [] : (PerformanceObserver.supportedEntryTypes ?? [])
  for (const kind of Object.keys(types) as Kind[]) {
    if (!supported.includes(types[kind])) continue
    try {
      const observer = new PerformanceObserver((list) => list.getEntries().forEach(take[kind]))
      observer.observe({ type: types[kind], buffered: true, ...(kind === 'interactions' && { durationThreshold: INTERACTION_THRESHOLD_MS }) } as PerformanceObserverInit)
      observers.push([kind, observer])
      kept[kind] ??= []
    } catch {
      // That kind goes unmeasured.
    }
  }
  return {
    read: () => {
      // The entries the browser has but hasn't delivered yet, such as the paint of the screen's last answer.
      for (const [kind, observer] of observers) observer.takeRecords().forEach(take[kind])
      return { ...kept }
    },
  }
}

