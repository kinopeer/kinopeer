import { describe, expect, it } from 'vitest'
import { slideOf } from './slide'

describe('slideOf', () => {
  it.each([
    ['a title opened from Search', 'PUSH', '/search', 1, '/title/movie/1', 2, 'forward'],
    ['Back from it', 'POP', '/title/movie/1', 2, '/search', 1, 'back'],
    ['Forward to it', 'POP', '/search', 1, '/title/movie/1', 2, 'forward'],
    ['its releases', 'PUSH', '/title/movie/1', 2, '/title/movie/1/releases', 3, 'forward'],
    ['Back from the releases', 'POP', '/title/movie/1/releases', 3, '/title/movie/1', 2, 'back'],
    ['a torrent opened from Downloads', 'PUSH', '/', 0, '/torrent/a', 1, 'forward'],
    ['Back from it', 'POP', '/torrent/a', 1, '/', 0, 'back'],
    ['another title opened from a title', 'PUSH', '/title/movie/1', 2, '/title/tv/2', 3, 'forward'],
    ['Back past several screens at once', 'POP', '/title/movie/1/releases', 5, '/', 0, 'back'],
    ['Back from releases opened by a link, which opens their title', 'PUSH', '/title/movie/1/releases', 0, '/title/movie/1', 1, 'back'],
    // Browsers keep only so many entries (Chrome 50): a new one drops the first, and its index stays the last.
    ['a title opened with the history full', 'PUSH', '/search', 49, '/title/movie/1', 49, 'forward'],
    ['a title typed after the WebUI build’s # then, which React Router says POP of', 'POP', '/search', 49, '/title/movie/1', 49, 'forward'],
    ['another tab', 'PUSH', '/', 0, '/search', 1, undefined],
    ['a tab from a screen deeper, a release added among them', 'PUSH', '/title/movie/1/releases', 3, '/', 4, undefined],
    ['Back from that tab to the screen', 'POP', '/', 4, '/title/movie/1/releases', 3, undefined],
    ['Back to another tab', 'POP', '/search', 1, '/', 0, undefined],
    ['a new query or a sheet on the same screen', 'PUSH', '/title/movie/1/releases', 2, '/title/movie/1/releases', 3, undefined],
    ['a screen in place of another', 'REPLACE', '/torrent/a', 1, '/title/movie/1', 1, undefined],
    ['a title whose id only starts as the other’s', 'PUSH', '/title/movie/12', 1, '/title/movie/1', 2, 'forward'],
  ] as const)('%s: %s from %s at %i to %s at %i slides %s', (_, move, from, fromIndex, to, toIndex, slide) => {
    expect(slideOf({ pathname: from, index: fromIndex }, { pathname: to, index: toIndex }, move)).toBe(slide)
  })
})
