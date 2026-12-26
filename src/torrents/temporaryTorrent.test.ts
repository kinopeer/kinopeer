import { describe, expect, it } from 'vitest'
import { temporaryTorrent } from './temporaryTorrent'
import { readTorrentFile } from './torrentFile'

const GB = 1024 ** 3
const text = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)

describe('temporaryTorrent', () => {
  it('describes exactly the files given, and names the hash qBittorrent lists it by', async () => {
    const files = [
      { path: 'Show/Season 1/Show.S01E01.mkv', size: 3 * GB },
      { path: 'Show/Season 1/.unwanted/Серия 2 é.mkv', size: 5 },
    ]
    const made = await temporaryTorrent('Kinopeer 1', files)
    const read = await readTorrentFile(made.bytes)
    expect(read).toEqual({ infoHash: made.hash, name: 'Kinopeer 1', files, totalSize: 3 * GB + 5, multiFile: true })
  })

  it('puts a single file in the folder of the torrent’s name too, so both are added the same way', async () => {
    const made = await temporaryTorrent('Kinopeer 1', [{ path: 'Movie.mkv', size: 1 }])
    expect(await readTorrentFile(made.bytes)).toMatchObject({ files: [{ path: 'Movie.mkv', size: 1 }], multiFile: true })
  })

  it('has one hash per piece, the last piece a part of one', async () => {
    const pieces = async (size: number) => /6:pieces(\d+):/.exec(text((await temporaryTorrent('n', [{ path: 'a', size }])).bytes))?.[1]
    expect(await pieces(16 * 1024 ** 2)).toBe('20')
    expect(await pieces(16 * 1024 ** 2 + 1)).toBe('40')
  })

  it('is another torrent each time, the same files or not, so no page takes another’s for its own', async () => {
    const files = [{ path: 'Movie.mkv', size: 1 }]
    expect((await temporaryTorrent('n', files)).hash).not.toBe((await temporaryTorrent('n', files)).hash)
  })

  it('writes the dictionaries’ keys in order, which bencode requires', async () => {
    const { bytes } = await temporaryTorrent('n', [{ path: 'a/b', size: 7 }])
    expect(text(bytes).replace(/(6:pieces20:)[^]{20}/, '$1')).toBe('d4:infod5:filesld6:lengthi7e4:pathl1:a1:beee4:name1:n12:piece lengthi16777216e6:pieces20:7:privatei1eee')
  })
})
