import { act, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import { fakePoll, saying } from '../test/render'
import { EMPTY_SYNC_STATE } from '../torrents/sync'
import type { MainDataState } from '../torrents/useMainData'
import { useAltSpeedSwitch } from './useAltSpeedSwitch'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  toggleSpeedLimitsMode: vi.fn(),
}))
const toggle = vi.mocked(api.toggleSpeedLimitsMode)

const MAIN: MainDataState = {
  data: { ...EMPTY_SYNC_STATE, server: { use_alt_speed_limits: false } },
  offline: false,
  updatedAt: 0,
  requestedAt: 0,
  refresh: vi.fn(),
  poll: fakePoll().poll,
}

const FAILED = 'Couldn’t switch the speed limits. Try again.'
const ON = 'Alternative speed limits: ↓ 10 KB/\u2060s ↑ no limit'
/** When each switch is taken, which the polls' `requestedAt` is compared with. */
const NOW = 5_000

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useAltSpeedSwitch', () => {
  it('says a failed switch in a toast, and takes it back when the switch is pressed again', async () => {
    toggle.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockReturnValueOnce(new Promise(() => {}))
    const { result } = renderHook(() => useAltSpeedSwitch(MAIN), { wrapper: ToastProvider })
    act(() => result.current.toggle())
    expect(await screen.findByRole('status', { name: saying(FAILED) })).toBeInTheDocument()

    act(() => result.current.toggle())
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()
  })

  // qBittorrent reports the limits in force in its server state, the alternative ones while they're on
  // (4.6.0 and 5.3.1), so the toast says what the turtle did without asking for the preferences.
  it('says the alternative limits in force once the poll after the switch shows them on, no limit for 0, and nothing on turning them off', async () => {
    toggle.mockResolvedValue()
    const off = { ...MAIN, requestedAt: 1 }
    const { result, rerender } = renderHook((main: MainDataState) => useAltSpeedSwitch(main), { wrapper: ToastProvider, initialProps: off })
    await act(async () => result.current.toggle())
    // A poll sent before qBittorrent took the switch has no word on it.
    rerender({ ...off, data: { ...off.data!, server: { use_alt_speed_limits: false, dl_rate_limit: 0, up_rate_limit: 0 } }, requestedAt: 2 })
    expect(screen.queryByRole('status', { name: saying(ON) })).not.toBeInTheDocument()
    const on = { ...off, data: { ...off.data!, server: { use_alt_speed_limits: true, dl_rate_limit: 10_240, up_rate_limit: 0 } }, requestedAt: NOW + 1 }
    rerender(on)
    const toast = await screen.findByRole('status', { name: saying(ON) })
    // Each arrow kept with its value by a no-break space, so a line breaks between the two speeds.
    expect(toast.textContent).toContain('↓\u00a010')
    expect(toast.textContent).toContain('↑\u00a0no limit')
    expect(screen.getAllByRole('status', { name: saying(ON) })).toHaveLength(1)
    // Said once: a later poll with other limits says nothing more.
    rerender({ ...on, data: { ...on.data!, server: { ...on.data!.server, up_rate_limit: 20_480 } }, requestedAt: NOW + 2 })
    expect(screen.queryByRole('status', { name: saying('Alternative speed limits: ↓ 10 KB/\u2060s ↑ 20 KB/\u2060s') })).not.toBeInTheDocument()
    // Turning them off takes it back and says nothing.
    await act(async () => result.current.toggle())
    expect(screen.queryByRole('status', { name: saying(ON) })).not.toBeInTheDocument()
    rerender({ ...on, data: { ...on.data!, server: { use_alt_speed_limits: false, dl_rate_limit: 0, up_rate_limit: 0 } }, requestedAt: NOW + 2 })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('says a limit as the number typed for it in Settings, which qBittorrent keeps a little under', async () => {
    toggle.mockResolvedValue()
    const { result, rerender } = renderHook((main: MainDataState) => useAltSpeedSwitch(main), { wrapper: ToastProvider, initialProps: MAIN })
    await act(async () => result.current.toggle())
    // 1 and 2.5 MB/s, as qBittorrent keeps them.
    rerender({ ...MAIN, data: { ...MAIN.data!, server: { use_alt_speed_limits: true, dl_rate_limit: 999_424, up_rate_limit: 2_499_584 } }, requestedAt: NOW + 1 })
    expect(await screen.findByRole('status', { name: saying('Alternative speed limits: ↓ 1 MB/\u2060s ↑ 2.5 MB/\u2060s') })).toBeInTheDocument()
  })

  it('says nothing when the poll after the switch shows qBittorrent kept them off', async () => {
    toggle.mockResolvedValue()
    const { result, rerender } = renderHook((main: MainDataState) => useAltSpeedSwitch(main), { wrapper: ToastProvider, initialProps: MAIN })
    await act(async () => result.current.toggle())
    rerender({ ...MAIN, data: { ...MAIN.data!, server: { use_alt_speed_limits: false, dl_rate_limit: 0, up_rate_limit: 0 } }, requestedAt: NOW + 1 })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('says nothing when turned off though the poll after shows them still on', async () => {
    toggle.mockResolvedValue()
    const on = { ...MAIN, data: { ...MAIN.data!, server: { use_alt_speed_limits: true, dl_rate_limit: 10_240, up_rate_limit: 10_240 } } }
    const { result, rerender } = renderHook((main: MainDataState) => useAltSpeedSwitch(main), { wrapper: ToastProvider, initialProps: on })
    await act(async () => result.current.toggle())
    rerender({ ...on, requestedAt: NOW + 1 })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  // The switch asks for a poll as qBittorrent takes it, which the store stamps in the same moment.
  it('says the limits from the poll the switch asks for itself, sent in the same millisecond qBittorrent took it', async () => {
    toggle.mockResolvedValue()
    const { result, rerender } = renderHook((main: MainDataState) => useAltSpeedSwitch(main), { wrapper: ToastProvider, initialProps: MAIN })
    await act(async () => result.current.toggle())
    rerender({ ...MAIN, data: { ...MAIN.data!, server: { use_alt_speed_limits: true, dl_rate_limit: 10_240, up_rate_limit: 0 } }, requestedAt: NOW })
    expect(await screen.findByRole('status', { name: saying(ON) })).toBeInTheDocument()
  })

  it('says nothing when turned off again before the poll after turning them on, though that poll shows them on', async () => {
    toggle.mockResolvedValue()
    const { result, rerender } = renderHook((main: MainDataState) => useAltSpeedSwitch(main), { wrapper: ToastProvider, initialProps: MAIN })
    await act(async () => result.current.toggle())
    vi.setSystemTime(NOW + 10)
    await act(async () => result.current.toggle())
    // Sent as qBittorrent took the first switch, so before the second.
    rerender({ ...MAIN, data: { ...MAIN.data!, server: { use_alt_speed_limits: true, dl_rate_limit: 10_240, up_rate_limit: 0 } }, requestedAt: NOW })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
