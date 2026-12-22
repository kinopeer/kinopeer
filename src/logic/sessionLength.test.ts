import { describe, expect, it } from 'vitest'
import { sessionChoice, sessionLength } from './sessionLength'

describe('sessionChoice', () => {
  it.each([
    [3600, 'hour'],
    [86_400, 'day'],
    [604_800, 'week'],
    [2_592_000, 'month'],
  ])('names %i seconds %s', (seconds, choice) => {
    expect(sessionChoice(seconds)).toBe(choice)
  })

  it.each([7200, 0, -1, 31_536_000])('names no choice for %i seconds', (seconds) => {
    expect(sessionChoice(seconds)).toBeUndefined()
  })
})

describe('sessionLength', () => {
  it.each([
    [1_209_600, { unit: 'week', count: 2 }],
    [172_800, { unit: 'day', count: 2 }],
    [7200, { unit: 'hour', count: 2 }],
    [5400, { unit: 'minute', count: 90 }],
  ])('words %i seconds in their largest whole unit', (seconds, length) => {
    expect(sessionLength(seconds)).toEqual(length)
  })

  it('keeps seconds that make no whole minute', () => {
    expect(sessionLength(90)).toEqual({ unit: 'second', count: 90 })
  })

  it.each([0, -1])('reads %i as no limit, as qBittorrent does', (seconds) => {
    expect(sessionLength(seconds)).toBe('unlimited')
  })
})
