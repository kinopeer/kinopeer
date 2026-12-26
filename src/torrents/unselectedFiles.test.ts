import { describe, expect, it } from 'vitest'
import type { TorrentFile } from '../api/qbittorrent'
import { bytesOnDisk, filesFolder, foldersOnDisk, losingPiece, pathsOnDisk, placeOnDisk, sharedWith, torrentsAround, unselectedOnDisk } from './unselectedFiles'

const file = (over: Partial<TorrentFile> = {}): TorrentFile => ({
  index: 0,
  name: 'Show/E01.mkv',
  size: 1000,
  progress: 1,
  priority: 0,
  piece_range: [0, 100],
  ...over,
})

describe('bytesOnDisk', () => {
  it('is what’s downloaded of the file, whole or in part', () => {
    expect(bytesOnDisk(file())).toBe(1000)
    expect(bytesOnDisk(file({ progress: 0.5 }))).toBe(500)
    expect(bytesOnDisk(file({ progress: 0 }))).toBe(0)
  })

  it('leaves out what may be only the two pieces it shares with its neighbours', () => {
    // 10 pieces of its own between the shared two: those two are at most a tenth of the file each.
    expect(bytesOnDisk(file({ piece_range: [0, 11], progress: 0.2 }))).toBe(0)
    expect(bytesOnDisk(file({ piece_range: [0, 11], progress: 0.21 }))).toBe(210)
  })

  it('leaves out a file with no piece of its own, which may never have been on disk, and takes a whole one with a single piece', () => {
    expect(bytesOnDisk(file({ piece_range: [4, 4] }))).toBe(0)
    expect(bytesOnDisk(file({ piece_range: [4, 5] }))).toBe(0)
    expect(bytesOnDisk(file({ piece_range: [4, 6] }))).toBe(1000)
    expect(bytesOnDisk(file({ piece_range: [4, 6], progress: 0.99 }))).toBe(0)
  })
})

describe('bytesOnDisk without the file’s pieces', () => {
  it('is none, since there’s nothing to tell its own data by', () => {
    expect(bytesOnDisk(file({ piece_range: undefined }))).toBe(0)
  })
})

describe('unselectedOnDisk', () => {
  it('is the files not selected that have data on disk', () => {
    const watched = file({ index: 1 })
    expect(unselectedOnDisk([file({ index: 0, priority: 1 }), watched, file({ index: 2, progress: 0 }), file({ index: 3, priority: 6 })])).toEqual([watched])
  })
})

describe('losingPiece', () => {
  const deleted = file({ index: 1, piece_range: [10, 20] })
  it.each<[string, Partial<TorrentFile>, boolean]>([
    ['its last piece is the deleted one’s first', { piece_range: [0, 10] }, true],
    ['its first piece is the deleted one’s last', { piece_range: [20, 30] }, true],
    ['it has no piece of the deleted one before it', { piece_range: [0, 9] }, false],
    ['it has no piece of the deleted one after it', { piece_range: [21, 30] }, false],
    ['it isn’t selected', { piece_range: [0, 10], priority: 0 }, true],
    ['it isn’t whole, so it’s named and placed as such already', { piece_range: [0, 10], progress: 0.99 }, false],
    ['its pieces aren’t said', { piece_range: undefined }, true],
  ])('is the whole files that stay and have a piece of one deleted: %s', (_case, over, loses) => {
    const kept = file({ priority: 1, ...over })
    expect(losingPiece([kept, deleted], [deleted])).toEqual(loses ? [kept] : [])
  })
})

describe('filesFolder', () => {
  it.each([
    ['under the torrent’s own folder', '/downloads/tv/Show', ['Show/a.mkv', 'Show/S1/b.mkv'], '/downloads/tv/'],
    ['in the folder for incomplete downloads', '/incomplete/Show', ['Show/a.mkv', 'Show/b.mkv'], '/incomplete/'],
    ['in no folder of their own', '/downloads/flat', ['a.mkv', 'b.mkv'], '/downloads/flat/'],
    ['in several folders', '/downloads/flat', ['S1/a.mkv', 'S2/b.mkv'], '/downloads/flat/'],
    ['some in a folder, some not', '/downloads/flat', ['S1/a.mkv', 'b.mkv'], '/downloads/flat/'],
    ['a torrent of one file', '/downloads/Movie.mkv', ['Movie.mkv'], '/downloads/'],
    ['a torrent of one file in a folder', '/downloads/Movie/Movie.mkv', ['Movie/Movie.mkv'], '/downloads/'],
  ])('is where the files are: %s', (_case, contentPath, names, folder) => {
    expect(filesFolder(contentPath, names)).toBe(folder)
  })

  it.each([
    ['the content path ends otherwise', '/downloads/Other', ['Show/a.mkv', 'Show/b.mkv']],
    ['it only ends in the same letters', '/downloads/My Show', ['Show/a.mkv', 'Show/b.mkv']],
    ['there’s no content path yet', '', ['Show/a.mkv', 'Show/b.mkv']],
    // As qBittorrent writes it there, while the names keep their "/".
    ['it’s on Windows', 'D:\\Downloads\\Show', ['Show/a.mkv', 'Show/b.mkv']],
    ['it’s on Windows, the files in no folder of their own', 'D:\\Downloads\\flat', ['a.mkv', 'b.mkv']],
    ['it isn’t a full path', 'downloads/Show', ['Show/a.mkv', 'Show/b.mkv']],
    ['there are no files', '/downloads/Show', []],
  ])('isn’t known when %s', (_case, contentPath, names) => {
    expect(filesFolder(contentPath, names)).toBeUndefined()
  })
})

describe('pathsOnDisk and foldersOnDisk', () => {
  it('are the file’s name, with .!qB, and both in .unwanted beside it, and the folders those are in', () => {
    expect(pathsOnDisk('Show/S1/a.mkv')).toEqual(['Show/S1/a.mkv', 'Show/S1/a.mkv.!qB', 'Show/S1/.unwanted/a.mkv', 'Show/S1/.unwanted/a.mkv.!qB'])
    expect(pathsOnDisk('a.mkv')).toEqual(['a.mkv', 'a.mkv.!qB', '.unwanted/a.mkv', '.unwanted/a.mkv.!qB'])
    expect(foldersOnDisk(['a.mkv', 'S1/b.mkv', 'S1/c.mkv'])).toEqual(['', '.unwanted/', 'S1/', 'S1/.unwanted/'])
  })
})

describe('placeOnDisk', () => {
  it.each(pathsOnDisk('S1/a.mkv'))('is the one path that’s there: %s', (path) => {
    expect(placeOnDisk('S1/a.mkv', new Set([path, 'S1/b.mkv', 'S2/a.mkv', 'S1/a.mkv.nfo']))).toBe(path)
  })

  it('isn’t known when none is there, or a second one, which may be somebody else’s', () => {
    expect(placeOnDisk('S1/a.mkv', new Set(['S1/b.mkv']))).toBeUndefined()
    expect(placeOnDisk('S1/a.mkv', new Set(['S1/a.mkv', 'S1/a.mkv.!qB']))).toBeUndefined()
    expect(placeOnDisk('S1/a.mkv', new Set(['S1/a.mkv', 'S1/.unwanted/a.mkv']))).toBeUndefined()
  })
})

describe('torrentsAround', () => {
  it('is the other torrents at or above one of the paths, whatever the case or the accents’ form', () => {
    const torrents = [
      { hash: 'own', content_path: '/downloads/Show' },
      { hash: 'same', content_path: '/downloads/show' },
      { hash: 'above', content_path: '/downloads' },
      { hash: 'file', content_path: '/downloads/Show/Café.mkv' },
      { hash: 'sibling', content_path: '/downloads/Show 2' },
      { hash: 'other file', content_path: '/downloads/Show/b.mkv' },
      { hash: 'no metadata', content_path: '' },
    ]
    expect(torrentsAround(torrents, 'own', ['/downloads/Show/Cafe\u0301.mkv']).map((torrent) => torrent.hash)).toEqual(['same', 'above', 'file'])
    // Around one of the files is enough.
    expect(torrentsAround(torrents, 'own', ['/downloads/Show/a.mkv', '/downloads/Show/b.mkv']).map((torrent) => torrent.hash)).toContain('other file')
  })
})

describe('sharedWith', () => {
  const paths = ['/downloads/Show/a.mkv', '/downloads/Show/b.mkv']
  it('is the first torrent with one of the files, or whose files aren’t known', () => {
    const at = (hash: string, content_path: string) => ({ hash, content_path })
    const none = { torrent: at('none', '/downloads/Show'), files: ['/downloads/Show/c.mkv', '/downloads/Show/a.mkv.nfo'] }
    expect(sharedWith(paths, [none])).toBeUndefined()
    expect(sharedWith(paths, [none, { torrent: at('same', '/downloads/show'), files: ['/downloads/show/B.mkv'] }])?.hash).toBe('same')
    expect(sharedWith(paths, [none, { torrent: at('unread', '/downloads/show'), files: undefined }])?.hash).toBe('unread')
    expect(sharedWith(paths, [{ torrent: at('elsewhere', '/downloads/Show/Extras'), files: undefined }])).toBeUndefined()
  })
})
