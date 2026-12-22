import { describe, expect, it } from 'vitest'
import type { SaveLocations } from '../api/qbittorrent'
import { addFolder, categoryFolder, inFolder, inIncompleteFolder, isAbsolute, knownFolders, sameFolder } from './folders'

const locations = (fields: Partial<SaveLocations> = {}): SaveLocations => ({
  categories: [],
  defaultPath: '/downloads',
  categoryPaths: true,
  subcategories: false,
  relocateOnCategoryChange: true,
  downloadPath: false,
  ...fields,
})

describe('isAbsolute', () => {
  it('takes a path from the root or from a Windows drive', () => {
    expect(isAbsolute('/media/movies')).toBe(true)
    expect(isAbsolute('D:\\Movies')).toBe(true)
    expect(isAbsolute('d:/Movies')).toBe(true)
  })

  it('doesn’t take a relative path, a bare drive or ~, which qBittorrent doesn’t expand', () => {
    expect(isAbsolute('Movies')).toBe(false)
    expect(isAbsolute('./Movies')).toBe(false)
    expect(isAbsolute('D:Movies')).toBe(false)
    expect(isAbsolute('~/Movies')).toBe(false)
  })
})

describe('categoryFolder', () => {
  it('keeps an absolute category path', () => {
    const where = locations({ categories: [{ name: 'Movies', savePath: '/media/movies' }] })
    expect(categoryFolder('Movies', where)).toBe('/media/movies')
    const windows = locations({ defaultPath: 'C:\\Downloads', categories: [{ name: 'Movies', savePath: 'D:\\Movies' }] })
    expect(categoryFolder('Movies', windows)).toBe('D:\\Movies')
  })

  it('puts a relative category path under the default save path, as qBittorrent does', () => {
    const where = locations({ defaultPath: '/downloads/', categories: [{ name: 'Movies', savePath: 'films/hd' }] })
    expect(categoryFolder('Movies', where)).toBe('/downloads/films/hd')
    const windows = locations({ defaultPath: 'C:\\Downloads', categories: [{ name: 'Movies', savePath: 'films/hd' }] })
    expect(categoryFolder('Movies', windows)).toBe('C:\\Downloads\\films\\hd')
  })

  it('takes a backslash as a separator under a Windows folder, and as part of a folder’s name elsewhere', () => {
    const categories = [{ name: 'Movies', savePath: 'films\\hd' }]
    expect(categoryFolder('Movies', locations({ defaultPath: 'C:\\Downloads', categories }))).toBe('C:\\Downloads\\films\\hd')
    expect(categoryFolder('Movies', locations({ defaultPath: '/downloads', categories }))).toBe('/downloads/films\\hd')
    expect(categoryFolder('Movies', locations({ defaultPath: '/media/a\\b', categories }))).toBe('/media/a\\b/films\\hd')
    expect(categoryFolder('Movies', locations({ defaultPath: '/media/a\\', categories }))).toBe('/media/a\\/films\\hd')
  })

  it('leaves one separator where a folder’s end or a relative path repeats them', () => {
    const where = locations({ defaultPath: '/downloads//', categories: [{ name: 'Movies', savePath: 'films//hd' }] })
    expect(categoryFolder('Movies', where)).toBe('/downloads/films/hd')
    const windows = locations({ defaultPath: 'C:\\Downloads\\\\', categories: [{ name: 'Movies', savePath: 'films\\\\hd' }] })
    expect(categoryFolder('Movies', windows)).toBe('C:\\Downloads\\films\\hd')
  })

  it('names the folder of a category without a path after the category, made valid as qBittorrent does', () => {
    const where = locations({ categories: [{ name: 'TV', savePath: '' }, { name: 'A:B*?C', savePath: '' }] })
    expect(categoryFolder('TV', where)).toBe('/downloads/TV')
    expect(categoryFolder('A:B*?C', where)).toBe('/downloads/A B C')
  })

  it('keeps a subcategory’s folder under its parent’s with subcategories on, and its whole name without', () => {
    const categories = [
      { name: 'Movies', savePath: '/media/movies' },
      { name: 'Movies/HD', savePath: '' },
    ]
    expect(categoryFolder('Movies/HD', locations({ categories, subcategories: true }))).toBe('/media/movies/HD')
    expect(categoryFolder('Movies/HD', locations({ categories }))).toBe('/downloads/Movies/HD')
    const windows = locations({ defaultPath: 'C:\\Downloads', categories })
    expect(categoryFolder('Movies/HD', windows)).toBe('C:\\Downloads\\Movies\\HD')
  })

  it('can’t place a relative path without the default save path', () => {
    expect(categoryFolder('TV', locations({ defaultPath: '', categories: [{ name: 'TV', savePath: '' }] }))).toBe('')
  })
})

describe('addFolder', () => {
  const where = locations({ categories: [{ name: 'TV', savePath: '/media/tv' }] })

  it('is the category’s folder when qBittorrent uses category folders for new torrents', () => {
    expect(addFolder('TV', where)).toBe('/media/tv')
  })

  it('is the default save path in qBittorrent’s default manual mode, or without a category', () => {
    expect(addFolder('TV', { ...where, categoryPaths: false })).toBe('/downloads')
    expect(addFolder('', where)).toBe('/downloads')
  })
})

describe('inFolder', () => {
  it.each([
    ['/downloads/temp/Dune (2021)', '/downloads/temp', true],
    ['/downloads/temp/Dune.mkv', '/downloads/temp/', true],
    ['/downloads/temp', '/downloads/temp', true],
    ['/downloads/movies/Dune (2021)', '/downloads/temp', false],
    // Only a whole folder's name: not one that starts the same.
    ['/downloads/temporary/Dune', '/downloads/temp', false],
    ['/anything', '/', true],
    ['D:\\Temp\\Dune', 'D:\\Temp', true],
    ['D:\\Temp/Dune', 'D:\\Temp', true],
    ['D:\\Temporary\\Dune', 'D:\\Temp', false],
    // No metadata yet: qBittorrent names no content path.
    ['', '/downloads/temp', false],
    ['/downloads/temp/Dune', '', false],
  ])('says %j is in %j: %s', (path, folder, inside) => {
    expect(inFolder(path, folder)).toBe(inside)
  })
})

describe('inIncompleteFolder', () => {
  it.each([
    ['in the folder for incomplete downloads, apart', '/data/incomplete/Dune', '/data/movies', '/data/incomplete', true],
    ['moved to its save path', '/data/movies/Dune', '/data/movies', '/data/incomplete', false],
    ['in the folder for incomplete downloads inside the save path', '/downloads/temp/Dune', '/downloads', '/downloads/temp', true],
    ['moved, the folder for incomplete downloads inside the save path', '/downloads/Dune', '/downloads', '/downloads/temp', false],
    ['in the folder for incomplete downloads around the save path', '/downloads/Dune', '/downloads/movies', '/downloads', true],
    ['moved, the save path inside the folder for incomplete downloads', '/downloads/movies/Dune', '/downloads/movies', '/downloads', false],
    ['the same folder for both', '/downloads/Dune', '/downloads/', '/downloads', false],
    ['no metadata yet', '', '/data/movies', '/data/incomplete', false],
    ['no folder for incomplete downloads', '/data/movies/Dune', '/data/movies', '', false],
  ])('%s: %s', (_, content, savePath, downloadPath, inside) => {
    expect(inIncompleteFolder(content, savePath, downloadPath)).toBe(inside)
  })
})

describe('sameFolder', () => {
  it('keeps the root, which is all separator', () => {
    expect(sameFolder('/')).toBe('/')
  })
})

describe('knownFolders', () => {
  it('lists the default save path, then each category’s folder once', () => {
    const categories = [
      { name: 'Movies', savePath: '/media/movies' },
      { name: 'Other', savePath: '' },
      { name: 'Misc', savePath: '/downloads/' },
      { name: 'Films', savePath: '/media/movies/' },
    ]
    expect(knownFolders(locations({ categories }))).toEqual(['/downloads', '/media/movies', '/downloads/Other'])
  })

  it('takes a trailing backslash for a separator only on a Windows folder', () => {
    const windows = [{ name: 'A', savePath: 'D:\\Movies' }, { name: 'B', savePath: 'D:\\Movies\\' }]
    expect(knownFolders(locations({ categories: windows }))).toEqual(['/downloads', 'D:\\Movies'])
    const posix = [{ name: 'A', savePath: '/media/a' }, { name: 'B', savePath: '/media/a\\' }]
    expect(knownFolders(locations({ categories: posix }))).toEqual(['/downloads', '/media/a', '/media/a\\'])
  })

  it('offers the categories’ folders in manual mode too, as places to move to', () => {
    const categories = [{ name: 'TV', savePath: '/media/tv' }]
    expect(knownFolders(locations({ categories, categoryPaths: false }))).toEqual(['/downloads', '/media/tv'])
  })

  it('is empty when qBittorrent told nothing', () => {
    expect(knownFolders(locations({ defaultPath: '' }))).toEqual([])
  })
})
