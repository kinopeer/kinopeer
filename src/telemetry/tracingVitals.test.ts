import { describe, expect, it, vi } from 'vitest'
import { MAX_ENTRIES, observeVitals } from './tracingVitals'

type Entry = Partial<PerformanceEntry> & Record<string, unknown>

/** A fake PerformanceObserver over the types given, whose observers the test hands entries to, delivered or not yet. */
function fakeObserver(supported: string[]) {
  const observers: { type: string; init: PerformanceObserverInit; deliver: (entries: Entry[]) => void; pending: Entry[] }[] = []
  class Fake {
    static supportedEntryTypes = supported
    private own?: (typeof observers)[number]
    private callback: PerformanceObserverCallback
    constructor(callback: PerformanceObserverCallback) {
      this.callback = callback
    }
    observe(init: PerformanceObserverInit) {
      if (init.type === 'event' && supported.includes('throws')) throw new TypeError('no')
      this.own = { type: init.type!, init, pending: [], deliver: (entries) => this.callback({ getEntries: () => entries } as unknown as PerformanceObserverEntryList, this as unknown as PerformanceObserver) }
      observers.push(this.own)
    }
    takeRecords() {
      return this.own!.pending.splice(0)
    }
  }
  vi.stubGlobal('PerformanceObserver', Fake)
  return (type: string) => observers.find((observer) => observer.type === type)!
}

describe('observeVitals', () => {
  it('keeps the shifts, the interactions’ events and the largest paints from the page’s start, in time since the epoch', () => {
    const observer = fakeObserver(['layout-shift', 'event', 'largest-contentful-paint'])
    const vitals = observeVitals(1_000_000)
    expect(observer('layout-shift').init).toMatchObject({ buffered: true })
    expect(observer('event').init).toMatchObject({ buffered: true, durationThreshold: 16 })
    expect(observer('largest-contentful-paint').init).toMatchObject({ buffered: true })
    observer('layout-shift').deliver([{ startTime: 100, value: 0.1, hadRecentInput: false }, { startTime: 200, value: 0.3, hadRecentInput: true }])
    // An event of no interaction (a mouse moving) isn't one.
    observer('event').deliver([{ startTime: 300, duration: 120, interactionId: 7 }, { startTime: 310, duration: 500, interactionId: 0 }])
    observer('largest-contentful-paint').deliver([{ startTime: 400 }])
    expect(vitals.read()).toEqual({
      shifts: [
        { at: 1_000_100, value: 0.1, input: false },
        { at: 1_000_200, value: 0.3, input: true },
      ],
      interactions: [{ at: 1_000_300, duration: 120 }],
      paints: [1_000_400],
    })
  })

  it('takes the entries the browser hasn’t delivered yet as it’s read', () => {
    const observer = fakeObserver(['largest-contentful-paint'])
    const vitals = observeVitals(0)
    observer('largest-contentful-paint').pending.push({ startTime: 900 })
    expect(vitals.read().paints).toEqual([900])
  })

  it('leaves out a kind the browser doesn’t report, or won’t observe, and reports an empty list for one it does', () => {
    fakeObserver(['largest-contentful-paint', 'throws'])
    expect(observeVitals(0).read()).toEqual({ paints: [] })
  })

  it('reports nothing where the browser doesn’t list the types it supports (Safari before 13)', () => {
    vi.stubGlobal('PerformanceObserver', class {})
    expect(observeVitals(0).read()).toEqual({})
  })

  it('reports nothing without PerformanceObserver', () => {
    vi.stubGlobal('PerformanceObserver', undefined)
    expect(observeVitals(0).read()).toEqual({})
  })

  it(`keeps the newest ${MAX_ENTRIES} of a kind`, () => {
    const observer = fakeObserver(['largest-contentful-paint'])
    const vitals = observeVitals(0)
    observer('largest-contentful-paint').deliver(Array.from({ length: MAX_ENTRIES + 2 }, (_, n) => ({ startTime: n })))
    const { paints } = vitals.read()
    expect(paints).toHaveLength(MAX_ENTRIES)
    expect(paints?.[0]).toBe(2)
  })
})
