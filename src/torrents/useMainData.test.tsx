import { act, cleanup, render, renderHook } from '@testing-library/react'
import { useEffect, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import { torrent } from '../test/fixtures'
import { qbittorrentDown } from '../test/render'
import { MainDataProvider } from './MainDataProvider'
import { TorrentRequestsProvider } from './TorrentRequestsProvider'
import { OFFLINE_POLL_INTERVAL_MS, POLL_INTERVAL_MS } from './pollIntervals'
import { resetOneOffTorrents } from './oneOffTorrents'
import * as serverMatches from './serverMatches'
import { timeoutReason } from '../logic/withTimeout'
import { POLL_TIMEOUT_MS, createMainDataStore, useFreeSpace, useLastTorrents, useMainData } from './useMainData'
import { useTorrentRequests } from './useTorrentRequests'
import { traceTorrentList } from '../telemetry/tracing'

vi.mock('../api/qbittorrent', async (importOriginal) => {
  const actual = await importOriginal<typeof api>()
  return { ...actual, getMainData: vi.fn(), getTorrents: vi.fn() }
})

vi.mock('../telemetry/tracing', () => ({ traceTorrentList: vi.fn() }))

vi.mock('./serverMatches', async (importOriginal) => ({
  ...(await importOriginal<typeof serverMatches>()),
  checkMissingMatches: vi.fn(),
}))

const getMainData = vi.mocked(api.getMainData)
const getTorrents = vi.mocked(api.getTorrents)

/** `useLastTorrents`' select that keeps the torrents as they are. */
const all = (torrents: api.Torrent[] | undefined) => torrents

/** A request that hangs, as fetch does, failing only when its signal aborts. */
const hang = (_rid?: number, signal?: AbortSignal) =>
  new Promise<api.MainData>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))

/** Hides or shows the page, as switching tabs does. */
function setHidden(hidden: boolean) {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden)
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  resetOneOffTorrents()
})

afterEach(() => {
  // Unmount while the clock is still fake and let the stores' idle stop run, so no store from this
  // test still listens to `online` or `visibilitychange` in the next one.
  cleanup()
  vi.advanceTimersByTime(0)
  vi.useRealTimers()
})

describe('useMainData', () => {
  it("hands the WebUI build's matches every torrent qBittorrent has with each answer, for the check no server makes there", async () => {
    vi.stubGlobal('__WEBUI__', true)
    getMainData
      .mockResolvedValueOnce({ rid: 1, full_update: true, torrents: { a: { name: 'A' }, b: { name: 'B' } } })
      .mockResolvedValueOnce({ rid: 2, torrents_removed: ['b'] })
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(vi.mocked(serverMatches.checkMissingMatches)).toHaveBeenLastCalledWith({ a: expect.objectContaining({ name: 'A' }), b: expect.objectContaining({ name: 'B' }) })
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(vi.mocked(serverMatches.checkMissingMatches)).toHaveBeenLastCalledWith({ a: expect.objectContaining({ name: 'A' }) })
    // A poll that brought no answer says nothing of what qBittorrent has.
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(3)
    expect(vi.mocked(serverMatches.checkMissingMatches)).toHaveBeenCalledTimes(2)
  })

  it("leaves that check to Kinopeer's server in its build", async () => {
    getMainData.mockResolvedValueOnce({ rid: 1, full_update: true, torrents: { a: { name: 'A' } } })
    const { result } = renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(result.current.data?.torrents.a).toBeDefined()
    expect(vi.mocked(serverMatches.checkMissingMatches)).not.toHaveBeenCalled()
  })

  it('polls with the last response id and merges the deltas', async () => {
    getMainData
      .mockResolvedValueOnce({ rid: 1, full_update: true, torrents: { a: { name: 'A', progress: 0 } } })
      .mockResolvedValueOnce({ rid: 2, torrents: { a: { progress: 0.5 } } })

    const { result } = renderHook(() => useMainData(vi.fn()))
    expect(result.current.data).toBeNull()

    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(result.current.data?.torrents.a.progress).toBe(0)

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenLastCalledWith(1, expect.any(AbortSignal))
    expect(result.current.data?.torrents.a).toEqual({ hash: 'a', name: 'A', progress: 0.5 })
  })

  it('keeps the last state while offline and recovers', async () => {
    getMainData
      .mockResolvedValueOnce({ rid: 1, full_update: true, torrents: { a: { name: 'A' } } })
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ rid: 2 })

    const { result } = renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(result.current.offline).toBe(true)
    expect(result.current.data?.torrents.a.name).toBe('A')

    await act(() => vi.advanceTimersByTimeAsync(OFFLINE_POLL_INTERVAL_MS))
    expect(result.current.offline).toBe(false)
  })

  it('tells request tracing of each list of torrents the poll answers with, not of a poll that failed (#646)', async () => {
    getMainData.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({ rid: 1, full_update: true, torrents: {} })
    renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(traceTorrentList).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(OFFLINE_POLL_INTERVAL_MS))
    expect(traceTorrentList).toHaveBeenCalledTimes(1)
  })

  it('says who did not answer: Kinopeer on a network failure, qBittorrent on the bridge’s, and forgets it on an answer', async () => {
    getMainData
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(qbittorrentDown())
      .mockResolvedValueOnce({ rid: 1 })
    const { result } = renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(result.current).toMatchObject({ offline: true, unreachable: 'unreached' })
    expect(result.current.poll.getPollState()).toMatchObject({ offline: true, unreachable: 'unreached' })

    await act(() => vi.advanceTimersByTimeAsync(OFFLINE_POLL_INTERVAL_MS))
    expect(result.current).toMatchObject({ offline: true, unreachable: 'qbittorrent' })
    expect(result.current.poll.getPollState()).toMatchObject({ unreachable: 'qbittorrent' })

    await act(() => vi.advanceTimersByTimeAsync(OFFLINE_POLL_INTERVAL_MS))
    expect(result.current.offline).toBe(false)
    expect(result.current.unreachable).toBeUndefined()
    expect(result.current.poll.getPollState().unreachable).toBeUndefined()
  })

  it('polls right away on refresh', async () => {
    getMainData.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ rid: 1 })
    const { result } = renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(result.current.offline).toBe(true)

    await act(async () => result.current.refresh())
    expect(result.current.offline).toBe(false)
    expect(getMainData).toHaveBeenCalledTimes(2)
  })

  it('polls again as soon as the poll in flight is answered when refreshed meanwhile, since that one went out before', async () => {
    let answer: (data: api.MainData) => void = () => {}
    getMainData.mockReturnValueOnce(new Promise((resolve) => (answer = resolve))).mockResolvedValue({ rid: 2 })
    const { result } = renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(0))
    act(() => result.current.refresh())
    expect(getMainData).toHaveBeenCalledTimes(1)

    await act(async () => answer({ rid: 1, full_update: true }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    // Not at the next tick, 2 s later.
    expect(getMainData).toHaveBeenCalledTimes(2)
    // Then back to the usual interval.
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1))
    expect(getMainData).toHaveBeenCalledTimes(2)
  })

  it('says when the request behind the data was sent', async () => {
    let answer: (data: api.MainData) => void = () => {}
    getMainData.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { result } = renderHook(() => useMainData(vi.fn()))
    expect(result.current.requestedAt).toBeNull()
    const sentAt = Date.now()

    await act(() => vi.advanceTimersByTimeAsync(500))
    await act(async () => answer({ rid: 1, full_update: true }))
    expect(result.current.requestedAt).toBe(sentAt)
    expect(result.current.updatedAt).toBe(sentAt + 500)
  })

  it('gives up a poll that hangs, shows offline and polls again', async () => {
    getMainData
      .mockResolvedValueOnce({ rid: 1, full_update: true, torrents: { a: { name: 'A' } } })
      .mockImplementationOnce(hang)
      .mockResolvedValue({ rid: 2 })
    const { result } = renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(2)

    await act(() => vi.advanceTimersByTimeAsync(POLL_TIMEOUT_MS - 1))
    expect(result.current.offline).toBe(false)
    expect(result.current.poll.getPollState().inFlight).toBe(true)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(result.current.offline).toBe(true)
    expect(result.current.data?.torrents.a.name).toBe('A')
    expect(result.current.poll.getPollState().inFlight).toBe(false)

    await act(() => vi.advanceTimersByTimeAsync(OFFLINE_POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(3)
    expect(result.current.offline).toBe(false)
  })

  it('gives up a poll that hangs with a TimeoutError, so its call reads as a timeout, and one dropped as an abort', async () => {
    getMainData.mockImplementationOnce(hang).mockImplementationOnce(hang).mockResolvedValue({ rid: 1 })
    renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(POLL_TIMEOUT_MS))
    const [[, timedOut]] = getMainData.mock.calls
    expect(timedOut?.reason).toMatchObject({ name: 'TimeoutError', message: timeoutReason().message })

    await act(() => vi.advanceTimersByTimeAsync(OFFLINE_POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(2)
    act(() => setHidden(true))
    const [, [, dropped]] = getMainData.mock.calls
    expect(dropped?.reason).toMatchObject({ name: 'AbortError' })
  })

  it('gives up a poll that hangs when the device comes back online and polls again at once', async () => {
    getMainData
      .mockResolvedValueOnce({ rid: 1, full_update: true, torrents: { a: { name: 'A' } } })
      .mockImplementationOnce(hang)
      .mockResolvedValue({ rid: 2, torrents: { a: { name: 'B' } } })
    const shown: boolean[] = []
    const { result } = renderHook(() => {
      const main = useMainData(vi.fn())
      shown.push(main.offline)
      return main
    })
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(2)

    window.dispatchEvent(new Event('online'))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getMainData).toHaveBeenCalledTimes(3)
    expect(result.current.data?.torrents.a.name).toBe('B')
    // Given up, not failed: the screens never said qBittorrent stopped answering.
    expect(shown).not.toContain(true)
  })

  it('doesn’t poll while the page is hidden, and polls as soon as it’s back', async () => {
    getMainData.mockResolvedValue({ rid: 1 })
    renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(0))
    act(() => setHidden(true))
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3))
    expect(getMainData).toHaveBeenCalledTimes(1)

    act(() => setHidden(false))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getMainData).toHaveBeenCalledTimes(2)
  })

  it('gives up a poll in flight when the page is hidden, without going offline, and polls when it’s back', async () => {
    getMainData.mockImplementationOnce(hang).mockResolvedValue({ rid: 1 })
    const { result } = renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(0))
    const [[, signal]] = getMainData.mock.calls

    act(() => setHidden(true))
    expect(signal?.aborted).toBe(true)
    await act(() => vi.advanceTimersByTimeAsync(POLL_TIMEOUT_MS))
    expect(result.current.offline).toBe(false)
    expect(result.current.poll.getPollState().inFlight).toBe(false)
    // Nothing polls while hidden, the device coming back online included.
    window.dispatchEvent(new Event('online'))
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(1)

    act(() => setHidden(false))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getMainData).toHaveBeenCalledTimes(2)
    expect(result.current.data).not.toBeNull()
  })

  it('doesn’t time out a poll answered in time', async () => {
    const signals: (AbortSignal | undefined)[] = []
    getMainData.mockImplementation(async (_rid, signal) => {
      signals.push(signal)
      return { rid: 1 }
    })
    const { result } = renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(0))
    // Past the first poll's timeout, which its answer cancelled.
    await act(() => vi.advanceTimersByTimeAsync(POLL_TIMEOUT_MS))
    expect(signals[0]?.aborted).toBe(false)
    expect(result.current.offline).toBe(false)
  })

  it('says whether a poll is in flight, apart from the data, so a request going out renders no screen', async () => {
    let answer: (data: api.MainData) => void = () => {}
    getMainData.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    let renders = 0
    const { result } = renderHook(() => {
      renders += 1
      return useMainData(vi.fn())
    })
    const { poll } = result.current
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(poll.getPollState()).toEqual({ inFlight: true, offline: false, updatedAt: null })

    await act(async () => answer({ rid: 1, full_update: true }))
    const answeredAt = Date.now()
    expect(poll.getPollState()).toEqual({ inFlight: false, offline: false, updatedAt: answeredAt })
    const settled = renders

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(poll.getPollState()).toEqual({ inFlight: true, offline: false, updatedAt: answeredAt })
    expect(renders).toBe(settled)
    expect(result.current.poll).toBe(poll)
  })

  it('reports an expired session once and stops', async () => {
    getMainData.mockRejectedValue(new api.UnauthorizedError())
    const onUnauthorized = vi.fn()
    renderHook(() => useMainData(onUnauthorized))

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3))
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(getMainData).toHaveBeenCalledTimes(1)
  })

  it('doesn’t report an expired session that answers a poll after everyone left', async () => {
    let reject: (error: Error) => void = () => {}
    getMainData.mockReturnValueOnce(new Promise((_resolve, fail) => (reject = fail)))
    const onUnauthorized = vi.fn()
    const { unmount } = renderHook(() => useMainData(onUnauthorized))
    await act(() => vi.advanceTimersByTimeAsync(0))
    unmount()
    // The store stops a moment after its last subscriber leaves.
    await vi.advanceTimersByTimeAsync(0)

    reject(new api.UnauthorizedError())
    await vi.advanceTimersByTimeAsync(0)
    expect(getMainData).toHaveBeenCalledTimes(1)
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('stops polling on unmount', async () => {
    getMainData.mockResolvedValue({ rid: 1 })
    const { unmount } = renderHook(() => useMainData(vi.fn()))
    await act(() => vi.advanceTimersByTimeAsync(0))
    unmount()
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3)
    expect(getMainData).toHaveBeenCalledTimes(1)
  })
})

describe('useFreeSpace', () => {
  it('polls on its own outside a provider and renders only when the free space changes', async () => {
    getMainData.mockResolvedValue({ rid: 1, full_update: true, server_state: { free_space_on_disk: 40e9, dl_info_speed: 1 } })
    let renders = 0
    const { result } = renderHook(() => {
      renders += 1
      return useFreeSpace()
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(result.current).toBe(40e9)
    const settled = renders

    getMainData.mockResolvedValue({ rid: 2, server_state: { dl_info_speed: 2 } })
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(2)
    expect(renders).toBe(settled)

    getMainData.mockResolvedValue({ rid: 3, server_state: { free_space_on_disk: 30e9 } })
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(result.current).toBe(30e9)
  })

  it('shares the provider’s poll', async () => {
    getMainData.mockResolvedValue({ rid: 1, full_update: true, server_state: { free_space_on_disk: 40e9 } })
    const wrapper = ({ children }: { children: ReactNode }) => <MainDataProvider onUnauthorized={vi.fn()}>{children}</MainDataProvider>
    const { result } = renderHook(() => [useMainData(), useFreeSpace()] as const, { wrapper })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getMainData).toHaveBeenCalledTimes(1)
    expect(result.current[1]).toBe(40e9)
  })
})

describe('createMainDataStore', () => {
  it('tells a watcher of every change without starting the poll, until it stops watching', async () => {
    getMainData.mockResolvedValue({ rid: 1, full_update: true })
    const store = createMainDataStore()
    const watcher = vi.fn()
    const stopWatching = store.watch(watcher)
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
    expect(getMainData).not.toHaveBeenCalled()

    const leave = store.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(watcher).toHaveBeenCalled()

    stopWatching()
    watcher.mockClear()
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
    expect(getMainData).toHaveBeenCalledTimes(2)
    expect(watcher).not.toHaveBeenCalled()
    leave()
  })
})

describe('useLastTorrents', () => {
  const ONE_OFF = [torrent('b')]
  const inProvider = ({ children }: { children: ReactNode }) => <MainDataProvider onUnauthorized={vi.fn()}>{children}</MainDataProvider>

  beforeEach(() => {
    getTorrents.mockResolvedValue(ONE_OFF)
    getMainData.mockResolvedValue({ rid: 1, full_update: true, torrents: { a: { name: 'A' } } })
  })

  it('asks for the torrents once, without starting the poll, before the poll has run', async () => {
    const { result } = renderHook(() => [useLastTorrents(all), useLastTorrents(all)], { wrapper: inProvider })
    expect(result.current[0]).toBeUndefined()
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3))
    expect(result.current).toEqual([ONE_OFF, ONE_OFF])
    expect(getTorrents).toHaveBeenCalledTimes(1)
    expect(getMainData).not.toHaveBeenCalled()
  })

  it('doesn’t ask for a screen gone before it could', async () => {
    const { unmount } = renderHook(() => useLastTorrents(all), { wrapper: inProvider })
    unmount()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getTorrents).not.toHaveBeenCalled()
  })

  it('asks for them once outside a provider too', async () => {
    const { result } = renderHook(() => useLastTorrents(all))
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3))
    expect(result.current).toBe(ONE_OFF)
    expect(getTorrents).toHaveBeenCalledTimes(1)
    expect(getMainData).not.toHaveBeenCalled()
  })

  it('gives the poll’s last torrents once a screen has polled, asking nothing, and follows the poll while one runs', async () => {
    function Poller() {
      useMainData()
      return null
    }
    function Screen({ polling }: { polling: boolean }) {
      const torrents = useLastTorrents(all)
      return (
        <>
          {polling && <Poller />}
          <p>{torrents?.map((one) => one.name).join(',') ?? 'none'}</p>
        </>
      )
    }
    const { rerender, container } = render(<Screen polling />, { wrapper: inProvider })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(container).toHaveTextContent('A')

    getMainData.mockResolvedValue({ rid: 2, torrents: { a: { name: 'A2' } } })
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(container).toHaveTextContent('A2')

    rerender(<Screen polling={false} />)
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3))
    expect(container).toHaveTextContent('A2')
    expect(getMainData).toHaveBeenCalledTimes(2)
    expect(getTorrents).not.toHaveBeenCalled()
  })

  it('doesn’t ask when a screen beside it starts the poll as they open', async () => {
    function Sidebar() {
      useMainData()
      return null
    }
    function Screen() {
      const torrents = useLastTorrents(all)
      return <p>{torrents?.map((one) => one.name).join(',') ?? 'none'}</p>
    }
    // The screen's effects run before the sidebar's, which starts the poll.
    const { container } = render(
      <>
        <Screen />
        <Sidebar />
      </>,
      { wrapper: inProvider },
    )
    expect(container).toHaveTextContent('none')
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(container).toHaveTextContent('A')
    expect(getTorrents).not.toHaveBeenCalled()
  })

  it('asks for them once the poll in flight as the last screen that polled leaves goes unanswered', async () => {
    let answer!: (data: api.MainData) => void
    getMainData.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    function Downloads() {
      useMainData()
      return null
    }
    function Search() {
      const torrents = useLastTorrents(all)
      return <p>{torrents?.map((one) => one.name).join(',') ?? 'none'}</p>
    }
    const app = (downloads: boolean) => (downloads ? <Downloads /> : <Search />)
    const { rerender, container } = render(app(true), { wrapper: inProvider })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getMainData).toHaveBeenCalledTimes(1)

    // Search opens while Downloads' first poll is out; nothing polls then, so its answer is dropped.
    rerender(app(false))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getTorrents).not.toHaveBeenCalled()
    answer({ rid: 1, full_update: true, torrents: { a: { name: 'A' } } })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(container).toHaveTextContent('b')
    expect(getTorrents).toHaveBeenCalledTimes(1)
  })

  it('stops selecting for a screen that has gone', async () => {
    const select = vi.fn(all)
    function Poller() {
      useMainData()
      return null
    }
    function Search() {
      useLastTorrents(select)
      return null
    }
    const app = (search: boolean) => (
      <>
        <Poller />
        {search && <Search />}
      </>
    )
    const { rerender } = render(app(true), { wrapper: inProvider })
    await act(() => vi.advanceTimersByTimeAsync(0))
    getMainData.mockResolvedValue({ rid: 2, torrents: { a: { progress: 0.5 } } })
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    const calls = select.mock.calls.length
    expect(calls).toBeGreaterThan(0)

    rerender(app(false))
    getMainData.mockResolvedValue({ rid: 3, torrents: { a: { progress: 0.6 } } })
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3))
    expect(getMainData).toHaveBeenCalledTimes(5)
    expect(select).toHaveBeenCalledTimes(calls)
  })

  it('takes the poll’s torrents over the ones asked once, as soon as it has them', async () => {
    let poll = false
    function Screen() {
      const torrents = useLastTorrents(all)
      return (
        <>
          {poll && <Poller />}
          <p>{torrents?.map((one) => one.name).join(',') ?? 'none'}</p>
        </>
      )
    }
    function Poller() {
      useMainData()
      return null
    }
    const { rerender, container } = render(<Screen />, { wrapper: inProvider })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(container).toHaveTextContent('b')
    poll = true
    rerender(<Screen />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(container).toHaveTextContent('A')
  })
})

describe('MainDataProvider', () => {
  const provider = (onUnauthorized: () => void) =>
    function Wrapper({ children }: { children: ReactNode }) {
      return <MainDataProvider onUnauthorized={onUnauthorized}>{children}</MainDataProvider>
    }

  it('shares one poll between everyone under it', async () => {
    getMainData.mockResolvedValue({ rid: 1, full_update: true, torrents: { a: { name: 'A' } } })
    const { result } = renderHook(() => [useMainData(), useMainData()], { wrapper: provider(vi.fn()) })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getMainData).toHaveBeenCalledTimes(1)
    expect(result.current[0].data).toBe(result.current[1].data)

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(2)
  })

  it('polls only while someone uses it, and starts again from the last state', async () => {
    getMainData.mockResolvedValue({ rid: 1, full_update: true, torrents: { a: { name: 'A' } } })
    let seen: string | undefined
    function User() {
      const name = useMainData().data?.torrents.a.name
      useEffect(() => {
        seen = name
      }, [name])
      return null
    }
    const app = (on: boolean) => <MainDataProvider onUnauthorized={vi.fn()}>{on && <User />}</MainDataProvider>
    const { rerender } = render(app(true))
    await act(() => vi.advanceTimersByTimeAsync(0))
    rerender(app(false))
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3))
    expect(getMainData).toHaveBeenCalledTimes(1)

    seen = undefined
    rerender(app(true))
    expect(seen).toBe('A')
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getMainData).toHaveBeenCalledTimes(2)
    expect(getMainData).toHaveBeenLastCalledWith(1, expect.any(AbortSignal))
  })

  describe('started again', () => {
    /** A screen that uses the poll, on or off, as moving between screens mounts and unmounts it. */
    const app = (on: boolean) => <MainDataProvider onUnauthorized={vi.fn()}>{on && <Polling />}</MainDataProvider>
    let refresh = () => {}
    function Polling() {
      refresh = useMainData().refresh
      return null
    }
    /** Leaves for that long, then comes back, as a move to a screen without the poll and back does. */
    async function leaveFor(rerender: (ui: ReactNode) => void, ms: number) {
      rerender(app(false))
      await act(() => vi.advanceTimersByTimeAsync(ms))
      rerender(app(true))
      await act(() => vi.advanceTimersByTimeAsync(0))
    }

    it('waits for what’s left of its interval since the last answer, then keeps the interval (#385)', async () => {
      getMainData.mockResolvedValue({ rid: 1 })
      const { rerender } = render(app(true))
      await act(() => vi.advanceTimersByTimeAsync(0))
      await leaveFor(rerender, 500)
      expect(getMainData).toHaveBeenCalledTimes(1)

      await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 500 - 1))
      expect(getMainData).toHaveBeenCalledTimes(1)
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(getMainData).toHaveBeenCalledTimes(2)
      await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
      expect(getMainData).toHaveBeenCalledTimes(3)
    })

    it('waits no longer than its interval when the clock was set back meanwhile', async () => {
      getMainData.mockResolvedValue({ rid: 1 })
      const { rerender } = render(app(true))
      await act(() => vi.advanceTimersByTimeAsync(0))
      rerender(app(false))
      await act(() => vi.advanceTimersByTimeAsync(500))
      vi.setSystemTime(Date.now() - 10 * 60_000)
      rerender(app(true))
      await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1))
      expect(getMainData).toHaveBeenCalledTimes(1)
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(getMainData).toHaveBeenCalledTimes(2)
    })

    it('polls at once when its interval is up meanwhile', async () => {
      getMainData.mockResolvedValue({ rid: 1 })
      const { rerender } = render(app(true))
      await act(() => vi.advanceTimersByTimeAsync(0))
      await leaveFor(rerender, POLL_INTERVAL_MS)
      expect(getMainData).toHaveBeenCalledTimes(2)
    })

    it('polls at once when its last poll failed: the device may have come back online while nothing listened', async () => {
      getMainData.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ rid: 1 })
      const { rerender } = render(app(true))
      await act(() => vi.advanceTimersByTimeAsync(0))
      rerender(app(false))
      await act(() => vi.advanceTimersByTimeAsync(0))
      window.dispatchEvent(new Event('online'))
      await act(() => vi.advanceTimersByTimeAsync(500))

      rerender(app(true))
      // As it subscribes, not after the rest of the slower retry.
      expect(getMainData).toHaveBeenCalledTimes(2)
    })

    it('polls at once when refreshed while nothing used it', async () => {
      getMainData.mockResolvedValue({ rid: 1 })
      const { rerender } = render(app(true))
      await act(() => vi.advanceTimersByTimeAsync(0))
      rerender(app(false))
      await act(() => vi.advanceTimersByTimeAsync(200))
      // A sheet's request settling after the person moved to a screen without the poll.
      act(() => refresh())
      expect(getMainData).toHaveBeenCalledTimes(1)

      rerender(app(true))
      expect(getMainData).toHaveBeenCalledTimes(2)
    })

    it('polls at once when the answer of the poll in flight as everyone left was dropped, a refresh before its time included', async () => {
      let answer: (data: api.MainData) => void = () => {}
      getMainData
        .mockResolvedValueOnce({ rid: 1, full_update: true })
        .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
        .mockResolvedValue({ rid: 3 })
      const { rerender } = render(app(true))
      await act(() => vi.advanceTimersByTimeAsync(0))
      act(() => refresh())
      rerender(app(false))
      await act(() => vi.advanceTimersByTimeAsync(0))
      await act(async () => answer({ rid: 2 }))

      rerender(app(true))
      // As it subscribes, not on a timer.
      expect(getMainData).toHaveBeenCalledTimes(3)
    })

    it('polls at once when the poll in flight was given up as the page was hidden', async () => {
      getMainData.mockResolvedValueOnce({ rid: 1 }).mockImplementationOnce(hang).mockResolvedValue({ rid: 2 })
      const { rerender } = render(app(true))
      await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
      expect(getMainData).toHaveBeenCalledTimes(2)
      act(() => setHidden(true))
      rerender(app(false))
      await act(() => vi.advanceTimersByTimeAsync(0))
      // Shown while nothing uses the poll, so nothing polls as the page comes back.
      act(() => setHidden(false))

      rerender(app(true))
      // As it subscribes, not on a timer.
      expect(getMainData).toHaveBeenCalledTimes(3)
    })

    it('polls at once while it waits on a refresh, the device coming back online or the page being shown, and keeps one rhythm', async () => {
      getMainData.mockResolvedValue({ rid: 1 })
      const { rerender } = render(app(true))
      await act(() => vi.advanceTimersByTimeAsync(0))

      const ways = [
        () => refresh(),
        () => window.dispatchEvent(new Event('online')),
        () => setHidden(false),
      ]
      for (const way of ways) {
        const before = getMainData.mock.calls.length
        await leaveFor(rerender, 500)
        expect(getMainData).toHaveBeenCalledTimes(before)
        act(way)
        await act(() => vi.advanceTimersByTimeAsync(0))
        expect(getMainData).toHaveBeenCalledTimes(before + 1)
        // The wait it was in is over: the next poll is an interval after this one's answer.
        await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1))
        expect(getMainData).toHaveBeenCalledTimes(before + 1)
        await act(() => vi.advanceTimersByTimeAsync(1))
        expect(getMainData).toHaveBeenCalledTimes(before + 2)
      }
    })
  })

  it('reports an expired session to the provider’s handler', async () => {
    getMainData.mockRejectedValue(new api.UnauthorizedError())
    const onUnauthorized = vi.fn()
    renderHook(() => useMainData(), { wrapper: provider(onUnauthorized) })
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3))
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })
})

describe('useMainData under a TorrentRequestsProvider', () => {
  function Providers({ children }: { children: ReactNode }) {
    return (
      <MainDataProvider onUnauthorized={vi.fn()}>
        <TorrentRequestsProvider>{children}</TorrentRequestsProvider>
      </MainDataProvider>
    )
  }

  it('shows the state a request expects until a poll sent after qBittorrent took it, which has the final word', async () => {
    const downloading = { rid: 1, full_update: true, torrents: { a: { name: 'A', state: 'downloading' as const } } }
    let answerEarlier = () => {}
    getMainData
      .mockResolvedValueOnce(downloading)
      .mockReturnValueOnce(new Promise((resolve) => (answerEarlier = () => resolve(downloading))))
      // A request that holds nothing: the poll after it says what qBittorrent has.
      .mockResolvedValueOnce(downloading)
    const { result } = renderHook(() => ({ main: useMainData(), requests: useTorrentRequests() }), { wrapper: Providers })
    await act(() => vi.advanceTimersByTimeAsync(0))

    // A poll goes out, then qBittorrent takes a pause before that poll is answered.
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(2)
    let pause = () => {}
    const sent = result.current.requests.send('pause', result.current.main.data!.torrents.a, false, () => new Promise((resolve) => (pause = resolve)), {
      expect: (torrent) => ({ ...torrent, state: 'stoppedDL' }),
    })
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(result.current.main.data?.torrents.a.state).toBe('downloading')
    await act(async () => {
      pause()
      await sent
    })
    expect(result.current.main.data?.torrents.a.state).toBe('stoppedDL')

    // The poll sent before is answered with the old state, which the expected one stays over.
    await act(async () => answerEarlier())
    expect(result.current.main.data?.torrents.a.state).toBe('stoppedDL')
    // The poll the request asked for goes out once that one is answered, and decides.
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getMainData).toHaveBeenCalledTimes(3)
    expect(result.current.main.data?.torrents.a.state).toBe('downloading')
  })

  it('shows what a request expects to the screens that read the poll without starting it, until a poll sent after it', async () => {
    let confirm!: (data: api.MainData) => void
    getMainData
      .mockResolvedValueOnce({ rid: 1, full_update: true, torrents: { a: { name: 'A' }, c: { name: 'C' } } })
      .mockReturnValueOnce(new Promise((resolve) => (confirm = resolve)))
      .mockImplementation(hang)
    const { result } = renderHook(() => ({ last: useLastTorrents(all), main: useMainData(), requests: useTorrentRequests() }), {
      wrapper: Providers,
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(result.current.last?.map((one) => one.hash)).toEqual(['a', 'c'])

    // Deleted later than the poll that brought it was sent; the poll it asks for is out.
    await act(() => vi.advanceTimersByTimeAsync(500))
    await act(() =>
      result.current.requests.send('delete', result.current.main.data!.torrents.a, false, () => Promise.resolve(), {
        expect: () => undefined,
      }),
    )
    expect(getMainData).toHaveBeenCalledTimes(2)
    expect(result.current.last?.map((one) => one.hash)).toEqual(['c'])

    // That poll, sent after the request settled, still has it (added back meanwhile): qBittorrent's word wins.
    await act(async () => confirm({ rid: 2 }))
    expect(result.current.last?.map((one) => one.hash)).toEqual(['a', 'c'])
  })

  it('keeps the state over the polls sent within the request’s hold, then leaves the word to qBittorrent', async () => {
    const downloading = { rid: 1, full_update: true, torrents: { a: { name: 'A', state: 'downloading' as const } } }
    // qBittorrent reports a pause only at its next refresh: until then it answers with nothing new.
    getMainData.mockResolvedValueOnce(downloading).mockResolvedValue({ rid: 1 })
    const { result } = renderHook(() => ({ main: useMainData(), requests: useTorrentRequests() }), { wrapper: Providers })
    await act(() => vi.advanceTimersByTimeAsync(0))

    await act(() =>
      result.current.requests.send('pause', result.current.main.data!.torrents.a, false, () => Promise.resolve(), {
        expect: (torrent) => ({ ...torrent, state: 'stoppedDL' }),
        hold: () => POLL_INTERVAL_MS + 500,
      }),
    )
    // The poll the request asked for, and the next one, are sent within the hold.
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(getMainData).toHaveBeenCalledTimes(2)
    expect(result.current.main.data?.torrents.a.state).toBe('stoppedDL')
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(3)
    expect(result.current.main.data?.torrents.a.state).toBe('stoppedDL')

    // Still downloading in the first poll sent after the hold: that's qBittorrent's word (its
    // scheduler started it again).
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS))
    expect(getMainData).toHaveBeenCalledTimes(4)
    expect(result.current.main.data?.torrents.a.state).toBe('downloading')
  })
})
