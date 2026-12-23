import { describe, expect, it } from 'vitest'
import i18n from '../i18n'
import { createFormatters } from '../lib/format'
import { changedLimit, describeLimits, fieldToLimit, globalLimitInMb, globalLimitToField, isUnfinished, limitToField, ownLimits } from './speedLimits'

describe('limitToField and fieldToLimit', () => {
  it('shows a limit in MB/s and no limit as an empty field', () => {
    expect(limitToField(2_500_000, 'en')).toBe('2.5')
    expect(limitToField(123_456, 'en')).toBe('0.123')
    expect(limitToField(1024, 'en')).toBe('0.001')
    expect(limitToField(100, 'en')).toBe('0.001')
    expect(limitToField(0, 'en')).toBe('')
    expect(limitToField(-1, 'en')).toBe('')
    // A qBittorrent that doesn't report it: no limit known, rather than "NaN".
    expect(limitToField(undefined, 'en')).toBe('')
    expect(limitToField(Number.NaN, 'en')).toBe('')
  })

  it("writes the language's decimal separator and no grouping", () => {
    expect(limitToField(2_500_000, 'ru')).toBe('2,5')
    expect(limitToField(1_500_000_000, 'en')).toBe('1500')
    expect(limitToField(1_500_000_000, 'ru')).toBe('1500')
  })

  it('reads MB/s with a dot or a comma, an empty field as no limit, and rejects the rest', () => {
    expect(fieldToLimit('2.5')).toBe(2_500_000)
    expect(fieldToLimit(' 2,5 ')).toBe(2_500_000)
    expect(fieldToLimit('')).toBe(0)
    expect(fieldToLimit('0')).toBe(0)
    expect(fieldToLimit('-1')).toBeNull()
    expect(fieldToLimit('fast')).toBeNull()
    expect(fieldToLimit('0x10')).toBeNull()
    expect(fieldToLimit('1e3')).toBeNull()
    expect(fieldToLimit('.')).toBeNull()
    expect(fieldToLimit('1.2.3')).toBeNull()
  })

  it('takes a decimal with nothing on one side of the separator, as while typing one', () => {
    expect(fieldToLimit('2,')).toBe(2_000_000)
    expect(fieldToLimit('5.')).toBe(5_000_000)
    expect(fieldToLimit('.5')).toBe(500_000)
    expect(fieldToLimit(',5')).toBe(500_000)
  })

  it('tells a lone separator, the start of a decimal like ,5, from a wrong value', () => {
    expect(isUnfinished('.')).toBe(true)
    expect(isUnfinished(' , ')).toBe(true)
    expect(isUnfinished('')).toBe(false)
    expect(isUnfinished('abc')).toBe(false)
    expect(isUnfinished('1.2.3')).toBe(false)
  })

  it('rejects a positive limit too small to be one, rather than reading it as no limit', () => {
    expect(fieldToLimit('0.0000001')).toBeNull()
    expect(fieldToLimit('0.001')).toBe(1000)
  })

  it("rejects a limit above what qBittorrent stores, which it would wrap or read as no limit", () => {
    expect(fieldToLimit('2147')).toBe(2_147_000_000)
    expect(fieldToLimit('2147.4')).toBeNull()
    expect(fieldToLimit('2148')).toBeNull()
    expect(fieldToLimit('3000')).toBeNull()
    expect(fieldToLimit('9'.repeat(40))).toBeNull()
  })

  it('fills a limit above the field\'s maximum as the maximum, which the field takes back', () => {
    expect(limitToField(2_147_483_647, 'en')).toBe('2147')
    expect(limitToField(2_147_000_600, 'en')).toBe('2147')
    expect(fieldToLimit(limitToField(2_147_483_647, 'en'))).toBe(2_147_000_000)
  })
})

describe('globalLimitToField', () => {
  // qBittorrent 4.6 and 5.3 keep a global limit in whole KiB/s, rounded down, and at least 1 KiB/s.
  it.each([
    [4_999_168, '5', 'what 5 MB/s is kept as'],
    [1_999_872, '2', 'what 2 MB/s is kept as'],
    [1_499_136, '1.5', 'what 1.5 MB/s is kept as'],
    [1024, '0.001', 'qBittorrent’s smallest limit, kept for 0.001 MB/s'],
    [10_240, '0.01', 'qBittorrent’s default alternative limit, which no MB/s rounds to'],
    [2_146_999_296, '2147', 'what the field’s maximum is kept as'],
    [1_249_280, '1.25', 'what 1.25 MB/s is kept as, which three decimals read as 1.249'],
    [2_147_999_744, '2147', 'what 2148 MB/s, set elsewhere, is kept as: the field’s maximum, as for a torrent’s own'],
  ])('reads %i B/s as %s, %s', (bytes, text) => {
    expect(globalLimitToField(bytes, 'en')).toBe(text)
  })

  it('reads the language’s decimal separator, and nothing for no limit', () => {
    expect(globalLimitToField(1_499_136, 'ru')).toBe('1,5')
    expect(globalLimitToField(0, 'en')).toBe('')
    expect(globalLimitToField(undefined, 'en')).toBe('')
    expect(globalLimitToField(-1, 'en')).toBe('')
  })
})

describe('globalLimitInMb', () => {
  it('is the number the field shows, and 0 for no limit', () => {
    expect(globalLimitInMb(999_424)).toBe(1)
    // 1024 KiB/s, set in qBittorrent, which no two decimals are kept as.
    expect(globalLimitInMb(1_048_576)).toBe(1.049)
    expect(globalLimitInMb(0)).toBe(0)
    expect(globalLimitInMb(undefined)).toBe(0)
  })
})

describe('changedLimit', () => {
  it('leaves out a field whose text is as it was, so a KiB-based limit survives', () => {
    expect(changedLimit(limitToField(512_000, 'en'), '0.512')).toBeUndefined()
    expect(changedLimit('0.512', ' 0.512 ')).toBeUndefined()
    expect(changedLimit('0.512', '1')).toBe(1_000_000)
    expect(changedLimit('0.512', '')).toBe(0)
    expect(changedLimit('', 'x')).toBeNull()
  })

  it('sends a field that went out in a failed save even when its text is back as it was', () => {
    expect(changedLimit('1', '1', true)).toBe(1_000_000)
    expect(changedLimit('', '', true)).toBe(0)
    expect(changedLimit('', 'x', true)).toBeNull()
  })
})

describe('ownLimits', () => {
  it('takes a limit above 0 in either direction or both', () => {
    expect(ownLimits({ dl_limit: 2_000_000, up_limit: 0 })).toEqual({ download: 2_000_000 })
    expect(ownLimits({ dl_limit: -1, up_limit: 500_000 })).toEqual({ upload: 500_000 })
    expect(ownLimits({ dl_limit: 1024, up_limit: 1 })).toEqual({ download: 1024, upload: 1 })
  })

  it('has none for 0 or -1, which qBittorrent reports for no limit', () => {
    expect(ownLimits({ dl_limit: 0, up_limit: 0 })).toBeNull()
    expect(ownLimits({ dl_limit: -1, up_limit: -1 })).toBeNull()
  })
})

describe('describeLimits', () => {
  const format = createFormatters(i18n.t, 'en')

  it('says the limits under the More menu’s item without naming them again', () => {
    expect(describeLimits({ download: 25_000_000 }, 'value', i18n.t, format)).toBe('Download up to 25 MB/\u2060s')
    expect(describeLimits({ upload: 1_000_000 }, 'value', i18n.t, format)).toBe('Upload up to 1 MB/\u2060s')
    expect(describeLimits({ download: 5_000_000, upload: 500_000 }, 'value', i18n.t, format)).toBe(
      'Download up to 5 MB/\u2060s, upload up to 500 KB/\u2060s',
    )
  })
})
