import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { Torrent, TorrentFile } from '../api/qbittorrent'
import { torrent } from '../test/fixtures'
import { RECHECK_TAG } from './deleteUnselected'
import { createRecheckAfterDeletion, recheckDeleted, type RecheckAfterDeletion } from './recheckAfterDeletion'
import { resetStateLag, stateLag } from './stateLag'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  getRefreshInterval: vi.fn(),
  getTorrentFiles: vi.fn(),
  getTorrents: vi.fn(),
  recheckTorrents: vi.fn(),
  removeTags: vi.fn(),
  setFilePriority: vi.fn(),
}))
const { getRefreshInterval, getTorrentFiles, getTorrents, recheckTorrents, removeTags, setFilePriority } = vi.mocked(api)

const file = (index: number, over: Partial<TorrentFile> = {}): TorrentFile => ({ index, name: `Show/E${index}.mkv`, size: 1000, progress: 0, priority: 0, piece_range: [index * 10, index * 10 + 9], ...over })
const GONE = [file(0), file(1), file(2, { priority: 1, progress: 1 })]
const THERE = [file(0, { progress: 1 }), file(1), file(2, { priority: 1, progress: 1 })]

/** The selected file's priority set to another and back. */
const RENEWED = [['show', [2], 6], ['show', [2], 1]]
/** What `recheckDeleted` answered the page that deleted the files. */
const RECHECKED = {}

let page: RecheckAfterDeletion
let onLeft: ReturnType<typeof vi.fn<(torrent: Torrent, count: number) => void>>
let busy: boolean

/** A poll sent now says this of the torrent; what it starts settles. */
async function poll(state: Torrent['state'], { tags = RECHECK_TAG, temporary = [] as Torrent[], requestedAt = Date.now() } = {}) {
  const show = torrent('show', { state, tags })
  page.follow({ rid: 1, torrents: { show }, temporary: Object.fromEntries(temporary.map((item) => [item.hash, item])), server: {} } as never, requestedAt, () => busy, onLeft)
  await vi.advanceTimersByTimeAsync(0)
}
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  resetStateLag()
  getRefreshInterval.mockResolvedValue(1500)
  getTorrentFiles.mockResolvedValue(GONE)
  getTorrents.mockResolvedValue([torrent('show', { state: 'stoppedDL' })])
  recheckTorrents.mockResolvedValue()
  removeTags.mockResolvedValue()
  setFilePriority.mockResolvedValue()
  page = createRecheckAfterDeletion()
  onLeft = vi.fn()
  busy = false
})
afterEach(() => void vi.useRealTimers())

describe('recheckDeleted', () => {
  const calls = () => [...recheckTorrents.mock.calls, ...setFilePriority.mock.calls]

  it.each([
    ['one that stays', [file(0), file(1, { priority: 1, progress: 1 }), file(2, { priority: 7 })], 1, 1, 6],
    ['one that stays, high already', [file(0), file(1, { priority: 7, progress: 1 })], 1, 7, 1],
  ] as const)('rechecks, then sets the priority of %s to another and back, so qBittorrent goes by all of them', async (_case, files, index, own, other) => {
    getTorrentFiles.mockResolvedValue([...files])
    expect(await recheckDeleted('show')).toEqual({})
    expect(calls()).toEqual([[['show']], ['show', [index], other], ['show', [index], own]])
    expect(recheckTorrents.mock.invocationCallOrder[0]).toBeLessThan(setFilePriority.mock.invocationCallOrder[0])
  })

  it.each([
    ['a poll doesn’t show yet, by the progress it zeroed', [file(0), file(1, { priority: 1 })], 'stoppedUP'],
    ['shows between the answers', [file(0, { progress: 1 }), file(1, { priority: 1 })], 'checkingUP'],
    ['begins', [file(0, { progress: 1 }), file(1, { priority: 1 })], 'checkingResumeData'],
  ] as const)('asks for no second check during one qBittorrent %s, which would leave the torrent checking, and renews the priorities', async (_case, files, state) => {
    getTorrentFiles.mockResolvedValue([...files])
    getTorrents.mockResolvedValue([torrent('show', { state })])
    await recheckDeleted('show')
    expect(calls()).toEqual([['show', [1], 6], ['show', [1], 1]])
  })

  it('reads the files before the state, since qBittorrent may refresh both in between', async () => {
    await recheckDeleted('show')
    expect(getTorrents).toHaveBeenCalledExactlyOnceWith({ hashes: ['show'] })
    expect(getTorrentFiles.mock.invocationCallOrder[0]).toBeLessThan(getTorrents.mock.invocationCallOrder[0])
  })

  it('with no file selected, does that once the check is over, before the mark goes, since during it qBittorrent 5.3 stops the torrent with an error', async () => {
    getTorrentFiles.mockResolvedValueOnce([file(0, { progress: 1 }), file(1, { size: 10, progress: 1 })])
    const rechecked = await recheckDeleted('show')
    getTorrentFiles.mockResolvedValue([file(0), file(1, { size: 10 })])
    page.deleted('show', [file(0), file(1)], rechecked)
    await later(100)
    await poll('checkingDL')
    expect(recheckTorrents).toHaveBeenCalledOnce()
    expect(setFilePriority).not.toHaveBeenCalled()
    await later(100)
    await poll('stoppedDL')
    // The smallest, since a page gone between the two leaves it selected.
    expect(setFilePriority.mock.calls).toEqual([['show', [1], 1], ['show', [1], 0]])
    expect(setFilePriority.mock.invocationCallOrder[1]).toBeLessThan(removeTags.mock.invocationCallOrder[0])
  })

  it('does that during a check this page only saw, begun by one that may have gone before it did, and before the mark goes', async () => {
    await poll('checkingDL')
    // At once, so nothing is downloaded between the check's end and the next poll.
    expect(setFilePriority.mock.calls).toEqual(RENEWED)
    await later(100)
    await poll('checkingDL')
    expect(setFilePriority).toHaveBeenCalledTimes(2)
    await later(100)
    await poll('stoppedDL')
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(setFilePriority.mock.calls).toEqual([...RENEWED, ...RENEWED])
    expect(setFilePriority.mock.invocationCallOrder[3]).toBeLessThan(removeTags.mock.invocationCallOrder[0])
  })

  it('during a check this page only saw, with no file selected, changes no priority until it’s over', async () => {
    getTorrentFiles.mockResolvedValue([file(0), file(1)])
    await poll('checkingDL')
    await later(100)
    await poll('checkingDL')
    expect(setFilePriority).not.toHaveBeenCalled()
  })

  it('does that before the mark goes, back to the file’s own priority, when it failed after the recheck', async () => {
    // The change went through and its return didn't: the file has another priority since.
    setFilePriority.mockResolvedValueOnce().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    page.deleted('show', [file(0), file(1)], await recheckDeleted('show'))
    getTorrentFiles.mockResolvedValue([file(0), file(1), file(2, { priority: 6, progress: 1 })])
    setFilePriority.mockClear()
    await later(100)
    await poll('checkingDL')
    await later(100)
    await poll('stoppedDL')
    expect(setFilePriority.mock.calls).toEqual(RENEWED)
    expect(removeTags).toHaveBeenCalledOnce()
  })

  it('puts the priority back with the next poll when the call that did failed, the mark staying until then', async () => {
    getTorrentFiles.mockResolvedValue([file(0), file(1)])
    await poll('checkingDL')
    setFilePriority.mockResolvedValueOnce().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await later(100)
    await poll('stoppedDL')
    expect(removeTags).not.toHaveBeenCalled()
    // As qBittorrent has it since.
    getTorrentFiles.mockResolvedValue([file(0, { priority: 1 }), file(1)])
    setFilePriority.mockClear()
    await later(stateLag())
    await poll('stoppedDL')
    expect(setFilePriority.mock.calls).toEqual([['show', [0], 1], ['show', [0], 0]])
    expect(removeTags).toHaveBeenCalledOnce()
  })
})

describe('recheckAfterDeletion', () => {
  it('renews the priorities by the files as they are now, so one changed elsewhere during the check stays', async () => {
    page.deleted('show', [file(0)], await recheckDeleted('show'))
    await later(100)
    await poll('checkingDL')
    getTorrentFiles.mockResolvedValue([file(0), file(1), file(2, { priority: 6 })])
    setFilePriority.mockClear()
    await later(100)
    await poll('stoppedDL')
    expect(setFilePriority.mock.calls).toEqual([['show', [2], 1], ['show', [2], 6]])
  })

  it('on a page that didn’t delete the files, waits as long as qBittorrent’s own refresh interval has a check not shown', async () => {
    getRefreshInterval.mockResolvedValue(10_000)
    await poll('stoppedDL')
    await later(9_999)
    await poll('stoppedDL')
    expect(recheckTorrents).not.toHaveBeenCalled()
    await later(stateLag() - 9_999)
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledOnce()
  })

  it('on a page that didn’t delete the files, leaves the one that did time to ask for the recheck', async () => {
    await poll('stoppedDL')
    await later(stateLag() - 1)
    await poll('stoppedDL')
    expect(recheckTorrents).not.toHaveBeenCalled()
    await later(1)
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledExactlyOnceWith(['show'])
  })

  it('on the page that deleted the files, takes the mark off once the check it began was seen and is over', async () => {
    page.deleted('show', [file(0), file(1)], RECHECKED)
    await later(100)
    await poll('checkingDL')
    await later(100)
    await poll('checkingDL')
    expect(removeTags).not.toHaveBeenCalled()
    await later(100)
    await poll('stoppedDL')
    expect(removeTags).toHaveBeenCalledExactlyOnceWith(['show'], [RECHECK_TAG])
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(onLeft).not.toHaveBeenCalled()

    // The mark, still in the answers for a moment, begins nothing again.
    await later(100)
    await poll('stoppedDL')
    await later(100)
    await poll('stoppedDL')
    await poll('stoppedDL', { tags: '' })
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(removeTags).toHaveBeenCalledOnce()
  })

  it('on the page that deleted the files, goes on when another page took the mark off first, and says files are left', async () => {
    getTorrentFiles.mockResolvedValue(THERE)
    page.deleted('show', [file(0)], RECHECKED)
    await later(100)
    await poll('checkingDL')
    await later(100)
    await poll('stoppedDL', { tags: '' })
    expect(recheckTorrents).toHaveBeenCalledOnce()
    await later(100)
    await poll('checkingDL', { tags: '' })
    await later(100)
    await poll('stoppedDL', { tags: '' })
    expect(onLeft).toHaveBeenCalledExactlyOnceWith(expect.anything(), 1)

    await later(stateLag())
    await poll('stoppedDL', { tags: '' })
    expect(recheckTorrents).toHaveBeenCalledOnce()
    expect(onLeft).toHaveBeenCalledOnce()
  })

  it('on the page that deleted the files but couldn’t begin the check, checks nothing again once another page did', async () => {
    page.deleted('show', [file(0)], undefined)
    // The mark may come later than the deletion's answer: its absence says nothing yet.
    await poll('stoppedDL', { tags: '' })
    await later(stateLag() - 1)
    await poll('stoppedDL', { tags: '' })
    expect(getTorrentFiles).not.toHaveBeenCalled()
    await later(1)
    await poll('stoppedDL', { tags: '' })
    expect(getTorrentFiles).toHaveBeenCalledOnce()
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(onLeft).not.toHaveBeenCalled()
  })

  it('takes a check nobody saw for over only once qBittorrent has had time to say it', async () => {
    page.deleted('show', [file(0)], RECHECKED)
    // Sent before the recheck, answered after it.
    await poll('checkingDL', { requestedAt: Date.now() - 1 })
    await later(stateLag() - 1)
    await poll('stoppedDL')
    expect(removeTags).not.toHaveBeenCalled()
    await later(1)
    await poll('stoppedDL')
    expect(removeTags).toHaveBeenCalledOnce()
  })

  it('keeps what it knows while the mark isn’t in qBittorrent’s answers yet', async () => {
    page.deleted('show', [file(0)], RECHECKED)
    await later(100)
    await poll('stoppedDL', { tags: '' })
    await later(100)
    await poll('checkingDL')
    await later(100)
    await poll('stoppedDL')
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(removeTags).toHaveBeenCalledOnce()
  })

  it('checks once more when a file deleted is still there, then says how many are and stops', async () => {
    getTorrentFiles.mockResolvedValue(THERE)
    page.deleted('show', [file(0), file(1)], RECHECKED)
    await later(100)
    await poll('checkingDL')
    await later(100)
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledExactlyOnceWith(['show'])
    expect(removeTags).not.toHaveBeenCalled()

    await later(100)
    await poll('checkingDL')
    await later(100)
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledOnce()
    expect(removeTags).toHaveBeenCalledOnce()
    expect(onLeft).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hash: 'show' }), 1)
  })

  it('doesn’t count a file it left alone on purpose', async () => {
    getTorrentFiles.mockResolvedValue(THERE)
    page.deleted('show', [file(1)], RECHECKED)
    await later(stateLag())
    await poll('stoppedDL')
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(onLeft).not.toHaveBeenCalled()
    expect(removeTags).toHaveBeenCalledOnce()
  })

  it('begins the recheck itself where the deletion couldn’t, and on a page that knows only the mark', async () => {
    page.deleted('show', [file(0)], undefined)
    await later(stateLag())
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledExactlyOnceWith(['show'])

    page = createRecheckAfterDeletion()
    await poll('stoppedDL')
    await later(stateLag())
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledTimes(2)
    await later(100)
    await poll('checkingDL')
    await later(100)
    await poll('stoppedDL')
    expect(removeTags).toHaveBeenCalledOnce()
  })

  it('counts a check another page began as the first, and checks once more over whole files not selected, which that page may have left on purpose, so it says nothing', async () => {
    await poll('checkingDL')
    getTorrentFiles.mockResolvedValue([file(0, { progress: 1 }), file(1, { progress: 0.5 }), file(2, { priority: 1, progress: 1 })])
    await later(100)
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledOnce()
    // Its own check isn't over for the first one having been seen.
    await later(100)
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledOnce()
    expect(removeTags).not.toHaveBeenCalled()
    await later(stateLag())
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledOnce()
    expect(onLeft).not.toHaveBeenCalled()
    expect(removeTags).toHaveBeenCalledOnce()
  })

  it('on a page that knows only the mark, checks nothing again for an incomplete file, which older qBittorrents keep', async () => {
    getTorrentFiles.mockResolvedValue([file(0, { progress: 0.5 })])
    await poll('checkingDL')
    await later(100)
    await poll('stoppedDL')
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(removeTags).toHaveBeenCalledOnce()
  })

  it('on a page that knows only the mark, begins a check for another deletion, whose files it hasn’t seen rechecked', async () => {
    await poll('checkingDL')
    await later(100)
    // Another page saw the first one's recheck through.
    await poll('stoppedDL', { tags: '' })
    await later(100)
    await poll('stoppedDL')
    await later(stateLag())
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledOnce()
    expect(removeTags).not.toHaveBeenCalled()
  })

  it.each(['moving', 'checkingResumeData'] as const)('doesn’t take %s for the check, and begins it after', async (state) => {
    await poll(state)
    expect(recheckTorrents).not.toHaveBeenCalled()
    await later(stateLag())
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledOnce()
    expect(removeTags).not.toHaveBeenCalled()
  })

  it('leaves a torrent alone while its files are being deleted, from here or elsewhere, or with no mark', async () => {
    busy = true
    await poll('stoppedDL')
    busy = false
    await poll('stoppedDL', { temporary: [torrent('t', { name: api.temporaryName('show'), tags: api.TEMPORARY_TAG })] })
    await poll('stoppedDL', { tags: '' })
    expect(recheckTorrents).not.toHaveBeenCalled()
    await later(stateLag())
    const alien = [torrent('t', { name: api.temporaryName('alien'), tags: api.TEMPORARY_TAG })]
    await poll('stoppedDL', { temporary: alien })
    await later(stateLag())
    await poll('stoppedDL', { temporary: alien })
    expect(recheckTorrents).toHaveBeenCalledOnce()
  })

  it('sends one request at a time, and tries again with the next poll after one that failed', async () => {
    let fail = (_error: unknown) => {}
    recheckTorrents.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
    await poll('stoppedDL')
    await later(stateLag())
    await poll('stoppedDL')
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledOnce()
    fail(new TypeError('Failed to fetch'))
    await later(stateLag())
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledTimes(2)
    // As every recheck after a deletion.
    expect(setFilePriority.mock.calls).toEqual(RENEWED)
  })

  it.each([
    ['its answers still had the mark in between', RECHECK_TAG],
    ['another page took the mark off in between', ''],
  ])('begins anew for another deletion of the same torrent, from another page, when %s', async (_case, tags) => {
    page.deleted('show', [file(0)], RECHECKED)
    if (tags) {
      await later(100)
      await poll('checkingDL')
      await later(100)
      await poll('stoppedDL')
      expect(removeTags).toHaveBeenCalledOnce()
    }
    await later(stateLag())
    if (!tags) {
      await poll('stoppedDL', { tags })
      await later(stateLag())
    }
    expect(recheckTorrents).not.toHaveBeenCalled()
    await poll('stoppedDL')
    await later(stateLag())
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledOnce()
  })
})
