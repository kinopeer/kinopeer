import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AUDIO, MIN_SEEDS, RESOLUTIONS, SORT_KEYS, SOURCES } from '../releases/filterReleases'
import { DOWNLOAD_SORTS } from '../torrents/sort'
import { STATUS_FILTERS } from '../torrents/status'
import { TYPE_FILTERS } from '../torrents/titleLookup'
import { allowedProperties, allows, resultBucket, routeTemplate, selectionBucket, titleOpened, USAGE_EVENTS, USAGE_ROUTES, usageFieldsMarkdown, VERSION_PATTERN } from './usageEvents'

describe('VERSION_PATTERN', () => {
  it.each(['0.6.0', '0.6.0+abc1234', 'v5.0.1', '5.2.0-beta1', '1.20.1.4603', '2.0.0-beta.1', '10.0.0'])('takes %s', (version) => {
    expect(VERSION_PATTERN.test(version)).toBe(true)
  })

  it.each([
    ['text', 'unknown'],
    ['a path', '/downloads/1.2'],
    ['an address', '192.168.1.10:8080'],
    ['five parts', '1.2.3.4.5'],
    ['a suffix longer than 16', '1.0.0-abcdefghijklmnopq'],
    ['a suffix with a slash', '1.0.0+a/b'],
    ['a suffix with a space', '1.0.0-a b'],
    ['an empty string', ''],
  ])('refuses %s', (_, version) => {
    expect(VERSION_PATTERN.test(version)).toBe(false)
  })
})

describe('allows', () => {
  it('takes only the named values of an enum', () => {
    const rule = { kind: 'enum', values: ['a', 'b'] } as const
    expect(allows(rule, 'a')).toBe(true)
    expect(allows(rule, 'c')).toBe(false)
    expect(allows(rule, 1)).toBe(false)
  })

  it('takes only true and false for a yes or no', () => {
    expect(allows({ kind: 'boolean' }, true)).toBe(true)
    expect(allows({ kind: 'boolean' }, false)).toBe(true)
    expect(allows({ kind: 'boolean' }, 'true')).toBe(false)
    expect(allows({ kind: 'boolean' }, 0)).toBe(false)
  })

  it('takes only a string that is a version', () => {
    expect(allows({ kind: 'version' }, '1.2.3')).toBe(true)
    expect(allows({ kind: 'version' }, 'Some Movie 2024')).toBe(false)
    expect(allows({ kind: 'version' }, 123)).toBe(false)
  })
})

describe('allowedProperties', () => {
  it('is null for an event the contract does not name', () => {
    expect(allowedProperties('search', { query: 'a' })).toBeNull()
  })

  it("is null for a name an object has by its prototype, which isn't an event", () => {
    expect(allowedProperties('toString', {})).toBeNull()
    expect(allowedProperties('__proto__', {})).toBeNull()
  })

  it('keeps a property the event allows with a value its rule allows', () => {
    expect(allowedProperties('$pageview', { $pathname: '/title/:type/:id' })).toEqual({ $pathname: '/title/:type/:id' })
  })

  it('drops a value the rule does not allow, such as an address in place of a template', () => {
    expect(allowedProperties('$pageview', { $pathname: '/title/movie/603' })).toEqual({})
  })

  it('drops a property the event does not name, and one an object has by its prototype', () => {
    expect(allowedProperties('$pageview', { $pathname: '/', $current_url: 'https://example.org/title/movie/603', toString: '/' })).toEqual({ $pathname: '/' })
  })
})

describe('routeTemplate', () => {
  it.each([
    ['/', '/'],
    ['/search', '/search'],
    ['/torrent/0123456789abcdef0123456789abcdef01234567', '/torrent/:hash'],
    ['/title/movie/603', '/title/:type/:id'],
    ['/title/tv/1399/releases', '/title/:type/:id/releases'],
    ['/settings', '/settings'],
    ['/settings/', '/settings'],
  ])('gives %s as %s', (pathname, template) => {
    expect(routeTemplate(pathname)).toBe(template)
  })

  it.each(['/elsewhere', '/title/movie', '/title/movie/603/releases/more', '/search/more'])('gives null for %s, a path that is no route', (pathname) => {
    expect(routeTemplate(pathname)).toBeNull()
  })

  it('gives every route as itself', () => {
    expect(USAGE_ROUTES.map(routeTemplate)).toEqual([...USAGE_ROUTES])
  })
})

describe('usageFieldsMarkdown', () => {
  it('lists every field every event carries and each event with each of its own', () => {
    const markdown = usageFieldsMarkdown()
    expect(markdown).toContain('| `version` |')
    expect(markdown).toContain('| `build` |')
    for (const [event, spec] of Object.entries(USAGE_EVENTS)) {
      expect(markdown).toContain(`\`${event}\`: ${spec.description}.`)
      for (const property of Object.keys(spec.properties)) expect(markdown).toContain(`| \`${property}\` |`)
    }
  })

  it('writes out the values each field takes', () => {
    const markdown = usageFieldsMarkdown()
    expect(markdown).toContain('`server`, `webui`')
    expect(markdown).toContain('`/title/:type/:id/releases`')
    expect(markdown).toContain('| a version number |')
  })

  it("says what every event carries besides its fields: the install ID or the visit's or the run's, its time and PostHog's no-profile flag", () => {
    expect(usageFieldsMarkdown()).toMatch(/^Every event carries the install ID \(where none could be kept, a random ID for the visit or the server's run, kept nowhere\), the time it happened, PostHog's `\$process_person_profile: false`/)
  })

  it("is what README's privacy section lists between its markers", () => {
    const readme = readFileSync(join(import.meta.dirname, '../../README.md'), 'utf8')
    const listed = /<!-- usage-fields:start[^>]*-->\n([\s\S]*?)\n<!-- usage-fields:end -->/.exec(readme)
    expect(listed?.[1]).toBe(usageFieldsMarkdown())
  })
})

describe('resultBucket', () => {
  it.each([
    [0, '0'],
    [1, '1-10'],
    [10, '1-10'],
    [11, '11-50'],
    [50, '11-50'],
    [51, '51+'],
  ])('puts %i releases in %s', (count, bucket) => {
    expect(resultBucket(count)).toBe(bucket)
  })
})

describe('selectionBucket', () => {
  it.each([
    [1, '1'],
    [2, '2-5'],
    [5, '2-5'],
    [6, '6-20'],
    [20, '6-20'],
    [21, '21+'],
  ])('puts %i selected torrents in %s', (count, bucket) => {
    expect(selectionBucket(count)).toBe(bucket)
  })
})

describe('the sorts and filters the contract names', () => {
  const values = <E extends keyof typeof USAGE_EVENTS>(event: E, property: keyof (typeof USAGE_EVENTS)[E]['properties']) => {
    const { rule } = (USAGE_EVENTS[event].properties as Record<string, { rule: { kind: string; values?: readonly string[] } }>)[property as string]
    return rule.values
  }

  it("are the screens' own, each value of each", () => {
    expect(values('downloads_sorted', 'sort')).toEqual(DOWNLOAD_SORTS)
    expect(values('downloads_filtered', 'status')).toEqual(STATUS_FILTERS)
    expect(values('downloads_filtered', 'type')).toEqual(TYPE_FILTERS)
    expect(values('releases_sorted', 'sort')).toEqual(SORT_KEYS)
    expect(values('releases_filtered', 'resolution')).toEqual(RESOLUTIONS)
    expect(values('releases_filtered', 'audio')).toEqual(AUDIO)
    expect(values('releases_filtered', 'source')).toEqual(SOURCES)
    expect(values('releases_filtered', 'min_seeds')).toEqual(MIN_SEEDS.map(String))
  })
})

describe('titleOpened', () => {
  const at = (pathname: string, searched = false) => ({ pathname, searched })

  it.each([
    [at('/search', true), 'search'],
    [at('/search'), 'browse'],
    [at('/'), 'downloads'],
    [at('/torrent/abc'), 'downloads'],
    [at('/title/movie/550'), 'related'],
    [at('/title/tv/1399/releases'), 'related'],
    [at('/settings'), 'other'],
    [null, 'direct'],
  ] as const)('opened after %o says it came from %s', (previous, from) => {
    expect(titleOpened(previous, '/title/movie/603')).toStrictEqual({ type: 'movie', from })
  })

  it("says a series, and counts a title opened at its releases' address", () => {
    expect(titleOpened(null, '/title/tv/1399/releases')).toStrictEqual({ type: 'tv', from: 'direct' })
  })

  it("opens nothing between a title's page and its releases, either way", () => {
    expect(titleOpened(at('/title/movie/603'), '/title/movie/603/releases')).toBeNull()
    expect(titleOpened(at('/title/movie/603/releases'), '/title/movie/603')).toBeNull()
  })

  it('opens a title of the other type with the same id', () => {
    expect(titleOpened(at('/title/tv/603'), '/title/movie/603')).toStrictEqual({ type: 'movie', from: 'related' })
  })

  it('opens nothing on another screen, or at a type the app has no page for', () => {
    expect(titleOpened(at('/'), '/search')).toBeNull()
    expect(titleOpened(at('/'), '/title/person/603')).toBeNull()
    // Another route whose second segment reads as a type (round 1).
    expect(titleOpened(at('/'), '/torrent/movie')).toBeNull()
  })

  it('takes the page under a torrent as the title showing, and the torrent as where another title comes from (round 1)', () => {
    const torrent = { pathname: '/torrent/abc', searched: false, page: '/title/movie/603' }
    expect(titleOpened(torrent, '/title/movie/603')).toBeNull()
    expect(titleOpened(torrent, '/title/movie/604')).toStrictEqual({ type: 'movie', from: 'downloads' })
  })
})
