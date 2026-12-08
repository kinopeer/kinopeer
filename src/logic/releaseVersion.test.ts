import { describe, expect, it } from 'vitest'
import { UPDATE_CHECK_EVERY_MS, isNewer, isReleaseVersion, latestVersion, newerRelease, newerVersion, releaseVersion, updateCheckDue } from './releaseVersion.ts'

describe('releaseVersion', () => {
  it.each([
    ['v1.4.0', '1.4.0'],
    ['v0.0.1', '0.0.1'],
    ['v10.20.300', '10.20.300'],
    ['v999999999.0.0', '999999999.0.0'],
  ])('reads %s as %s', (tag, version) => {
    expect(releaseVersion(tag)).toBe(version)
  })

  it.each([
    '1.4.0',
    'v1.4',
    'v1.4.0.1',
    'v1.4.0-rc.1',
    'v1.4.0+abc1234',
    'v01.4.0',
    'v1.04.0',
    'v1.4.00',
    'v1000000000.0.0',
    ' v1.4.0',
    'v1.4.0\n',
    'V1.4.0',
    'v1.4.0<script>',
    '',
  ])('takes no other tag: %j', (tag) => {
    expect(releaseVersion(tag)).toBeUndefined()
  })

  it.each([undefined, null, 140, ['v1.4.0'], { tag: 'v1.4.0' }])('takes nothing but a string: %j', (value) => {
    expect(releaseVersion(value)).toBeUndefined()
  })
})

describe('isReleaseVersion', () => {
  it('takes a release version and nothing else', () => {
    expect(isReleaseVersion('1.4.0')).toBe(true)
    expect(isReleaseVersion('1.4.0+abc1234')).toBe(false)
    expect(isReleaseVersion('1.4.0-rc.1')).toBe(false)
    expect(isReleaseVersion('v1.4.0')).toBe(false)
    expect(isReleaseVersion('1.4')).toBe(false)
    // Read from qBittorrent's store, which may hold anything: an array whose text is a version too.
    expect(isReleaseVersion(['1.4.0'])).toBe(false)
    expect(isReleaseVersion(undefined)).toBe(false)
  })
})

describe('isNewer', () => {
  it.each([
    ['1.4.1', '1.4.0'],
    ['1.5.0', '1.4.9'],
    ['2.0.0', '1.99.99'],
    ['1.10.0', '1.9.0'],
    ['1.4.10', '1.4.9'],
  ])('%s is newer than %s', (candidate, current) => {
    expect(isNewer(candidate, current)).toBe(true)
  })

  it.each([
    ['1.4.0', '1.4.0'],
    ['1.3.9', '1.4.0'],
    ['1.9.0', '1.10.0'],
    ['0.9.9', '1.0.0'],
    ['1.4.0', '1.4.1'],
  ])('%s is not newer than %s', (candidate, current) => {
    expect(isNewer(candidate, current)).toBe(false)
  })
})

describe('newerRelease', () => {
  it("names the latest release's version when it's newer", () => {
    expect(newerRelease({ tag_name: 'v1.5.0', name: 'Kinopeer 1.5.0', html_url: 'https://example.com/elsewhere' }, '1.4.0')).toBe('1.5.0')
  })

  it("says null for a release that isn't newer", () => {
    expect(newerRelease({ tag_name: 'v1.4.0' }, '1.4.0')).toBeNull()
    expect(newerRelease({ tag_name: 'v1.3.0' }, '1.4.0')).toBeNull()
  })

  // The images' `:1` tag and the Compose file follow the newest 1.x, so pulling again never reaches a
  // 2.0: offering it would leave the notice up after the update it asks for.
  it('says null for a newer major release, which the image’s tag doesn’t follow', () => {
    expect(newerRelease({ tag_name: 'v2.0.0' }, '1.4.0')).toBeNull()
    expect(newerRelease({ tag_name: 'v2.1.0' }, '2.0.3')).toBe('2.1.0')
  })

  it('says null where the running version is no release to compare with', () => {
    expect(newerRelease({ tag_name: 'v1.5.0' }, '1.4.0+abc1234')).toBeNull()
  })

  it.each([undefined, null, 'v1.5.0', [], {}, { tag_name: null }, { tag_name: '1.5.0' }, { tag_name: 'v1.5.0-rc.1' }, { message: 'API rate limit exceeded' }])(
    "can't read %j",
    (answer) => {
      expect(newerRelease(answer, '1.4.0')).toBeUndefined()
    },
  )
})

describe('newerVersion', () => {
  it('names a newer version within the running major', () => {
    expect(newerVersion('1.5.0', '1.4.0')).toBe('1.5.0')
    expect(newerVersion('1.10.0', '1.9.0')).toBe('1.10.0')
  })

  it('says null for the same or an older one, a newer major, or a version that’s no release’s', () => {
    expect(newerVersion('1.4.0', '1.4.0')).toBeNull()
    expect(newerVersion('1.3.0', '1.4.0')).toBeNull()
    expect(newerVersion('2.0.0', '1.4.0')).toBeNull()
    expect(newerVersion('1.5.0', '1.4.0+abc1234')).toBeNull()
    expect(newerVersion('1.5.0-rc.1', '1.4.0')).toBeNull()
    expect(newerVersion(undefined, '1.4.0')).toBeNull()
  })
})

describe('latestVersion', () => {
  it('reads the version a release’s tag names, whatever the running one', () => {
    expect(latestVersion({ tag_name: 'v1.3.0' })).toBe('1.3.0')
  })

  it.each([null, 'v1.5.0', {}, { tag_name: 'nightly' }])('names none in %j', (answer) => {
    expect(latestVersion(answer)).toBeUndefined()
  })
})

describe('updateCheckDue', () => {
  const day = UPDATE_CHECK_EVERY_MS
  it('is due with no check yet, and a day after the last one', () => {
    expect(updateCheckDue(undefined, 1000)).toBe(true)
    expect(updateCheckDue(1000, 1000 + day - 1)).toBe(false)
    expect(updateCheckDue(1000, 1000)).toBe(false)
    expect(updateCheckDue(1000, 1000 + day)).toBe(true)
  })

  it('is due when the last check is later than now, kept by a clock that ran ahead', () => {
    expect(updateCheckDue(1000 + day * 300, 1000)).toBe(true)
  })
})
