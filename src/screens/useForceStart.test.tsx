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
import type { ActionWatcher } from './useTorrentAction'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  setForceStart: vi.fn(),
  getRefreshInterval: vi.fn(),
}))
const setForceStart = vi.mocked(api.setForceStart)
const getRefreshInterval = vi.mocked(api.getRefreshInterval)

const DUNE = torrent('dune', { state: 'queuedDL', progress: 0.2, priority: 4, added_on: 1 })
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

describe('useForceStart', () => {
  it('starts a torrent past the queue, and puts it back under it', async () => {
    setForceStart.mockResolvedValue()
    const { result } = renderHook(() => useForceStart(), { wrapper: Providers })
    await act(() => result.current.set(DUNE, true))
    expect(setForceStart).toHaveBeenLastCalledWith(['dune'], true)
    await act(() => result.current.set(DUNE, false))
    expect(setForceStart).toHaveBeenLastCalledWith(['dune'], false)
  })

  it('shows it forced once qBittorrent took it, held for qBittorrent’s refresh interval', async () => {
    vi.useFakeTimers({ now: 10_000, toFake: ['Date'] })
    getRefreshInterval.mockResolvedValue(5_000)
    setForceStart.mockResolvedValue()
    const { result } = renderHook(() => ({ force: useForceStart(), requests: useTorrentRequests() }), { wrapper: Providers })
    await act(() => result.current.force.set(DUNE, true))
    const expectation = result.current.requests.getExpected().get(requestKey(REQUEST_KINDS.forceStart, 'dune'))
    expect(expectation?.until).toBe(10_000 + 5_000 + STATE_LAG_MARGIN_MS)
    expect(expectation?.expect(DUNE)).toMatchObject({ force_start: true, state: 'forcedDL' })
  })

  it('shows it busy to every place under one provider, and doesn’t send it again from another', async () => {
    let answer = () => {}
    setForceStart.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { result } = renderHook(() => ({ menu: useForceStart(), drawer: useForceStart() }), { wrapper: Providers })
    let sent: Promise<unknown> = Promise.resolve()
    act(() => {
      sent = result.current.menu.set(DUNE, true)
    })
    expect(result.current.drawer.busy('dune')).toBe(true)
    expect(result.current.drawer.busy('alien')).toBe(false)
    await act(async () => expect(await result.current.drawer.set(DUNE, true)).toBeUndefined())
    expect(setForceStart).toHaveBeenCalledOnce()
    await act(async () => {
      answer()
      await sent
    })
    expect(result.current.drawer.busy('dune')).toBe(false)
  })

  it('says a failure nothing showed in a toast, which the next try takes back', async () => {
    setForceStart.mockRejectedValueOnce(qbittorrentDown()).mockReturnValueOnce(new Promise(() => {}))
    const { result } = renderHook(() => useForceStart(), { wrapper: Providers })
    await act(() => result.current.set(DUNE, true))
    expect(await screen.findByRole('status', { name: saying(FAILED) })).toBeInTheDocument()
    act(() => void result.current.set(DUNE, true))
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()
  })

  it('leaves a failure to the place that shows the torrent', async () => {
    setForceStart.mockRejectedValueOnce(qbittorrentDown())
    const settled = vi.fn<ActionWatcher['settled']>()
    const { result } = renderHook(() => useForceStart({ torrents: [DUNE], settled }), { wrapper: Providers })
    expect(await act(() => result.current.set(DUNE, true))).toMatchObject({ ok: false, showing: true })
    expect(settled).toHaveBeenLastCalledWith({ ok: false, error: expect.any(api.QbittorrentError) }, [DUNE])
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()
  })
})

namesTheFailedLink('Download now’s toast, when the force start fails', {
  service: 'qbittorrent',
  show: async (error) => {
    setForceStart.mockRejectedValue(error)
    const { result } = renderHook(() => useForceStart(), { wrapper: Providers })
    await act(() => result.current.set(DUNE, true))
    return screen.findByRole('status', { name: saying(/Couldn’t reach/) })
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})
