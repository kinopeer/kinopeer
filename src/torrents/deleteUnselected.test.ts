import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { AddTorrentOptions, Torrent, TorrentFile } from '../api/qbittorrent'
import { torrent } from '../test/fixtures'
import { RECHECK_TAG, awaitsRecheck, cancelDeletion, deleteUnselected, planDeletion, temporaryFor, withRecheck } from './deleteUnselected'
import { readTorrentFile } from './torrentFile'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  addTags: vi.fn(),
  addTorrents: vi.fn(),
  deleteTorrents: vi.fn(),
  getAppVersion: vi.fn(),
  getFileSettings: vi.fn(),
  getFolderFiles: vi.fn(),
  getTorrentFiles: vi.fn(),
  getTorrents: vi.fn(),
  removeTags: vi.fn(),
}))
const { addTags, addTorrents, deleteTorrents, getAppVersion, getFileSettings, getFolderFiles, getTorrentFiles, getTorrents, removeTags } = vi.mocked(api)

const TEMPORARY = 'kinopeer:temporary'
const file = (index: number, name: string, over: Partial<TorrentFile> = {}): TorrentFile => ({
  index,
  name,
  size: 1000,
  progress: 1,
  priority: 0,
  piece_range: [index * 100, index * 100 + 99],
  ...over,
})
const E1 = file(0, 'Show/S1/E1.mkv')
const E2 = file(1, 'Show/S1/E2.mkv', { progress: 0.5 })
const E3 = file(2, 'Show/S1/E3.mkv', { priority: 1 })

/** What the qBittorrent below has: its torrents with their files, what's on disk by folder, and what was asked of it that changes something. */
let torrents: Torrent[]
let files: Record<string, TorrentFile[]>
let disk: Record<string, string[] | undefined>
let calls: string[]
/** What becomes of a temporary torrent as it's added. */
let added: (made: Torrent, its: TorrentFile[]) => void

const show = () => torrents.find((item) => item.hash === 'show')!

async function add({ files: [made] = [], name, savePath, tags }: AddTorrentOptions): Promise<void> {
  const read = await readTorrentFile(new Uint8Array(await made.arrayBuffer()))
  calls.push(`add ${read.files.map((item) => `${item.path} ${item.size}`).join(', ')}`)
  const own = torrent(read.infoHash, { name, save_path: savePath!.replace(/\/$/, ''), tags: tags!.join(), state: 'missingFiles', progress: 0 })
  // As qBittorrent names them, without what it adds on disk.
  const its = read.files.map((item, index) => file(index, item.path.replace('.unwanted/', '').replace(/\.!qB$/, ''), { size: item.size, priority: 1, progress: 0 }))
  added(own, its)
  torrents.push(own)
  files[own.hash] = its
}

beforeEach(() => {
  vi.resetAllMocks()
  // Its waits run at once, one timer after the other.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setTimerTickMode('nextTimerAsync')
  torrents = [
    torrent('first', { name: 'First', content_path: '/films/First', state: 'stoppedDL' }),
    torrent('show', { name: 'Show', content_path: '/downloads/Show', state: 'stoppedDL' }),
  ]
  files = { show: [E1, E2, E3] }
  disk = { '/downloads/Show/S1/': ['E1.mkv', 'E2.mkv', 'E3.mkv'] }
  calls = []
  added = () => {}
  getTorrents.mockImplementation(async ({ hashes, temporary } = {}) => {
    if (!temporary) throw new Error('the temporary ones left out')
    return torrents.filter((item) => !hashes || hashes.includes(item.hash))
  })
  getTorrentFiles.mockImplementation(async (hash) => files[hash] ?? [])
  getFolderFiles.mockImplementation(async (folder) => disk[folder])
  getFileSettings.mockResolvedValue({ incompleteExtension: false, toTrash: false })
  getAppVersion.mockResolvedValue('v5.2.0')
  addTorrents.mockImplementation(add)
  addTags.mockImplementation(async (hashes, tags) => {
    calls.push(`tag ${hashes} ${tags}`)
    show().tags = tags.join()
  })
  removeTags.mockImplementation(async (hashes, tags) => {
    calls.push(`untag ${hashes} ${tags}`)
    show().tags = ''
  })
  deleteTorrents.mockImplementation(async (hashes, withFiles) => {
    calls.push(`delete ${hashes.map((hash) => torrents.find((item) => item.hash === hash)?.name)} ${withFiles ? 'with files' : 'alone'}`)
    torrents = torrents.filter((item) => !hashes.includes(item.hash))
  })
  return () => vi.useRealTimers()
})

describe('planDeletion', () => {
  it('is the files shown that aren’t selected and are on disk, where they are', async () => {
    disk = { '/downloads/Show/S1/': ['E2.mkv.!qB', 'E3.mkv'], '/downloads/Show/S1/.unwanted/': ['E1.mkv'] }
    getFileSettings.mockResolvedValue({ incompleteExtension: true, toTrash: true })
    expect(await planDeletion('show', [E1, E2, E3])).toEqual({
      files: [E1, E2],
      bytes: 1500,
      left: [],
      shared: [],
      toTrash: true,
      neighborsMove: false,
      folder: '/downloads/',
      paths: ['Show/S1/.unwanted/E1.mkv', 'Show/S1/E2.mkv.!qB'],
      contentPath: '/downloads/Show',
      leftovers: [],
    })
  })

  it('leaves out a file that wasn’t shown, or whose place has another name by now', async () => {
    expect((await planDeletion('show', [E2])).files).toEqual([E2])
    expect((await planDeletion('show', [E1, { ...E2, name: 'Show/S1/Old.mkv' }])).files).toEqual([E1])
  })

  it('leaves a file alone, and says which, when another with one of its names is beside it or none is there', async () => {
    disk = { '/downloads/Show/S1/': ['E1.mkv', 'E1.mkv.!qB'] }
    expect(await planDeletion('show', [E1, E2])).toMatchObject({ files: [], bytes: 0, left: [E1, E2] })
  })

  it('goes by the names on a qBittorrent that doesn’t say what’s in a folder, but for incomplete files while it marks them', async () => {
    disk = {}
    getAppVersion.mockResolvedValue('v4.6.7')
    expect(await planDeletion('show', [E1, E2])).toMatchObject({ paths: ['Show/S1/E1.mkv', 'Show/S1/E2.mkv'], left: [] })
    getFileSettings.mockResolvedValue({ incompleteExtension: true, toTrash: false })
    expect(await planDeletion('show', [E1, E2])).toMatchObject({ paths: ['Show/S1/E1.mkv'], left: [E2] })
  })

  it('leaves the files alone when a qBittorrent that can say what’s in a folder didn’t', async () => {
    disk = {}
    expect(await planDeletion('show', [E1, E2])).toMatchObject({ files: [], left: [E1, E2] })
    // A version that says nothing, and one that couldn't be asked.
    getAppVersion.mockResolvedValueOnce('dev')
    expect(await planDeletion('show', [E1, E2])).toMatchObject({ files: [], left: [E1, E2] })
    getAppVersion.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(planDeletion('show', [E1, E2])).rejects.toThrow('Failed to fetch')
  })

  it('refuses while a recheck after an earlier deletion is still to come, but for one that was cut off', async () => {
    show().tags = RECHECK_TAG
    await expect(planDeletion('show', [E1])).rejects.toMatchObject({ reason: 'changed' })
    torrents.push(torrent('old', { name: api.temporaryName('show'), tags: TEMPORARY }))
    expect(await planDeletion('show', [E1])).toMatchObject({ files: [E1], leftovers: ['old'] })
  })

  it('leaves the files another torrent has, on disk or by their names, or may have, not saying its files, and says whose', async () => {
    const other = torrent('other', { name: 'Other', content_path: '/downloads/Show/S1' })
    torrents.push(other)
    files.other = [file(0, 'S1/E9.mkv'), file(1, 'S1/E8.mkv')]
    expect(await planDeletion('show', [E1, E2])).toMatchObject({ files: [E1, E2], shared: [] })

    files.other = [file(0, 'S1/E9.mkv'), file(1, 'S1/E1.mkv')]
    const one = { files: [E2], paths: ['Show/S1/E2.mkv'], bytes: 500, left: [], shared: [{ by: other, files: [E1] }] }
    expect(await planDeletion('show', [E1, E2])).toMatchObject(one)
    // Ours is in .unwanted, theirs may have any of its names.
    disk = { '/downloads/Show/S1/': ['E2.mkv'], '/downloads/Show/S1/.unwanted/': ['E1.mkv'] }
    expect(await planDeletion('show', [E1, E2])).toMatchObject(one)
    // Theirs is the one file, at the plain name.
    other.content_path = '/downloads/Show/S1/E1.mkv'
    files.other = [file(0, 'E1.mkv')]
    expect(await planDeletion('show', [E1, E2])).toMatchObject(one)
    files.other = []
    expect(await planDeletion('show', [E1, E2])).toMatchObject(one)
    other.content_path = '/downloads/Show/S1'
    expect(await planDeletion('show', [E1, E2])).toMatchObject({ files: [], paths: [], bytes: 0, shared: [{ by: other, files: [E1, E2] }] })

    // Kinopeer's own, left by a deletion that was cut off.
    other.tags = TEMPORARY
    expect(await planDeletion('show', [E1, E2])).toMatchObject({ files: [E1, E2], shared: [] })
  })

  it('says each torrent that has some of the files with those', async () => {
    const [first, second] = ['E1', 'E2'].map((name) => torrent(name, { name, content_path: `/downloads/Show/S1/${name}.mkv` }))
    torrents.push(second, first)
    files.E1 = [file(0, 'E1.mkv')]
    files.E2 = [file(0, 'E2.mkv')]
    expect((await planDeletion('show', [E1, E2])).shared).toEqual([
      { by: first, files: [E1] },
      { by: second, files: [E2] },
    ])
  })

  it.each<[string, () => void, string]>([
    ['the torrent is gone', () => (torrents = []), 'changed'],
    ['its files are being read', () => (show().state = 'checkingDL'), 'changed'],
    ['none of the files shown is left to delete', () => (files.show = [{ ...E1, priority: 1 }, E2, E3]), 'changed'],
    ['its folder isn’t the one its files say', () => (show().content_path = '/downloads/Other'), 'place'],
    ['qBittorrent runs on Windows', () => (show().content_path = 'D:\\Downloads\\Show'), 'windows'],
    ['qBittorrent runs on Windows, the files on another computer', () => (show().content_path = '\\\\server\\share\\Show'), 'windows'],
  ])('refuses when %s', async (_case, change, reason) => {
    change()
    await expect(planDeletion('show', [E1])).rejects.toMatchObject({ reason })
  })
})

describe('planDeletion’s neighborsMove', () => {
  // E3, whole and selected, begins in E2's last piece.
  const beside = file(2, 'Show/S1/E3.mkv', { priority: 1, piece_range: [199, 299] })
  it.each<[string, () => void, boolean]>([
    ['neither setting is on', () => {}, false],
    ['incomplete files are marked', () => getFileSettings.mockResolvedValue({ incompleteExtension: true, toTrash: false }), true],
    ['the torrent has a folder for incomplete downloads', () => (show().download_path = '/incomplete'), true],
    ['incomplete files are marked, it isn’t selected either', () => {
      files.show = [E1, E2, { ...beside, priority: 0 }]
      getFileSettings.mockResolvedValue({ incompleteExtension: true, toTrash: false })
    }, true],
    ['the torrent has a folder for incomplete downloads, but it isn’t selected, so nothing is to come', () => {
      files.show = [E1, E2, { ...beside, priority: 0 }]
      show().download_path = '/incomplete'
    }, false],
    ['that folder is the save path', () => Object.assign(show(), { save_path: '/downloads', download_path: '/downloads/' }), false],
    ['nothing shares a piece, but a selected file is still to come', () => {
      files.show = [E1, E2, { ...beside, progress: 0, piece_range: [200, 299] }]
      show().download_path = '/incomplete'
    }, true],
    ['the torrent is in that folder already', () => {
      Object.assign(show(), { download_path: '/incomplete', content_path: '/incomplete/Show' })
      disk = { '/incomplete/Show/S1/': ['E1.mkv', 'E2.mkv', 'E3.mkv'] }
    }, false],
  ])('says whether a whole file kept beside those deleted may be renamed or moved: %s', async (_case, set, moves) => {
    files.show = [E1, E2, beside]
    set()
    expect(await planDeletion('show', [E1, E2])).toMatchObject({ files: [E1, E2], neighborsMove: moves })
  })

  it('goes by the files deleted, not those that stay', async () => {
    files.show = [E1, E2, beside]
    disk = { '/downloads/Show/S1/': ['E1.mkv', 'E3.mkv'] }
    show().download_path = '/incomplete'
    expect(await planDeletion('show', [E1, E2])).toMatchObject({ files: [E1], left: [E2], neighborsMove: false })
  })
})

describe('deleteUnselected', () => {
  it('sends nothing when qBittorrent runs on Windows', async () => {
    show().content_path = 'D:\\Downloads\\Show'
    await expect(deleteUnselected('show', [E1])).rejects.toMatchObject({ reason: 'windows' })
    expect(calls).toEqual([])
  })

  it('has qBittorrent delete a torrent of exactly those files, each a byte too large, the recheck marked before', async () => {
    disk = { '/downloads/Show/S1/': ['E2.mkv.!qB', 'E3.mkv'], '/downloads/Show/S1/.unwanted/': ['E1.mkv'] }
    expect(await deleteUnselected('show', [E1, E2])).toEqual([E1, E2])
    expect(calls).toEqual([
      'add Show/S1/.unwanted/E1.mkv 1001, Show/S1/E2.mkv.!qB 1001',
      `tag show ${RECHECK_TAG}`,
      `delete ${api.temporaryName('show')} with files`,
    ])
    expect(addTorrents).toHaveBeenCalledWith(
      expect.objectContaining({ name: api.temporaryName('show'), savePath: '/downloads/', tags: [TEMPORARY], stopped: true, inPlace: true }),
    )
  })

  it.each([
    [1000, 2000],
    [2000, 1000],
  ])('waits for qBittorrent to look at the temporary torrent (%i ms) and have its files (%i ms)', async (looked, listed) => {
    let start = 0
    added = (made, own) => {
      start = Date.now()
      made.state = 'checkingResumeData'
      const its = own.splice(0)
      setTimeout(() => (made.state = 'missingFiles'), looked)
      setTimeout(() => own.push(...its), listed)
    }
    await deleteUnselected('show', [E1])
    expect(calls.at(-1)).toBe(`delete ${api.temporaryName('show')} with files`)
    expect(Date.now() - start).toBeGreaterThanOrEqual(2000)
    expect(Date.now() - start).toBeLessThan(3000)
  })

  it.each<[string, (made: Torrent, its: TorrentFile[]) => void]>([
    // As a version that finds it complete would: it renames the files first.
    ['doesn’t find its files missing', (made) => (made.state = 'stoppedUP')],
    ['puts it in another folder', (made) => (made.save_path = '/incomplete')],
    ['reads another name', (_made, its) => (its[0].name = 'E1.mkv')],
    ['reads another name for one of them', (_made, its) => (its[1].name = 'E2.mkv')],
    ['reads another number of files', (_made, its) => its.push(file(2, 'Show/S1/E3.mkv'))],
  ])('deletes nothing and takes the temporary torrent back when qBittorrent %s', async (_case, change) => {
    added = change
    await expect(deleteUnselected('show', [E1, E2])).rejects.toMatchObject({ reason: 'place' })
    expect(calls.slice(1)).toEqual([`delete ${api.temporaryName('show')} alone`])
  })

  it.each<[string, (made: Torrent, its: TorrentFile[]) => void]>([
    ['never looks at it', (made) => (made.state = 'checkingResumeData')],
    ['never says its files', (_made, its) => its.splice(0)],
    ['never lists it', (made) => (made.hash = 'elsewhere')],
  ])('says qBittorrent is slow, not that the files aren’t clear, and deletes nothing, when it %s', async (_case, change) => {
    added = change
    await expect(deleteUnselected('show', [E1, E2])).rejects.toMatchObject({ reason: 'slow' })
    expect(calls.slice(1)).toEqual([expect.stringMatching(/ alone$/)])
  })

  it.each<[string, () => void]>([
    ['a file was ticked again', () => (files.show = [E1, { ...E2, priority: 1 }, E3])],
    ['a file is at another place', () => (disk = { '/downloads/Show/S1/': ['E2.mkv'], '/downloads/Show/S1/.unwanted/': ['E1.mkv'] })],
    ['the torrent was moved', () => ((show().content_path = '/films/Show'), (disk = { '/films/Show/S1/': ['E1.mkv', 'E2.mkv'] }))],
  ])('deletes nothing when meanwhile %s', async (_case, change) => {
    added = change
    await expect(deleteUnselected('show', [E1, E2])).rejects.toMatchObject({ reason: 'changed' })
    expect(calls.slice(1)).toEqual([`delete ${api.temporaryName('show')} alone`])
  })

  it('deletes nothing when meanwhile another torrent was added over one of the files', async () => {
    added = () => {
      torrents.push(torrent('other', { name: 'Other', content_path: '/downloads/Show/S1/E1.mkv' }))
      files.other = [file(0, 'E1.mkv')]
    }
    await expect(deleteUnselected('show', [E1, E2])).rejects.toMatchObject({ reason: 'changed' })
    expect(calls.slice(1)).toEqual([`delete ${api.temporaryName('show')} alone`])
  })

  it('adds nothing when a file agreed to has to stay by now', async () => {
    disk = { '/downloads/Show/S1/': ['E1.mkv', 'E3.mkv'] }
    await expect(deleteUnselected('show', [E1, E2])).rejects.toMatchObject({ reason: 'changed' })
    expect(calls).toEqual([])
  })

  it('first ends an earlier deletion of these files, its mark before what it left, and adds nothing until that’s gone', async () => {
    show().tags = RECHECK_TAG
    torrents.push(torrent('old', { name: api.temporaryName('show'), tags: TEMPORARY }), torrent('others', { name: api.temporaryName('alien'), tags: TEMPORARY }))
    await deleteUnselected('show', [E1])
    expect(calls).toEqual([
      `untag show ${RECHECK_TAG}`,
      `delete ${api.temporaryName('show')} alone`,
      'add Show/S1/E1.mkv 1001',
      `tag show ${RECHECK_TAG}`,
      `delete ${api.temporaryName('show')} with files`,
    ])
    expect(show().tags).toBe(RECHECK_TAG)

    calls = []
    torrents.push(torrent('old', { name: api.temporaryName('show'), tags: TEMPORARY }), torrent('older', { name: api.temporaryName('show'), tags: TEMPORARY }))
    // Only one of the two goes.
    deleteTorrents.mockImplementation(async () => {
      calls.push('delete')
      torrents = torrents.filter((item) => item.hash !== 'old')
    })
    await expect(deleteUnselected('show', [E1])).rejects.toMatchObject({ reason: 'slow' })
    expect(calls).toEqual([`untag show ${RECHECK_TAG}`, 'delete'])
  })

  it.each<[string, () => void]>([
    ['qBittorrent never looks at its torrent', () => (added = (made) => (made.state = 'checkingResumeData'))],
    ['its torrent can’t be added', () => addTorrents.mockRejectedValueOnce(new TypeError('Failed to fetch'))],
    ['the torrent can’t be marked', () => addTags.mockRejectedValueOnce(new TypeError('Failed to fetch'))],
  ])('leaves no mark of an earlier deletion when it fails too, so it can be tried again: %s', async (_case, fail) => {
    show().tags = RECHECK_TAG
    torrents.push(torrent('old', { name: api.temporaryName('show'), tags: TEMPORARY }))
    fail()
    await expect(deleteUnselected('show', [E1])).rejects.toThrow()
    expect(show().tags).toBe('')
    expect((await planDeletion('show', [E1])).files).toEqual([E1])
  })

  it('deletes nothing and leaves the mark when the earlier deletion went through meanwhile', async () => {
    show().tags = RECHECK_TAG
    torrents.push(torrent('old', { name: api.temporaryName('show'), tags: TEMPORARY }))
    getFileSettings.mockImplementationOnce(async () => {
      setTimeout(() => (torrents = torrents.filter((item) => item.hash !== 'old')))
      await new Promise((resolve) => setTimeout(resolve, 1))
      return { incompleteExtension: false, toTrash: false }
    })
    await expect(deleteUnselected('show', [E1])).rejects.toMatchObject({ reason: 'changed' })
    expect(calls).toEqual([])
    expect(show().tags).toBe(RECHECK_TAG)
  })

  it('takes the temporary torrent back, and the mark, when qBittorrent stops answering before the delete', async () => {
    addTags.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(deleteUnselected('show', [E1])).rejects.toThrow('Failed to fetch')
    // The mark first, as in `cancelDeletion`.
    expect(calls.slice(1)).toEqual([`untag show ${RECHECK_TAG}`, `delete ${api.temporaryName('show')} alone`])
  })

  // The last look, after the mark: what only then can be seen.
  it.each<[string, string, () => void, string]>([
    ['a file was ticked again', 'changed', () => (files.show = [E1, { ...E2, priority: 1 }, E3]), ''],
    ['another deletion’s temporary torrent is there too', 'canceled', () => torrents.push(torrent('late', { name: api.temporaryName('show'), tags: TEMPORARY })), 'late'],
    ['another page has taken the mark off, though another torrent has one', 'canceled', () => ((show().tags = ''), (torrents[0].tags = RECHECK_TAG)), ''],
  ])('deletes nothing when, once the torrent is marked, %s', async (_case, reason, happen, stays) => {
    addTags.mockImplementationOnce(async () => {
      show().tags = RECHECK_TAG
      happen()
    })
    await expect(deleteUnselected('show', [E1, E2])).rejects.toMatchObject({ reason })
    expect(calls.filter((call) => call.endsWith('with files'))).toEqual([])
    expect(show().tags).toBe('')
    expect(torrents.map((item) => item.hash)).toEqual(['first', 'show', stays].filter(Boolean))
  })

  it('takes no mark off before it put one on', async () => {
    addTorrents.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(deleteUnselected('show', [E1])).rejects.toThrow('Failed to fetch')
    expect(removeTags).not.toHaveBeenCalled()
  })

  it('fails as it did when taking back fails too', async () => {
    addTags.mockRejectedValue(new Error('first'))
    deleteTorrents.mockRejectedValue(new Error('second'))
    removeTags.mockRejectedValue(new Error('third'))
    await expect(deleteUnselected('show', [E1])).rejects.toThrow('first')
  })

  it('asks what became of a delete whose answer didn’t come: done, not taken, or not known', async () => {
    const lost = new TypeError('Failed to fetch')
    deleteTorrents.mockImplementationOnce(async (hashes) => {
      torrents = torrents.filter((item) => !hashes.includes(item.hash))
      throw lost
    })
    expect(await deleteUnselected('show', [E1])).toEqual([E1])

    calls = []
    show().tags = ''
    deleteTorrents.mockRejectedValueOnce(lost)
    await expect(deleteUnselected('show', [E1])).rejects.toBe(lost)
    // The mark stays: a recheck nobody needed costs less than one missed.
    expect(calls.slice(1)).toEqual([`tag show ${RECHECK_TAG}`, `delete ${api.temporaryName('show')} alone`])

    calls = []
    show().tags = ''
    deleteTorrents.mockImplementationOnce(async () => {
      getTorrents.mockRejectedValue(new Error('still nothing'))
      throw lost
    })
    await expect(deleteUnselected('show', [E1])).rejects.toBe(lost)
    expect(calls.slice(1)).toEqual([`tag show ${RECHECK_TAG}`])
  })
})

describe('cancelDeletion', () => {
  const left = () => torrent('old', { name: api.temporaryName('show'), tags: TEMPORARY })

  it('takes the mark off and then the temporary torrents, without their files, and no other torrent’s', async () => {
    show().tags = RECHECK_TAG
    torrents.push(left(), { ...left(), hash: 'older' }, torrent('others', { name: api.temporaryName('alien'), tags: TEMPORARY }))
    expect(await cancelDeletion('show')).toBe(true)
    // In this order: a mark without its temporary torrent has any page begin a recheck.
    expect(calls).toEqual([`untag show ${RECHECK_TAG}`, `delete ${[1, 2].map(() => api.temporaryName('show'))} alone`])
    expect(torrents.map((item) => item.hash)).toEqual(['first', 'show', 'others'])
  })

  it('leaves the mark when the deletion went through meanwhile, since the files are to be rechecked, and says so', async () => {
    show().tags = RECHECK_TAG
    expect(await cancelDeletion('show')).toBe(false)
    expect(calls).toEqual([])
  })

  it('leaves the temporary torrent, which says so on the page, when the mark couldn’t be taken off', async () => {
    torrents.push(left())
    removeTags.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(cancelDeletion('show')).rejects.toThrow('Failed to fetch')
    expect(calls).toEqual([])
  })

  // What a page that's deleting them does when another cancels it, wherever it has got to.
  it.each<[string, () => void]>([
    [
      'waits for qBittorrent to look at its torrent',
      () =>
        (added = (made) => {
          made.state = 'checkingResumeData'
          setTimeout(() => void cancelDeletion('show'), 1000)
        }),
    ],
    ['has yet to compare it', () => getFileSettings.mockResolvedValueOnce({ incompleteExtension: false, toTrash: false }).mockImplementationOnce(async () => {
      await cancelDeletion('show')
      return { incompleteExtension: false, toTrash: false }
    })],
    ['is about to mark the torrent', () => addTags.mockImplementationOnce(async () => {
      await cancelDeletion('show')
      show().tags = RECHECK_TAG
    })],
    ['has just marked the torrent', () => addTags.mockImplementationOnce(async () => {
      show().tags = RECHECK_TAG
      await cancelDeletion('show')
    })],
  ])('has a deletion under way elsewhere delete nothing, say so and leave no mark, as it %s', async (_case, cancel) => {
    cancel()
    const start = Date.now()
    await expect(deleteUnselected('show', [E1, E2])).rejects.toMatchObject({ reason: 'canceled' })
    expect(Date.now() - start).toBeLessThan(5000)
    expect(calls.filter((call) => call.endsWith('with files'))).toEqual([])
    expect(show().tags).toBe('')
    expect(torrents.map((item) => item.hash)).toEqual(['first', 'show'])
  })
})

describe('two deletions of the same files at once, from two pages', () => {
  it('have the later one delete them, and the earlier say it was canceled without touching the later one’s mark', async () => {
    let later: Promise<TorrentFile[]> | undefined
    added = (made) => {
      made.state = 'checkingResumeData'
      setTimeout(() => (made.state = 'missingFiles'), 2000)
      if (calls.length === 1) setTimeout(() => (later = deleteUnselected('show', [E1, E2])), 1000)
    }
    const withFiles = () => calls.filter((call) => call.endsWith('with files'))
    await expect(deleteUnselected('show', [E1, E2])).rejects.toMatchObject({ reason: 'canceled' })
    // At once: the later one's temporary torrent isn't taken for its own.
    expect(withFiles()).toEqual([])
    expect(await later).toEqual([E1, E2])
    expect(withFiles()).toHaveLength(1)
    expect(show().tags).toBe(RECHECK_TAG)
  })
})

describe('withRecheck', () => {
  it('is the torrent with the mark beside its tags, once', () => {
    const marked = withRecheck(torrent('show', { tags: 'mine' }))
    expect(marked.tags).toBe(`${RECHECK_TAG}, mine`)
    expect(withRecheck(marked)).toBe(marked)
  })
})

describe('awaitsRecheck and temporaryFor', () => {
  it('read a torrent’s tags, and the temporary torrents made for it by name and tag', () => {
    expect(awaitsRecheck({ tags: `mine, ${RECHECK_TAG}` })).toBe(true)
    expect(awaitsRecheck({ tags: 'mine' })).toBe(false)
    const made = torrent('t', { name: api.temporaryName('show'), tags: TEMPORARY })
    const list = [made, torrent('x', { name: api.temporaryName('alien'), tags: TEMPORARY }), torrent('y', { name: api.temporaryName('show') })]
    expect(temporaryFor(list, 'show')).toEqual([made])
  })
})
