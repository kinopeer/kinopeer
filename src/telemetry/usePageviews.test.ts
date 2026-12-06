import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { captureUsage } from './usage'
import { usePageviews } from './usePageviews'

vi.mock('./usage', () => ({ captureUsage: vi.fn() }))

describe('usePageviews', () => {
  beforeEach(() => {
    vi.mocked(captureUsage).mockClear()
  })

  it("captures the route's template, never the path", () => {
    renderHook(() => usePageviews('/title/movie/603', true))
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', { $pathname: '/title/:type/:id' })
  })

  it('captures again on each new path, the same template included', () => {
    const { rerender } = renderHook(({ path }) => usePageviews(path, true), { initialProps: { path: '/title/movie/603' } })
    rerender({ path: '/title/movie/604' })
    rerender({ path: '/settings' })
    expect(vi.mocked(captureUsage).mock.calls.map(([, properties]) => (properties as { $pathname?: string }).$pathname)).toEqual(['/title/:type/:id', '/title/:type/:id', '/settings'])
  })

  it('captures nothing again while the path stays', () => {
    const { rerender } = renderHook(() => usePageviews('/search', true))
    rerender()
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it("captures nothing while the app's screens aren't showing, and the screen once they are", () => {
    const { rerender } = renderHook(({ showing }) => usePageviews('/', showing), { initialProps: { showing: false } })
    expect(captureUsage).not.toHaveBeenCalled()
    rerender({ showing: true })
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', { $pathname: '/' })
  })

  it('captures nothing again when the screens show again on the same path, as after a lost connection', () => {
    const { rerender } = renderHook(({ showing }) => usePageviews('/settings', showing), { initialProps: { showing: true } })
    rerender({ showing: false })
    rerender({ showing: true })
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('captures nothing for a path that is none of the routes', () => {
    renderHook(() => usePageviews('/elsewhere', true))
    expect(captureUsage).not.toHaveBeenCalled()
  })
})
