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
  startTorrents: vi.fn(),
  toggleFirstLastPiecePrio: vi.fn(),
}))
const { getRefreshInterval, getTorrentFiles, getTorrents, recheckTorrents, removeTags, startTorrents, toggleFirstLastPiecePrio } = vi.mocked(api)

const file = (index: number, over: Partial<TorrentFile> = {}): TorrentFile => ({ index, name: `Show/E${index}.mkv`, size: 1000, progress: 0, priority: 0, piece_range: [index * 10, index * 10 + 9], ...over })
const GONE = [file(0), file(1), file(2, { priority: 1, progress: 1 })]
const THERE = [file(0, { progress: 1 }), file(1), file(2, { priority: 1, progress: 1 })]

/** qBittorrent's switch flipped and back. */
const RENEWED = [[['show']], [['show']]]
/** What `recheckDeleted` answered the page that deleted the files. */
const RECHECKED = { flipped: false }

let page: RecheckAfterDeletion
let onLeft: ReturnType<typeof vi.fn<(torrent: Torrent, count: number) => void>>
let busy: boolean

/** A poll sent now says this of the torrent; what it starts settles. */
async function poll(state: Torrent['state'], { tags = RECHECK_TAG, temporary = [] as Torrent[], requestedAt = Date.now(), progress = 0.5, force_start = false, others = [] as Torrent[] } = {}) {
  const show = torrent('show', { state, tags, progress, force_start })
  page.follow({ rid: 1, torrents: { show, ...Object.fromEntries(others.map((item) => [item.hash, item])) }, temporary: Object.fromEntries(temporary.map((item) => [item.hash, item])), server: {} } as never, requestedAt, () => busy, onLeft)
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
  startTorrents.mockResolvedValue()
  toggleFirstLastPiecePrio.mockResolvedValue()
  page = createRecheckAfterDeletion()
  onLeft = vi.fn()
  busy = false
})
afterEach(() => void vi.useRealTimers())

describe('recheckDeleted', () => {
  it('rechecks, then flips the switch for the first and last pieces and back, so qBittorrent goes by the files selected', async () => {
    getTorrentFiles.mockResolvedValue(THERE)
    expect(await recheckDeleted('show')).toEqual({ flipped: false })
    expect(recheckTorrents.mock.calls).toEqual([[['show']]])
    expect(toggleFirstLastPiecePrio.mock.calls).toEqual(RENEWED)
    expect(recheckTorrents.mock.invocationCallOrder[0]).toBeLessThan(toggleFirstLastPiecePrio.mock.invocationCallOrder[0])
  })

  it.each([
    ['a poll doesn’t show yet, by the progress it zeroed', [file(0), file(1, { priority: 1 })], 'stoppedUP'],
    ['shows between the answers', [file(0, { progress: 1 }), file(1, { priority: 1 })], 'checkingUP'],
    ['begins', [file(0, { progress: 1 }), file(1, { priority: 1 })], 'checkingResumeData'],
  ] as const)('asks for no second check during one qBittorrent %s, which would leave the torrent checking, and renews the priorities', async (_case, files, state) => {
    getTorrentFiles.mockResolvedValue([...files])
    getTorrents.mockResolvedValue([torrent('show', { state })])
    await recheckDeleted('show')
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(toggleFirstLastPiecePrio.mock.calls).toEqual(RENEWED)
  })

  it('reads the files before the state, since qBittorrent may refresh both in between', async () => {
    await recheckDeleted('show')
    expect(getTorrents).toHaveBeenCalledExactlyOnceWith({ hashes: ['show'] })
    expect(getTorrentFiles.mock.invocationCallOrder[0]).toBeLessThan(getTorrents.mock.invocationCallOrder[0])
  })

  it('does that during a check this page only saw, begun by one that may have gone before it did, and before the mark goes', async () => {
    await poll('checkingDL')
    // At once, so nothing is downloaded between the check's end and the next poll.
    expect(toggleFirstLastPiecePrio.mock.calls).toEqual(RENEWED)
    await later(100)
    await poll('checkingDL')
    expect(toggleFirstLastPiecePrio).toHaveBeenCalledTimes(2)
    await later(100)
    await poll('stoppedDL')
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(toggleFirstLastPiecePrio.mock.calls).toEqual([...RENEWED, ...RENEWED])
    expect(toggleFirstLastPiecePrio.mock.invocationCallOrder[3]).toBeLessThan(removeTags.mock.invocationCallOrder[0])
  })

  it.each([
    ['before the switch was flipped, by flipping it and back', 0, 2],
    ['after the switch was flipped, by only flipping it back', 1, 1],
  ])('does that before the mark goes when it failed after the recheck, %s', async (_case, went, left) => {
    for (let n = 0; n < went; n++) toggleFirstLastPiecePrio.mockResolvedValueOnce()
    toggleFirstLastPiecePrio.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    page.deleted('show', [file(0), file(1)], await recheckDeleted('show'))
    toggleFirstLastPiecePrio.mockClear()
    await later(100)
    await poll('checkingDL')
    await later(100)
    await poll('stoppedDL')
    expect(toggleFirstLastPiecePrio).toHaveBeenCalledTimes(left)
    expect(removeTags).toHaveBeenCalledOnce()
  })

  it('flips the switch back with the next poll when the call that did failed, the mark staying until then', async () => {
    await poll('checkingDL')
    toggleFirstLastPiecePrio.mockResolvedValueOnce().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await later(100)
    await poll('stoppedDL')
    expect(removeTags).not.toHaveBeenCalled()
    toggleFirstLastPiecePrio.mockClear()
    await later(stateLag())
    await poll('stoppedDL')
    expect(toggleFirstLastPiecePrio).toHaveBeenCalledOnce()
    expect(removeTags).toHaveBeenCalledOnce()
  })

  it('keeps knowing the switch is flipped over a second recheck', async () => {
    toggleFirstLastPiecePrio.mockResolvedValueOnce().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    getTorrentFiles.mockResolvedValue(THERE)
    page.deleted('show', [file(0)], await recheckDeleted('show'))
    toggleFirstLastPiecePrio.mockClear()
    await later(100)
    await poll('checkingDL')
    await later(100)
    await poll('stoppedDL')
    expect(recheckTorrents).toHaveBeenCalledTimes(2)
    expect(toggleFirstLastPiecePrio).toHaveBeenCalledOnce()
  })
})

describe('recheckAfterDeletion', () => {
  describe('a check two pages asked for at once, which qBittorrent leaves standing', () => {
    /** Polls every 2 seconds for as long, the check as given. */
    const polls = async (seconds: number, check: Parameters<typeof poll>[1]) => {
      for (let at = 0; at < seconds; at += 2) {
        await poll('checkingDL', check)
        await later(2000)
      }
    }

    it('is set going again by starting the torrent, once it hasn’t moved for 10 seconds, and again if that didn’t help', async () => {
      await polls(10, { progress: 0 })
      expect(startTorrents).not.toHaveBeenCalled()
      await polls(2, { progress: 0 })
      expect(startTorrents.mock.calls).toEqual([[['show']]])
      await polls(10, { progress: 0 })
      expect(startTorrents).toHaveBeenCalledOnce()
      await polls(2, { progress: 0 })
      expect(startTorrents).toHaveBeenCalledTimes(2)
    })

    it.each([
      ['it moves', { progress: 0.1 }],
      ['it waits for another torrent’s', { progress: 0, others: [torrent('film', { state: 'checkingUP', progress: 0.3 })] }],
      ['the torrent is started past the queue, which starting it would undo', { progress: 0, force_start: true }],
    ])('isn’t taken for one while %s', async (_case, check) => {
      await polls(30, check)
      expect(startTorrents).not.toHaveBeenCalled()
    })

    it('counts from when it last moved', async () => {
      await polls(8, { progress: 0 })
      await polls(2, { progress: 0.1 })
      await polls(10, { progress: 0 })
      expect(startTorrents).not.toHaveBeenCalled()
    })

    it('isn’t taken from another finished torrent, or one checked and standing too', async () => {
      await polls(12, { progress: 0, others: [torrent('film', { state: 'stalledUP', progress: 1 }), torrent('other', { state: 'checkingUP', progress: 0 })] })
      expect(startTorrents).toHaveBeenCalledOnce()
    })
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
    expect(toggleFirstLastPiecePrio.mock.calls).toEqual(RENEWED)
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
