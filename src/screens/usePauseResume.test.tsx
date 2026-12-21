import { act, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import { torrent } from '../test/fixtures'
import { namesTheFailedLink } from '../test/failedLinks'
import { qbittorrentDown, saying } from '../test/render'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { STATE_LAG_MARGIN_MS, resetStateLag } from '../torrents/stateLag'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { requestKey } from '../torrents/torrentRequests'
import { useTorrentRequests } from '../torrents/useTorrentRequests'
import { useForceStart } from './useForceStart'
import { usePauseResume } from './usePauseResume'
import type { ActionWatcher } from './useTorrentAction'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  startTorrents: vi.fn(),
  stopTorrents: vi.fn(),
  setForceStart: vi.fn(),
  getRefreshInterval: vi.fn(),
}))
const startTorrents = vi.mocked(api.startTorrents)
const stopTorrents = vi.mocked(api.stopTorrents)
const getRefreshInterval = vi.mocked(api.getRefreshInterval)

const DUNE = torrent('dune', { state: 'downloading', added_on: 1 })
const ALIEN = torrent('alien', { state: 'stoppedDL', added_on: 2 })
const DUNE_RUNNING = torrent('other', { state: 'downloading', added_on: 3 })
const FAILED = 'Couldn’t reach qBittorrent. Try again.'

function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <TorrentRequestsProvider>{children}</TorrentRequestsProvider>
    </ToastProvider>
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  resetStateLag()
  getRefreshInterval.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('usePauseResume', () => {
  // A force start, either way, starts a stopped torrent: a pause sent while it's on its way could
  // reach qBittorrent first and be undone.
  it('sends nothing when every torrent has a force start on its way, and leaves an earlier failure as it is', async () => {
    vi.mocked(api.setForceStart).mockReturnValue(new Promise(() => {}))
    stopTorrents.mockRejectedValueOnce(qbittorrentDown())
    const queued = torrent('dune', { state: 'queuedDL', added_on: 1 })
    const { result } = renderHook(() => ({ pause: usePauseResume(), force: useForceStart() }), { wrapper: Providers })
    act(() => {
      void result.current.force.set(queued, true)
    })
    await act(() => result.current.pause.set([queued], false))
    expect(stopTorrents).not.toHaveBeenCalled()
    await act(() => result.current.pause.toggle(DUNE_RUNNING))
    expect(await screen.findByRole('status', { name: saying(FAILED) })).toBeInTheDocument()
    await act(() => result.current.pause.set([queued], false))
    expect(screen.getByRole('status', { name: saying(FAILED) })).toBeInTheDocument()
  })

  it('keeps a torrent busy while Download now or Back to the queue is on its way, and pauses only the others', async () => {
    vi.mocked(api.setForceStart).mockReturnValue(new Promise(() => {}))
    stopTorrents.mockResolvedValue()
    const queued = torrent('dune', { state: 'queuedDL', added_on: 1 })
    const { result } = renderHook(() => ({ pause: usePauseResume(), force: useForceStart() }), { wrapper: Providers })
    act(() => {
      void result.current.force.set(queued, true)
    })
    expect(result.current.pause.busy('dune')).toBe(true)
    expect(result.current.pause.busy('alien')).toBe(false)
    await act(() => result.current.pause.set([queued, ALIEN], false))
    expect(stopTorrents).toHaveBeenCalledWith(['alien'])
    await act(() => result.current.pause.toggle(queued))
    expect(stopTorrents).toHaveBeenCalledOnce()
  })

  it('pauses a running torrent and resumes a stopped one, and several torrents in one request', async () => {
    startTorrents.mockResolvedValue()
    stopTorrents.mockResolvedValue()
    const { result } = renderHook(() => usePauseResume(), { wrapper: Providers })
    await act(() => result.current.toggle(DUNE))
    expect(stopTorrents).toHaveBeenCalledWith(['dune'])
    await act(() => result.current.toggle(ALIEN))
    expect(startTorrents).toHaveBeenCalledWith(['alien'])
    await act(() => result.current.set([DUNE, ALIEN], true))
    expect(startTorrents).toHaveBeenLastCalledWith(['dune', 'alien'])
  })

  it('holds the new state for qBittorrent’s refresh interval, read alongside the first pause', async () => {
    vi.useFakeTimers({ now: 10_000, toFake: ['Date'] })
    getRefreshInterval.mockResolvedValue(5_000)
    let answer = () => {}
    stopTorrents.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { result } = renderHook(() => ({ pause: usePauseResume(), requests: useTorrentRequests() }), { wrapper: Providers })
    let sent: Promise<unknown> = Promise.resolve()
    act(() => {
      sent = result.current.pause.toggle(DUNE)
    })
    expect(getRefreshInterval).toHaveBeenCalledOnce()
    vi.setSystemTime(11_000)
    await act(async () => {
      answer()
      await sent
    })
    expect(result.current.requests.getExpected().get(requestKey(REQUEST_KINDS.pauseResume, 'dune'))).toMatchObject({
      until: 11_000 + 5_000 + STATE_LAG_MARGIN_MS,
    })
  })

  it('shows a pause busy to every place under one provider, and doesn’t send it again from another', async () => {
    let answer = () => {}
    stopTorrents.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { result } = renderHook(() => ({ row: usePauseResume(), drawer: usePauseResume() }), { wrapper: Providers })
    let sent: Promise<unknown> = Promise.resolve()
    act(() => {
      sent = result.current.row.toggle(DUNE)
    })
    expect(result.current.drawer.busy('dune')).toBe(true)
    expect(result.current.drawer.busy('alien')).toBe(false)
    // A second pause could land after a resume sent meanwhile, or the other way round.
    await act(async () => expect(await result.current.drawer.toggle(DUNE)).toBeUndefined())
    expect(stopTorrents).toHaveBeenCalledOnce()

    await act(async () => {
      answer()
      await sent
    })
    expect(result.current.drawer.busy('dune')).toBe(false)
  })

  it('says a failure in a toast, which the next try takes back', async () => {
    stopTorrents.mockRejectedValueOnce(qbittorrentDown()).mockReturnValueOnce(new Promise(() => {}))
    const { result } = renderHook(() => usePauseResume(), { wrapper: Providers })
    await act(() => result.current.toggle(DUNE))
    expect(await screen.findByRole('status', { name: saying(FAILED) })).toBeInTheDocument()

    act(() => void result.current.toggle(DUNE))
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()
  })

  it('leaves how it went to the place that shows the torrent, wherever it was sent from', async () => {
    stopTorrents.mockRejectedValueOnce(qbittorrentDown()).mockResolvedValueOnce()
    const settled = vi.fn<ActionWatcher['settled']>()
    const { result } = renderHook(() => ({ row: usePauseResume(), menu: usePauseResume({ torrents: [DUNE], settled }) }), {
      wrapper: Providers,
    })
    expect(await act(() => result.current.row.toggle(DUNE))).toMatchObject({ ok: false, showing: true })
    expect(settled).toHaveBeenLastCalledWith({ ok: false, error: expect.any(api.QbittorrentError) }, [DUNE])
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()

    await act(() => result.current.row.toggle(DUNE))
    expect(settled).toHaveBeenLastCalledWith({ ok: true }, [DUNE])
    // Not another torrent that took its hash.
    await act(() => result.current.row.toggle({ ...DUNE, added_on: 9 }))
    expect(settled).toHaveBeenCalledTimes(2)
  })
})

namesTheFailedLink('Pause and resume’s toast, when the pause fails', {
  service: 'qbittorrent',
  show: async (error) => {
    stopTorrents.mockRejectedValue(error)
    const { result } = renderHook(() => usePauseResume(), { wrapper: Providers })
    await act(() => result.current.toggle(DUNE))
    return screen.findByRole('status', { name: saying(/Couldn’t reach/) })
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})
