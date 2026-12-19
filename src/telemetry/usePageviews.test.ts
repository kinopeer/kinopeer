import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguagePreference } from '../i18n/language'
import { DESKTOP_QUERY } from '../lib/breakpoints'
import { setThemePreference } from '../theme/theme'
import { captureUsage } from './usage'
import { usePageviews } from './usePageviews'

vi.mock('./usage', () => ({ captureUsage: vi.fn() }))

/**
 * A browser tab in English with the theme following the system, in the phone's layout (no
 * matchMedia: src/test-setup.ts), as every test starts.
 */
const SETUP = { language: 'en', theme: 'system', display: 'browser', layout: 'phone' }

describe('usePageviews', () => {
  beforeEach(() => {
    vi.mocked(captureUsage).mockClear()
  })

  it("captures the route's template, never the path", () => {
    renderHook(() => usePageviews('/title/movie/603', true))
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', { $pathname: '/title/:type/:id', ...SETUP })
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
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', { $pathname: '/', ...SETUP })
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

  it("says this browser's setup as it is at each view: the language shown, the theme chosen, the installed app", async () => {
    await act(() => setLanguagePreference('ru'))
    act(() => setThemePreference('light'))
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' }))
    renderHook(() => usePageviews('/settings', true))
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', { $pathname: '/settings', language: 'ru', theme: 'light', display: 'app', layout: 'phone' })
  })

  it('says the app installed on an iPhone, which reads it from navigator.standalone', () => {
    vi.stubGlobal('navigator', { ...navigator, standalone: true })
    renderHook(() => usePageviews('/', true))
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', expect.objectContaining({ display: 'app' }))
  })

  it("says the desktop's layout in a window as wide as its breakpoint", () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === DESKTOP_QUERY }))
    renderHook(() => usePageviews('/', true))
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', expect.objectContaining({ layout: 'desktop' }))
  })

  it('says the layout the screen opened in, and counts no new view when the window crosses the breakpoint', () => {
    let desktop = false
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === DESKTOP_QUERY && desktop }))
    const { rerender } = renderHook(({ path }) => usePageviews(path, true), { initialProps: { path: '/' } })
    desktop = true
    rerender({ path: '/' })
    rerender({ path: '/settings' })
    expect(vi.mocked(captureUsage).mock.calls.map(([, properties]) => (properties as { layout?: string }).layout)).toEqual(['phone', 'desktop'])
  })
})
