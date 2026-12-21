import { describe, expect, it } from 'vitest'
import type { SaveLocations } from '../api/qbittorrent'
import { torrent } from '../test/fixtures'
import { autoManagementOn, categoryChange, withAutoManagement, withCategory } from './categoryChange'

const LOCATIONS: SaveLocations = {
  categories: [
    { name: 'Movies', savePath: '/downloads/movies' },
    { name: 'TV Shows', savePath: '' },
  ],
  defaultPath: '/downloads',
  categoryPaths: true,
  subcategories: false,
  relocateOnCategoryChange: true,
  downloadPath: false,
}

const AUTO = torrent('auto', { auto_tmm: true, category: 'Movies', save_path: '/downloads/movies' })

describe('categoryChange', () => {
  it('moves the files of a torrent under automatic management to the new category’s folder', () => {
    expect(categoryChange(AUTO, 'TV Shows', LOCATIONS)).toEqual({ kind: 'move', folder: '/downloads/TV Shows' })
  })

  it('moves them to the default save path when the category is taken off', () => {
    expect(categoryChange(AUTO, '', LOCATIONS)).toEqual({ kind: 'move', folder: '/downloads' })
  })

  it('leaves them where they are when that is the new category’s folder already', () => {
    const elsewhere = { ...AUTO, category: 'Old', save_path: '/downloads/movies/' }
    expect(categoryChange(elsewhere, 'Movies', LOCATIONS)).toEqual({ kind: 'stay', folder: '/downloads/movies/' })
  })

  it('turns automatic management off instead when qBittorrent is set not to relocate', () => {
    expect(categoryChange(AUTO, 'TV Shows', { ...LOCATIONS, relocateOnCategoryChange: false })).toEqual({
      kind: 'toManual',
      folder: '/downloads/movies',
    })
  })

  it('moves nothing for a torrent in manual mode, whatever qBittorrent’s preferences', () => {
    const manual = torrent('manual', { save_path: '/media' })
    expect(categoryChange(manual, 'TV Shows', LOCATIONS)).toEqual({ kind: 'manual', folder: '/media' })
    expect(categoryChange(manual, 'TV Shows', { ...LOCATIONS, relocateOnCategoryChange: false })).toEqual({
      kind: 'manual',
      folder: '/media',
    })
  })

  describe('with a download path for incomplete torrents', () => {
    const INCOMPLETE = { ...AUTO, progress: 0.4 }

    it('says a move without naming the folder, which is the category’s download path', () => {
      expect(categoryChange(INCOMPLETE, 'TV Shows', { ...LOCATIONS, downloadPath: true })).toEqual({ kind: 'move', folder: '' })
    })

    it('names the save folder of a complete torrent, which isn’t kept there', () => {
      expect(categoryChange({ ...AUTO, progress: 1 }, 'TV Shows', { ...LOCATIONS, downloadPath: true })).toEqual({
        kind: 'move',
        folder: '/downloads/TV Shows',
      })
    })

    it('follows the new category’s own download path over qBittorrent’s setting', () => {
      const categories = [
        { name: 'Movies', savePath: '/downloads/movies' },
        { name: 'Own', savePath: '/media/own', download_path: '/incomplete/own' },
        { name: 'None', savePath: '/media/none', download_path: false as const },
        { name: 'Empty', savePath: '/media/empty', download_path: '' },
      ]
      const locations = { ...LOCATIONS, categories }
      expect(categoryChange(INCOMPLETE, 'Own', locations)).toEqual({ kind: 'move', folder: '' })
      expect(categoryChange(INCOMPLETE, 'None', { ...locations, downloadPath: true })).toEqual({ kind: 'move', folder: '/media/none' })
      // An empty path is qBittorrent's default download path, not none.
      expect(categoryChange(INCOMPLETE, 'Empty', locations)).toEqual({ kind: 'move', folder: '' })
    })
  })

  it('says a move without the folder when qBittorrent’s default save path is unknown', () => {
    expect(categoryChange(AUTO, 'TV Shows', { ...LOCATIONS, defaultPath: '' })).toEqual({ kind: 'move', folder: '' })
  })
})

describe('withCategory', () => {
  it('gives the torrent the category and, when it moves, the new folder', () => {
    expect(withCategory(AUTO, 'TV Shows', { kind: 'move', folder: '/downloads/TV Shows' })).toEqual({
      ...AUTO,
      category: 'TV Shows',
      save_path: '/downloads/TV Shows',
    })
  })

  it('keeps the folder of a move whose folder is unknown, until the poll has it', () => {
    expect(withCategory(AUTO, 'TV Shows', { kind: 'move', folder: '' })).toEqual({ ...AUTO, category: 'TV Shows' })
  })

  it('turns automatic management off when qBittorrent does', () => {
    expect(withCategory(AUTO, 'TV Shows', { kind: 'toManual', folder: AUTO.save_path })).toEqual({
      ...AUTO,
      category: 'TV Shows',
      auto_tmm: false,
    })
  })

  it('changes only the category of a torrent whose files stay', () => {
    expect(withCategory(AUTO, '', { kind: 'stay', folder: AUTO.save_path })).toEqual({ ...AUTO, category: '' })
  })
})

describe('autoManagementOn', () => {
  const MANUAL = torrent('manual', { category: 'Movies', save_path: '/media', content_path: '/media/Dune' })

  it('moves the files to the category’s folder', () => {
    expect(autoManagementOn(MANUAL, LOCATIONS)).toEqual({ kind: 'move', folder: '/downloads/movies' })
  })

  it('moves them to the default save path for a torrent without a category', () => {
    expect(autoManagementOn({ ...MANUAL, category: '' }, LOCATIONS)).toEqual({ kind: 'move', folder: '/downloads' })
  })

  it('moves them whatever qBittorrent’s preferences say about a category change', () => {
    expect(autoManagementOn(MANUAL, { ...LOCATIONS, relocateOnCategoryChange: false })).toEqual({
      kind: 'move',
      folder: '/downloads/movies',
    })
  })

  it('leaves them where they are when that is the category’s folder already', () => {
    expect(autoManagementOn({ ...MANUAL, save_path: '/downloads/movies/', content_path: '/downloads/movies/Dune' }, LOCATIONS)).toEqual({
      kind: 'stay',
      folder: '/downloads/movies/',
    })
  })

  it('moves an incomplete torrent’s files kept in a folder of its own, its save path the category’s folder', () => {
    // A download path set on the torrent itself, which turning automatic management on drops.
    const own = { ...MANUAL, save_path: '/downloads/movies', progress: 0.4, content_path: '/scratch/Dune' }
    expect(autoManagementOn(own, LOCATIONS)).toEqual({ kind: 'move', folder: '/downloads/movies' })
    expect(autoManagementOn({ ...own, content_path: '/downloads/movies/Dune' }, LOCATIONS).kind).toBe('stay')
    expect(autoManagementOn({ ...own, content_path: '' }, LOCATIONS).kind).toBe('stay')
  })

  it('says a move to no folder it names when qBittorrent’s default save path is unknown', () => {
    expect(autoManagementOn({ ...MANUAL, category: 'TV Shows' }, { ...LOCATIONS, defaultPath: '' })).toEqual({
      kind: 'move',
      folder: '',
    })
  })

  it('keeps an incomplete torrent in the folder for incomplete downloads until it’s complete', () => {
    const incomplete = { ...MANUAL, progress: 0.4 }
    expect(autoManagementOn(incomplete, { ...LOCATIONS, downloadPath: true })).toEqual({
      kind: 'incomplete',
      folder: '/downloads/movies',
    })
    // Without that folder, or once complete, the files go to the category's.
    expect(autoManagementOn(incomplete, LOCATIONS).kind).toBe('move')
    expect(autoManagementOn({ ...MANUAL, progress: 1 }, { ...LOCATIONS, downloadPath: true }).kind).toBe('move')
  })

  it('reads the category’s own setting for incomplete downloads over qBittorrent’s', () => {
    const incomplete = { ...MANUAL, progress: 0.4 }
    const own = (download_path: string | false) => ({
      ...LOCATIONS,
      downloadPath: download_path === false,
      categories: [{ name: 'Movies', savePath: '/downloads/movies', download_path }],
    })
    expect(autoManagementOn(incomplete, own('/downloads/incomplete')).kind).toBe('incomplete')
    expect(autoManagementOn(incomplete, own(false)).kind).toBe('move')
  })
})

describe('withAutoManagement', () => {
  const MANUAL = torrent('manual', { category: 'Movies', save_path: '/media', content_path: '/media/Dune' })

  it('turns it on with the folder the files go to', () => {
    expect(withAutoManagement(MANUAL, true, { kind: 'move', folder: '/downloads/movies' })).toMatchObject({
      auto_tmm: true,
      save_path: '/downloads/movies',
    })
  })

  it('keeps the save path when the folder isn’t known', () => {
    expect(withAutoManagement(MANUAL, true, { kind: 'move', folder: '' })).toMatchObject({ auto_tmm: true, save_path: '/media' })
  })

  it('turns it off and leaves the files where they are', () => {
    const auto = { ...MANUAL, auto_tmm: true }
    expect(withAutoManagement(auto, false, { kind: 'move', folder: '/downloads/movies' })).toMatchObject({
      auto_tmm: false,
      save_path: '/media',
    })
  })
})
