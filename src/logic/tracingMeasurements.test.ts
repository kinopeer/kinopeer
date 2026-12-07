import { describe, expect, it } from 'vitest'
import { SHIFT_GAP_MS, SHIFT_WINDOW_MS, pageLcp, screenCls, screenInp, screenVitals, sentryMeasurements, type Shift } from './tracingMeasurements'

describe('sentryMeasurements', () => {
  it('gives each known measurement with its unit, rounded: milliseconds and bytes whole, CLS to four places', () => {
    expect(sentryMeasurements({ lcp: 1234.56, cls: 0.123456, inp: 88.4, torrent_list: 0, 'memory.rss': 50_000_000.7, 'memory.heap_used': 1.2, 'server.start': 310.5 })).toEqual({
      lcp: { value: 1235, unit: 'millisecond' },
      cls: { value: 0.1235, unit: '' },
      inp: { value: 88, unit: 'millisecond' },
      torrent_list: { value: 0, unit: 'millisecond' },
      'memory.rss': { value: 50_000_001, unit: 'byte' },
      'memory.heap_used': { value: 1, unit: 'byte' },
      'server.start': { value: 311, unit: 'millisecond' },
    })
  })

  it('leaves out a name it doesn’t know, and a value that isn’t a finite number from 0', () => {
    const values = { lcp: Number.NaN, cls: -0.1, inp: Infinity, torrent_list: undefined, title: 5, 'memory.rss': '1' } as unknown as Parameters<typeof sentryMeasurements>[0]
    expect(sentryMeasurements({ ...values, 'server.start': 10 })).toEqual({ 'server.start': { value: 10, unit: 'millisecond' } })
  })

  it('gives none when nothing is left', () => {
    expect(sentryMeasurements(undefined)).toBeUndefined()
    expect(sentryMeasurements({ lcp: undefined })).toBeUndefined()
  })
})

const shift = (at: number, value: number, input = false): Shift => ({ at, value, input })

describe('screenCls', () => {
  it('sums the shifts of one session window, and gives the largest window', () => {
    // Two windows: 0.1 + 0.2 apart by under a second, then a gap of SHIFT_GAP_MS and 0.25 alone.
    const shifts = [shift(1000, 0.1), shift(999 + SHIFT_GAP_MS, 0.2), shift(999 + SHIFT_GAP_MS * 2, 0.25)]
    expect(screenCls(shifts, 0, 10_000)).toBeCloseTo(0.3)
    // A gap of SHIFT_GAP_MS itself starts a new window.
    expect(screenCls([shift(1000, 0.1), shift(1000 + SHIFT_GAP_MS, 0.2)], 0, 10_000)).toBeCloseTo(0.2)
  })

  it(`starts a new window ${SHIFT_WINDOW_MS} ms after the window’s first shift, however close the shifts`, () => {
    // The first under a second after the screen's start, so no gap before it starts the window.
    const shifts = Array.from({ length: 12 }, (_, n) => shift(500 + n * 500, 0.1))
    // 0.1 each half second: a window takes the shifts under SHIFT_WINDOW_MS after its first, 500..5000 (10).
    expect(screenCls(shifts, 0, 20_000)).toBeCloseTo(1.0)
  })

  it('counts no shift after input, and none outside the screen’s times', () => {
    const shifts = [shift(500, 0.4), shift(1000, 0.3, true), shift(1200, 0.05), shift(3001, 0.4)]
    expect(screenCls(shifts, 1000, 3000)).toBeCloseTo(0.05)
    expect(screenCls(shifts, 500, 500)).toBeCloseTo(0.4)
  })

  it('is 0 for a screen without shifts', () => {
    expect(screenCls([], 0, 1000)).toBe(0)
  })
})

describe('screenInp', () => {
  it('gives the slowest interaction whose paint came within the screen, the tap that opened it included', () => {
    // The tap that opened the screen came before it started; its paint, the screen's first, after.
    const interactions = [
      { at: 900, duration: 150 },
      { at: 2000, duration: 80 },
      { at: 2900, duration: 200 },
    ]
    expect(screenInp(interactions, 1000, 3000)).toBe(150)
    expect(screenInp(interactions, 1000, 3100)).toBe(200)
  })

  it('leaves out one painted before the screen started or after it ended, and gives none without any', () => {
    expect(screenInp([{ at: 800, duration: 150 }], 1000, 3000)).toBeUndefined()
    expect(screenInp([{ at: 2950, duration: 100 }], 1000, 3000)).toBeUndefined()
    expect(screenInp([], 1000, 3000)).toBeUndefined()
  })

  it('counts an interaction however short', () => {
    expect(screenInp([{ at: 1500, duration: 0 }], 1000, 3000)).toBe(0)
  })

  it('takes the bounds themselves as within', () => {
    expect(screenInp([{ at: 900, duration: 100 }], 1000, 3000)).toBe(100)
    expect(screenInp([{ at: 2900, duration: 100 }], 1000, 3000)).toBe(100)
  })
})

describe('pageLcp', () => {
  it('gives the latest largest paint by the end, from when the page opened', () => {
    expect(pageLcp([1300, 1800, 2500], 1000, 2000)).toBe(800)
    expect(pageLcp([1800, 1300], 1000, 2000)).toBe(800)
  })

  it('takes a paint at the end itself', () => {
    expect(pageLcp([2000], 1000, 2000)).toBe(1000)
  })

  it('gives none without a paint by the end', () => {
    expect(pageLcp([2500], 1000, 2000)).toBeUndefined()
    expect(pageLcp([], 1000, 2000)).toBeUndefined()
  })
})

describe('screenVitals', () => {
  const entries = { shifts: [shift(1500, 0.2)], interactions: [{ at: 1500, duration: 120 }], paints: [1400] }

  it('gives a page load its LCP, CLS and INP within its times', () => {
    expect(screenVitals(entries, { pageload: true, start: 1000, end: 2000 })).toEqual({ cls: 0.2, inp: 120, lcp: 400 })
  })

  it('gives a navigation no LCP, which only the page’s load has', () => {
    expect(screenVitals(entries, { pageload: false, start: 1000, end: 2000 })).toEqual({ cls: 0.2, inp: 120 })
  })

  it('leaves out what the browser doesn’t report, rather than give it as 0', () => {
    expect(screenVitals({ interactions: [] }, { pageload: true, start: 1000, end: 2000 })).toEqual({ inp: undefined })
    expect(screenVitals({}, { pageload: true, start: 1000, end: 2000 })).toEqual({})
  })
})
