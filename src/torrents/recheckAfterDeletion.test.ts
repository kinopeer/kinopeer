import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { Torrent, TorrentFile } from '../api/qbittorrent'
import { torrent } from '../test/fixtures'
import { RECHECK_TAG } from './deleteUnselected'
import { createRecheckAfterDeletion, recheckDeleted, recheckTorrent, type RecheckAfterDeletion } from './recheckAfterDeletion'
import { resetStateLag, stateLag } from './stateLag'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  addTags: vi.fn(),
  getTorrentFiles: vi.fn(),
  getTorrents: vi.fn(),
  recheckTorrents: vi.fn(),
  removeTags: vi.fn(),
  toggleFirstLastPiecePrio: vi.fn(),
}))
const { addTags, getTorrentFiles, getTorrents, recheckTorrents, removeTags, toggleFirstLastPiecePrio } = vi.mocked(api)

const file = (index: number, over: Partial<TorrentFile> = {}): TorrentFile => ({ index, name: `Show/E${index}.mkv`, size: 1000, progress: 0, priority: 0, piece_range: [index * 10, index * 10 + 9], ...over })
const GONE = [file(0), file(1), file(2, { priority: 1, progress: 1 })]
const THERE = [file(0, { progress: 1 }), file(1), file(2, { priority: 1, progress: 1 })]

const down = () => new TypeError('Failed to fetch')

/** The calls that change something, in order. */
let sent: string[]
const FULL = ['recheck', 'switch', 'switch', 'tag off']

beforeEach(() => {
  vi.resetAllMocks()
  sent = []
  const takes = (name: string) => async () => void sent.push(name)
  getTorrentFiles.mockResolvedValue(THERE)
  getTorrents.mockResolvedValue([torrent('show', { state: 'stoppedUP', progress: 1 })])
  addTags.mockImplementation(takes('tag on'))
  recheckTorrents.mockImplementation(takes('recheck'))
  toggleFirstLastPiecePrio.mockImplementation(takes('switch'))
  removeTags.mockImplementation(takes('tag off'))
})

describe('recheckDeleted', () => {
  it('rechecks, flips the switch for the first and last pieces and back, so qBittorrent goes by the files selected, then takes the tag off', async () => {
    await recheckDeleted('show')
    expect(sent).toEqual(FULL)
    expect(recheckTorrents).toHaveBeenCalledWith(['show'])
    expect(toggleFirstLastPiecePrio.mock.calls).toEqual([[['show']], [['show']]])
    expect(removeTags).toHaveBeenCalledWith(['show'], [RECHECK_TAG])
  })

  it.each([
    ['a poll doesn’t show yet, by the progress it zeroed', [file(0), file(1, { priority: 1 })], 'stoppedDL'],
    ['shows between the answers', [file(0, { progress: 1 }), file(1, { priority: 1 })], 'checkingUP'],
    ['begins', [file(0, { progress: 1 }), file(1, { priority: 1 })], 'checkingResumeData'],
  ] as const)('asks for no second check during one qBittorrent %s, which would leave the torrent checking, and does the rest', async (_case, files, state) => {
    getTorrentFiles.mockResolvedValue([...files])
    getTorrents.mockResolvedValue([torrent('show', { state, progress: 0.4 })])
    await recheckDeleted('show')
    expect(sent).toEqual(['switch', 'switch', 'tag off'])
  })

  it('reads the files before the state, since qBittorrent may refresh both in between', async () => {
    await recheckDeleted('show')
    expect(getTorrents).toHaveBeenCalledExactlyOnceWith({ hashes: ['show'] })
    expect(getTorrentFiles.mock.invocationCallOrder[0]).toBeLessThan(getTorrents.mock.invocationCallOrder[0])
  })

  it.each([
    ['the recheck', recheckTorrents, 0, []],
    ['the switch', toggleFirstLastPiecePrio, 0, ['recheck']],
    ['the switch back', toggleFirstLastPiecePrio, 1, ['recheck', 'switch']],
    ['taking it off', removeTags, 0, ['recheck', 'switch', 'switch']],
  ])('leaves the tag, for the recheck to be asked for again, when %s failed', async (_case, call, went, before) => {
    const takes = call.getMockImplementation()!
    for (let n = 0; n < went; n++) call.mockImplementationOnce(takes)
    call.mockRejectedValueOnce(down())
    await expect(recheckDeleted('show')).rejects.toThrow('Failed to fetch')
    expect(sent).toEqual(before)
  })
})

describe('recheckTorrent', () => {
  it.each([
    ['has nothing downloaded', 'stoppedDL', 0],
    ['lost its files', 'missingFiles', 0],
    ['has parts of pieces and not one whole', 'stoppedDL', 0.003],
    ['was stopped during a check, whose progress it shows, before anything was found', 'stoppedDL', 0.2],
  ] as const)('rechecks a torrent that %s: its files read 0 with no check begun, and may have been put there by hand', async (_case, state, progress) => {
    getTorrentFiles.mockResolvedValue([file(0), file(1, { priority: 1 })])
    getTorrents.mockResolvedValue([torrent('show', { state, progress })])
    await recheckTorrent('show')
    expect(sent).toEqual(['recheck', 'switch', 'switch'])
  })

  it('fails nothing when the torrent is gone from qBittorrent by then, which ignores what’s asked of it', async () => {
    getTorrents.mockResolvedValue([])
    await recheckTorrent('show')
    expect(sent).toEqual(['recheck', 'switch', 'switch'])
  })

  it('asks for no second check of a torrent qBittorrent had whole, by its files’ progress, 0 but for an empty file’s, which is always 1', async () => {
    getTorrentFiles.mockResolvedValue([file(0), file(1, { priority: 1 }), file(2, { size: 0, progress: 1 })])
    await recheckTorrent('show')
    expect(sent).toEqual(['switch', 'switch'])
  })
})

describe('recheckAfterDeletion', () => {
  let page: RecheckAfterDeletion
  let onLeft: ReturnType<typeof vi.fn<(count: number) => void>>
  let busy: boolean

  /** A poll sent now says this of the torrent; what it starts settles. */
  async function poll(state: Torrent['state'] | 'gone', requestedAt = Date.now()) {
    const torrents = state === 'gone' ? {} : { show: torrent('show', { state }) }
    page.follow({ rid: 1, torrents, temporary: {}, server: {} } as never, requestedAt, () => busy, onLeft)
    await vi.advanceTimersByTimeAsync(0)
  }
  const later = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  /** A check that was seen and is over. */
  async function check() {
    await later(100)
    await poll('checkingDL')
    await later(100)
    await poll('stoppedDL')
  }

  beforeEach(() => {
    vi.useFakeTimers()
    resetStateLag()
    page = createRecheckAfterDeletion()
    onLeft = vi.fn()
    busy = false
  })
  afterEach(() => void vi.useRealTimers())

  it('asks nothing of a torrent this page deleted nothing of, whatever its tag', async () => {
    page.follow({ rid: 1, torrents: { show: torrent('show', { state: 'stoppedDL', tags: RECHECK_TAG }) }, temporary: {}, server: {} } as never, Date.now() + stateLag(), () => false, onLeft)
    await later(0)
    expect(getTorrentFiles).not.toHaveBeenCalled()
    expect(sent).toEqual([])
  })

  it('looks once at the end of the check, and says nothing when the files are gone', async () => {
    getTorrentFiles.mockResolvedValue(GONE)
    page.deleted('show', [file(0), file(1)])
    await later(100)
    await poll('checkingDL')
    expect(getTorrentFiles).not.toHaveBeenCalled()
    await check()
    await check()
    expect(getTorrentFiles).toHaveBeenCalledExactlyOnceWith('show')
    expect(sent).toEqual([])
    expect(onLeft).not.toHaveBeenCalled()
  })

  it('takes a check nobody saw for over only once qBittorrent has had time to say it', async () => {
    getTorrentFiles.mockResolvedValue(GONE)
    page.deleted('show', [file(0)])
    await later(stateLag() - 1)
    await poll('stoppedDL')
    expect(getTorrentFiles).not.toHaveBeenCalled()
    await later(1)
    await poll('stoppedDL')
    expect(getTorrentFiles).toHaveBeenCalledOnce()
  })

  it('goes by no poll sent before the recheck was asked for', async () => {
    const before = Date.now()
    await later(100)
    page.deleted('show', [file(0)])
    await poll('checkingDL', before)
    await later(100)
    await poll('stoppedDL')
    expect(getTorrentFiles).not.toHaveBeenCalled()
  })

  it('doesn’t take a move of the files for the check', async () => {
    page.deleted('show', [file(0)])
    await later(100)
    await poll('moving')
    await later(100)
    await poll('stoppedDL')
    expect(getTorrentFiles).not.toHaveBeenCalled()
  })

  it('checks once more while a deleted file is still there, tagged meanwhile as the first time, then says how many are and stops', async () => {
    page.deleted('show', [file(0), file(1)])
    await check()
    expect(sent).toEqual(['tag on', ...FULL])
    expect(addTags).toHaveBeenCalledWith(['show'], [RECHECK_TAG])
    expect(onLeft).not.toHaveBeenCalled()
    // That the first check was seen says nothing of the second.
    await later(100)
    await poll('stoppedDL')
    expect(onLeft).not.toHaveBeenCalled()
    await check()
    expect(onLeft).toHaveBeenCalledExactlyOnceWith(1)
    await check()
    expect(sent).toEqual(['tag on', ...FULL])
    expect(onLeft).toHaveBeenCalledOnce()
  })

  it('says nothing when the second check finds them gone', async () => {
    page.deleted('show', [file(0)])
    await check()
    getTorrentFiles.mockResolvedValue(GONE)
    await check()
    expect(onLeft).not.toHaveBeenCalled()
  })

  it('doesn’t count a file it left alone on purpose', async () => {
    page.deleted('show', [file(1)])
    await check()
    expect(sent).toEqual([])
    expect(onLeft).not.toHaveBeenCalled()
  })

  it('leaves a second recheck that didn’t go through to the torrent’s page, by the tag', async () => {
    toggleFirstLastPiecePrio.mockRejectedValueOnce(down())
    page.deleted('show', [file(0)])
    await check()
    expect(sent).toEqual(['tag on', 'recheck'])
    await check()
    expect(sent).toEqual(['tag on', 'recheck'])
    expect(onLeft).not.toHaveBeenCalled()
  })

  it.each([
    ['the files couldn’t be read', getTorrentFiles],
    ['the tag couldn’t be put on', addTags],
  ])('tries again with the next poll when %s', async (_case, call) => {
    call.mockRejectedValueOnce(down())
    page.deleted('show', [file(0)])
    await check()
    expect(sent).toEqual([])
    await later(100)
    await poll('stoppedDL')
    expect(sent).toEqual(['tag on', ...FULL])
  })

  it('does one thing at a time, and waits for another deletion from here', async () => {
    getTorrentFiles.mockReturnValue(new Promise(() => {}))
    page.deleted('show', [file(0)])
    busy = true
    await check()
    expect(getTorrentFiles).not.toHaveBeenCalled()
    busy = false
    await check()
    await check()
    expect(getTorrentFiles).toHaveBeenCalledOnce()
  })

  it('follows the later of two deletions, begun while it looked after the first', async () => {
    let answer!: (files: TorrentFile[]) => void
    getTorrentFiles.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    page.deleted('show', [file(1)])
    await check()
    page.deleted('show', [file(0)])
    answer(GONE)
    await check()
    expect(sent).toEqual(['tag on', ...FULL])
  })

  it('forgets a torrent that went away', async () => {
    page.deleted('show', [file(0)])
    await later(100)
    await poll('gone')
    await check()
    expect(getTorrentFiles).not.toHaveBeenCalled()
  })
})
