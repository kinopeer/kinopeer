import { describe, expect, it } from 'vitest'
import { countToField, fieldToCount } from './queue'

describe('countToField and fieldToCount', () => {
  it.each([
    [3, '3'],
    // Set elsewhere: shown as it is.
    [0, '0'],
    [-1, ''],
  ])('shows %i as %j', (count, text) => {
    expect(countToField(count)).toBe(text)
  })

  it.each([
    ['', -1],
    [' 5 ', 5],
    // Every torrent would wait: not a limit to set here.
    ['0', null],
    ['1', 1],
    ['9999', 9999],
    ['10000', null],
    ['2.5', null],
    ['-1', null],
    ['five', null],
  ])('reads %j as %j', (text, count) => {
    expect(fieldToCount(text)).toBe(count)
  })
})
