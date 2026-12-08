import { describe, expect, it } from 'vitest'
import { MAX_TORRENT_BYTES, downloadToken, downloadUrl, failedIds, flareSolverrFacts, indexerNames, isTorrentFile, toRelease } from './prowlarrResults'

const KEY = 'secret-key-123'

describe('downloadToken', () => {
  it('keeps the indexer and link but drops the API key', () => {
    expect(downloadToken(`http://prowlarr:9696/12/download?apikey=${KEY}&link=abc%3D&file=Dune`)).toBe(
      '12/download?link=abc%3D&file=Dune',
    )
    expect(downloadToken('http://prowlarr:9696/api/v1/indexer')).toBeUndefined()
    expect(downloadToken('not a url')).toBeUndefined()
    expect(downloadToken(undefined)).toBeUndefined()
    // A download path with more after it isn't Prowlarr's link.
    expect(downloadToken('http://prowlarr:9696/12/download/more?link=abc')).toBeUndefined()
  })
})

describe('downloadUrl', () => {
  it('rebuilds the link from a token with the key, through /api/', () => {
    expect(downloadUrl('http://prowlarr:9696', '12/download?link=abc&apikey=old', KEY)?.href).toBe(
      `http://prowlarr:9696/api/v1/indexer/12/download?link=abc&apikey=${KEY}`,
    )
  })

  it('rebuilds nothing but a token', () => {
    expect(downloadUrl('http://prowlarr:9696', '../system/status?x=1', KEY)).toBeUndefined()
    expect(downloadUrl('http://prowlarr:9696', 'x12/download?link=abc', KEY)).toBeUndefined()
  })

  it('rebuilds nothing from a token with a line break, whose query would end at it', () => {
    expect(downloadUrl('http://prowlarr:9696', '1/download?a=b\nc', KEY)).toBeUndefined()
  })
})

describe('toRelease', () => {
  const item = { guid: 'g1', title: 'Dune.2021.2160p.WEB-DL-GRPA', downloadUrl: 'http://prowlarr:9696/1/download?link=abc' }

  it('keeps the hash in lower case and drops an IMDb or TMDB id of 0', () => {
    expect(toRelease({ ...item, infoHash: 'ABCDEF', imdbId: 1160419, tmdbId: 0 })).toMatchObject({
      infoHash: 'abcdef',
      imdbId: 1160419,
      tmdbId: undefined,
    })
  })

  it('takes no result without its id or its title', () => {
    expect(toRelease({ ...item, guid: undefined })).toBeUndefined()
    expect(toRelease({ ...item, title: '' })).toBeUndefined()
  })
})

describe('isTorrentFile', () => {
  it('takes a bencoded dictionary up to the largest size, nothing else', () => {
    expect(isTorrentFile(new Uint8Array([0x64, 0x65]))).toBe(true)
    expect(isTorrentFile(new TextEncoder().encode('<html>'))).toBe(false)
    const largest = new Uint8Array(MAX_TORRENT_BYTES)
    largest[0] = 0x64
    expect(isTorrentFile(largest)).toBe(true)
    const larger = new Uint8Array(MAX_TORRENT_BYTES + 1)
    larger[0] = 0x64
    expect(isTorrentFile(larger)).toBe(false)
  })
})

describe('failedIds and indexerNames', () => {
  const now = Date.parse('2026-10-28T01:00:00Z')
  const since = Date.parse('2026-10-28T00:59:00Z')
  const indexers = [
    { id: 1, name: 'Indexer D', enable: true },
    { id: 2, name: 'Indexer C', enable: true },
    { id: 3, name: 'Old', enable: false },
    { id: 4, name: 'Fine', enable: true },
    { id: 5, name: 'Earlier', enable: true },
  ]

  it('names enabled indexers that failed during the search or are on hold, sorted', () => {
    const statuses = [
      { indexerId: 1, mostRecentFailure: '2026-10-28T00:59:30Z' },
      { indexerId: 2, disabledTill: '2026-10-28T02:00:00Z', mostRecentFailure: '2026-10-27T20:00:00Z' },
      { indexerId: 3, disabledTill: '2026-10-28T02:00:00Z' },
      { indexerId: 4, disabledTill: '2026-10-28T00:30:00Z' },
      // Failed before this search and isn't on hold: an older failure, not this search's.
      { indexerId: 5, mostRecentFailure: '2026-10-28T00:58:59Z' },
    ]
    expect(indexerNames(indexers, failedIds(statuses, since, now))).toEqual(['Indexer C', 'Indexer D'])
  })

  it('names none when nothing failed', () => {
    expect(indexerNames(indexers, failedIds([], since, now))).toEqual([])
  })

  it('never counts a row without an id as a failure', () => {
    const statuses = [{ mostRecentFailure: '2026-10-28T00:59:30Z' }]
    expect(failedIds(statuses, since, now)).toEqual(new Set())
    expect(indexerNames([...indexers, { name: 'No id', enable: true }], failedIds(statuses, since, now))).toEqual([])
    // Nor names an indexer without an id, whatever the ids.
    expect(indexerNames([{ name: 'No id', enable: true }], new Set([undefined]) as unknown as Set<number>)).toEqual([])
  })

  it('counts a failure at the very start of the search, and a hold ending now as over', () => {
    const statuses = [
      { indexerId: 1, mostRecentFailure: '2026-10-28T00:59:00Z' },
      { indexerId: 2, disabledTill: '2026-10-28T01:00:00Z' },
    ]
    expect(failedIds(statuses, since, now)).toEqual(new Set([1]))
  })
})

describe('flareSolverrFacts', () => {
  const NOW = Date.parse('2026-12-08T12:00:00Z')
  const NEEDS = [{ name: 'username' }, { name: 'info_flaresolverr', label: 'FlareSolverr Info' }]
  const SOLVER = { implementation: 'FlareSolverr', tags: [1] }
  const held = (indexerId: number, ms: number) => ({ indexerId, disabledTill: new Date(NOW + ms).toISOString() })

  it('counts the enabled indexers whose definition needs FlareSolverr', () => {
    const indexers = [
      { id: 1, enable: true, fields: NEEDS },
      { id: 2, enable: false, fields: NEEDS },
      { id: 3, enable: true, fields: [{ name: 'username' }] },
      { id: 4, enable: true },
    ]
    expect(flareSolverrFacts(indexers, [], [], NOW)).toEqual({ proxy: false, needing: 1, untagged: 1, untaggedOnHold: 0 })
  })

  it('knows the setting by the name every definition gives it, or by the label Prowlarr gives its type', () => {
    const indexers = [
      { id: 1, enable: true, fields: [{ name: 'info_flaresolverr' }] },
      { id: 2, enable: true, fields: [{ name: 'info_cloudflare', label: 'FlareSolverr Info' }] },
      { id: 3, enable: true, fields: [{ name: 'info_cookie', label: 'How to get the Cookie' }] },
    ]
    expect(flareSolverrFacts(indexers, [], [], NOW).needing).toBe(2)
  })

  it('counts as untagged an indexer sharing no tag with a FlareSolverr proxy, whatever its other tags', () => {
    const indexers = [
      { id: 1, enable: true, fields: NEEDS, tags: [1] },
      { id: 2, enable: true, fields: NEEDS, tags: [2] },
      { id: 3, enable: true, fields: NEEDS, tags: [] },
      { id: 4, enable: true, fields: NEEDS, tags: [2, 1] },
    ]
    const proxies = [SOLVER, { implementation: 'Http', tags: [2] }]
    expect(flareSolverrFacts(indexers, proxies, [], NOW)).toEqual({ proxy: true, needing: 4, untagged: 2, untaggedOnHold: 0 })
  })

  it('says no FlareSolverr proxy when Prowlarr has only other kinds, and counts every indexer needing it as untagged', () => {
    const indexers = [{ id: 1, enable: true, fields: NEEDS, tags: [2] }]
    expect(flareSolverrFacts(indexers, [{ implementation: 'Socks5', tags: [2] }], [], NOW)).toEqual({ proxy: false, needing: 1, untagged: 1, untaggedOnHold: 0 })
  })

  it('says a FlareSolverr proxy without tags is there, though Prowlarr uses it for no saved indexer', () => {
    const indexers = [{ id: 1, enable: true, fields: NEEDS, tags: [1] }]
    expect(flareSolverrFacts(indexers, [{ implementation: 'FlareSolverr' }], [], NOW)).toEqual({ proxy: true, needing: 1, untagged: 1, untaggedOnHold: 0 })
  })

  it('counts the untagged ones Prowlarr holds off now, not those whose hold is over, nor the tagged ones', () => {
    const indexers = [
      { id: 1, enable: true, fields: NEEDS },
      { id: 2, enable: true, fields: NEEDS },
      { id: 3, enable: true, fields: NEEDS },
      { id: 4, enable: true, fields: NEEDS, tags: [1] },
      { id: 5, enable: true, fields: [] },
    ]
    const statuses = [
      held(1, 1),
      // A hold that ends this instant is over.
      held(2, 0),
      { indexerId: 3, mostRecentFailure: new Date(NOW).toISOString() },
      held(4, 60_000),
      held(5, 60_000),
    ]
    expect(flareSolverrFacts(indexers, [SOLVER], statuses, NOW)).toEqual({ proxy: true, needing: 4, untagged: 3, untaggedOnHold: 1 })
  })

  it('counts nothing on hold for an indexer without an id, even beside a status without one', () => {
    expect(flareSolverrFacts([{ enable: true, fields: NEEDS }], [], [{ disabledTill: new Date(NOW + 60_000).toISOString() }], NOW).untaggedOnHold).toBe(0)
  })

  it('reads a malformed entry or list in any of the three as nothing, and counts the rest', () => {
    const indexers = [null, 'x', { id: 1, enable: true, fields: {}, tags: [1] }, { id: 2, enable: true, fields: [null, ...NEEDS], tags: 'none' }]
    const proxies = [null, { implementation: 'FlareSolverr', tags: ['1', 1] }]
    expect(flareSolverrFacts(indexers, proxies, [null, held(2, 60_000)], NOW)).toEqual({ proxy: true, needing: 1, untagged: 1, untaggedOnHold: 1 })
    expect(flareSolverrFacts({}, 'x', null, NOW)).toEqual({ proxy: false, needing: 0, untagged: 0, untaggedOnHold: 0 })
  })
})
