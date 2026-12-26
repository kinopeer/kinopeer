import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { Torrent } from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import { torrent } from '../test/fixtures'
import { findToastOnPage, saying } from '../test/render'
import { RECHECK_TAG } from '../torrents/deleteUnselected'
import { recheckAfterDeletion } from '../torrents/recheckAfterDeletion'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { EMPTY_SYNC_STATE } from '../torrents/sync'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { MainDataContext, type MainDataSnapshot, type MainDataStore } from '../torrents/useMainData'
import { useTorrentAction } from './useTorrentAction'
import { RecheckAfterDeletion } from './RecheckAfterDeletion'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  getTorrentFiles: vi.fn(),
  getTorrents: vi.fn(),
  recheckTorrents: vi.fn(),
  removeTags: vi.fn(),
  toggleFirstLastPiecePrio: vi.fn(),
}))
const { getTorrentFiles, getTorrents, recheckTorrents, removeTags } = vi.mocked(api)

const SHOW = torrent('show', { state: 'stoppedDL', tags: RECHECK_TAG })

/** The app's shared poll, whose answers the test gives. */
function poll() {
  const listeners = new Set<() => void>()
  let snapshot: Partial<MainDataSnapshot> = { requestedAt: null }
  const subscribe = vi.fn(() => () => {})
  const store = {
    getSnapshot: () => snapshot,
    getPollState: () => ({}),
    subscribe,
    watch: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh: () => {},
  } as unknown as MainDataStore
  const answer = async (shown: Torrent) => {
    // Sent after everything before it settled.
    await act(() => vi.advanceTimersByTimeAsync(1))
    snapshot = { data: { ...EMPTY_SYNC_STATE, torrents: { show: shown } }, requestedAt: Date.now() }
    await act(async () => listeners.forEach((listener) => listener()))
  }
  return { store, answer, subscribe }
}

/** Has a deletion of the torrent's files on its way. */
function Deleting() {
  const { send } = useTorrentAction(REQUEST_KINDS.deleteUnselected)
  return (
    <button type="button" onClick={() => void send([SHOW], true, () => new Promise(() => {}))}>
      Delete
    </button>
  )
}

function renderWith(store: MainDataStore) {
  render(
    <ToastProvider>
      <MainDataContext value={store}>
        <TorrentRequestsProvider>
          <RecheckAfterDeletion />
          <Deleting />
        </TorrentRequestsProvider>
      </MainDataContext>
    </ToastProvider>,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  recheckAfterDeletion.clear()
  getTorrents.mockResolvedValue([SHOW])
  recheckTorrents.mockResolvedValue()
  removeTags.mockResolvedValue()
  getTorrentFiles.mockResolvedValue([{ index: 0, name: 'Show/E1.mkv', size: 1e9, progress: 1, priority: 0, piece_range: [0, 9] }])
})

afterEach(() => void vi.useRealTimers())

describe('RecheckAfterDeletion', () => {
  it('sees a marked torrent through its rechecks with the shared poll, which it doesn’t start, and says files are left', async () => {
    const { store, answer, subscribe } = poll()
    recheckAfterDeletion.deleted('show', [{ index: 0 }], { flipped: false })
    renderWith(store)
    subscribe.mockClear()
    for (const state of ['checkingDL', 'stoppedDL', 'checkingDL', 'stoppedDL'] as const) await answer({ ...SHOW, state })
    expect(recheckTorrents).toHaveBeenCalledOnce()
    expect(removeTags).toHaveBeenCalledExactlyOnceWith(['show'], [RECHECK_TAG])
    vi.useRealTimers()
    expect(await findToastOnPage('qBittorrent couldn’t delete 1 file. Check its access rights to the folder and its trash setting.')).toBeInTheDocument()
    expect(subscribe).not.toHaveBeenCalled()
  })

  it('leaves a torrent whose files this page is deleting to the deletion', async () => {
    const { store, answer } = poll()
    renderWith(store)
    act(() => screen.getByRole('button', { name: 'Delete' }).click())
    await answer(SHOW)
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(screen.queryByRole('status', { name: saying(/./) })).not.toBeInTheDocument()
  })
})
