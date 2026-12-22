import { describe, expect, it } from 'vitest'
import { countToField, fieldToCount, fieldToMinutes, fieldToRatio, minutesToField, ratioToField } from './queue'

describe('countToField and fieldToCount', () => {
  it.each([
    [3, '3'],
    [0, '0'],
    [-1, ''],
  ])('shows %i as %j', (count, text) => {
    expect(countToField(count)).toBe(text)
  })

  it.each([
    ['', -1],
    [' 5 ', 5],
    ['0', 0],
    ['9999', 9999],
    ['10000', null],
    ['2.5', null],
    ['-1', null],
    ['five', null],
  ])('reads %j as %j', (text, count) => {
    expect(fieldToCount(text)).toBe(count)
  })
})

describe('ratioToField and fieldToRatio', () => {
  it.each([
    [2, 'en', '2'],
    [1.5, 'ru', '1,5'],
    [1.234, 'en', '1.23'],
    // Set elsewhere: shown as it is.
    [0, 'en', '0'],
    // No thousands separator, which the field wouldn't take back.
    [9998, 'en', '9998'],
    [-1, 'en', ''],
  ])('shows %d in %s as %j', (ratio, language, text) => {
    expect(ratioToField(ratio, language)).toBe(text)
  })

  it.each([
    ['', -1],
    ['2', 2],
    ['1,5', 1.5],
    [' 2 ', 2],
    ['x2', null],
    ['2x', null],
    ['.5', 0.5],
    ['1.234', 1.23],
    ['9998', 9998],
    ['9999', null],
    // Not a limit on either version: 4.6 never stops at 0, 5.3 at once.
    ['0', null],
    // Rounded to 0: still no limit to set.
    ['0.004', null],
    ['0.005', 0.01],
    ['1/2', null],
  ])('reads %j as %j', (text, ratio) => {
    expect(fieldToRatio(text)).toBe(ratio)
  })
})

describe('minutesToField and fieldToMinutes', () => {
  it.each([
    [60, 'en', '1'],
    [90, 'ru', '1,5'],
    [100, 'en', '1.67'],
    [0, 'en', '0'],
    [525_600, 'en', '8760'],
    [-1, 'en', ''],
  ])('shows %i minutes in %s as %j hours', (minutes, language, text) => {
    expect(minutesToField(minutes, language)).toBe(text)
  })

  it.each([
    ['', -1],
    ['24', 1440],
    ['1,5', 90],
    [' 24 ', 1440],
    ['a', null],
    ['0.02', 1],
    ['8760', 525_600],
    ['8761', null],
    // Under a minute: no limit qBittorrent keeps.
    ['0', null],
    ['0.001', null],
    ['a day', null],
  ])('reads %j hours as %j minutes', (text, minutes) => {
    expect(fieldToMinutes(text)).toBe(minutes)
  })
})
