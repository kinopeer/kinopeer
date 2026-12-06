import { renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MainDataContext, createMainDataStore, type MainDataStore } from '../torrents/useMainData'
import { useWebuiHeartbeat } from './useWebuiHeartbeat'
import { startWebuiHeartbeat } from './webuiHeartbeat'

vi.mock('./webuiHeartbeat', () => ({ startWebuiHeartbeat: vi.fn() }))

const stop = vi.fn()

beforeEach(() => {
  stop.mockReset()
  vi.mocked(startWebuiHeartbeat).mockReset().mockReturnValue(stop)
})

function withStore(store: MainDataStore) {
  return ({ children }: { children: ReactNode }) => createElement(MainDataContext.Provider, { value: store }, children)
}

describe('useWebuiHeartbeat', () => {
  it("starts the WebUI build's heartbeat over the shared poll, and stops it with the screens", () => {
    vi.stubGlobal('__WEBUI__', true)
    const store = createMainDataStore()
    const { unmount } = renderHook(() => useWebuiHeartbeat('5.2.0'), { wrapper: withStore(store) })
    expect(startWebuiHeartbeat).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ watch: store.watch, qbittorrentVersion: '5.2.0' }))
    expect(stop).not.toHaveBeenCalled()
    unmount()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it("starts again with qBittorrent's version as the session reads it anew (round 1)", () => {
    vi.stubGlobal('__WEBUI__', true)
    const store = createMainDataStore()
    const { rerender } = renderHook(({ version }) => useWebuiHeartbeat(version), { wrapper: withStore(store), initialProps: { version: '5.2.0' } })
    rerender({ version: '5.2.1' })
    expect(stop).toHaveBeenCalledTimes(1)
    expect(startWebuiHeartbeat).toHaveBeenLastCalledWith(expect.objectContaining({ qbittorrentVersion: '5.2.1' }))
  })

  it("counts the torrents of the poll's last answer, none before its first", () => {
    vi.stubGlobal('__WEBUI__', true)
    const store = createMainDataStore()
    const snapshot = vi.spyOn(store, 'getSnapshot')
    renderHook(() => useWebuiHeartbeat('5.2.0'), { wrapper: withStore(store) })
    const { torrents } = vi.mocked(startWebuiHeartbeat).mock.calls[0][0]
    expect(torrents()).toBeUndefined()
    snapshot.mockReturnValue({ data: { torrents: { a: {}, b: {} } }, offline: false, updatedAt: 1, requestedAt: 1 } as unknown as ReturnType<MainDataStore['getSnapshot']>)
    expect(torrents()).toBe(2)
  })

  it("starts nothing in the server build, whose server sends the heartbeat", () => {
    renderHook(() => useWebuiHeartbeat('5.2.0'), { wrapper: withStore(createMainDataStore()) })
    expect(startWebuiHeartbeat).not.toHaveBeenCalled()
  })
})
