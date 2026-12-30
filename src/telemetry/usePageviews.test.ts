import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguagePreference } from '../i18n/language'
import { DESKTOP_QUERY } from '../lib/breakpoints'
import { setThemePreference } from '../theme/theme'
import { captureUsage, followUsageAllowed } from './usage'
import { usePageviews } from './usePageviews'

vi.mock('./usage', () => ({ captureUsage: vi.fn(), followUsageAllowed: vi.fn() }))

/** Whether usage statistics may be sent, as every test starts; `allow` changes it and tells who follows it. */
let allowed = true
const followers = new Set<() => void>()
function allow(next: boolean) {
  allowed = next
  for (const follower of [...followers]) follower()
}
/** The screens the statistics took, not those captured while they may not be sent. */
const taken: (string | undefined)[] = []

/**
 * A browser tab in English with the theme following the system, as every test starts, in the phone's
 * layout, as the tests that ask nothing of it give it.
 */
const SETUP = { language: 'en', theme: 'system', display: 'browser', layout: 'phone' }

describe('usePageviews', () => {
  beforeEach(() => {
    allowed = true
    followers.clear()
    taken.length = 0
    vi.mocked(captureUsage).mockReset().mockImplementation((_, properties) => {
      if (allowed) taken.push((properties as { $pathname?: string }).$pathname)
      return allowed
    })
    vi.mocked(followUsageAllowed).mockReset().mockImplementation((listener) => {
      followers.add(listener)
      return () => followers.delete(listener)
    })
  })

  it("captures the route's template, never the path", () => {
    renderHook(() => usePageviews('/title/movie/603', true, false))
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', { $pathname: '/title/:type/:id', ...SETUP })
  })

  it('captures again on each new path, the same template included', () => {
    const { rerender } = renderHook(({ path }) => usePageviews(path, true, false), { initialProps: { path: '/title/movie/603' } })
    rerender({ path: '/title/movie/604' })
    rerender({ path: '/settings' })
    expect(vi.mocked(captureUsage).mock.calls.map(([, properties]) => (properties as { $pathname?: string }).$pathname)).toEqual(['/title/:type/:id', '/title/:type/:id', '/settings'])
  })

  it('captures nothing again while the path stays', () => {
    const { rerender } = renderHook(() => usePageviews('/search', true, false))
    rerender()
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it("captures nothing while the app's screens aren't showing, and the screen once they are", () => {
    const { rerender } = renderHook(({ showing }) => usePageviews('/', showing, false), { initialProps: { showing: false } })
    expect(captureUsage).not.toHaveBeenCalled()
    rerender({ showing: true })
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', { $pathname: '/', ...SETUP })
  })

  it('captures nothing again when the screens show again on the same path, as after a lost connection', () => {
    const { rerender } = renderHook(({ showing }) => usePageviews('/settings', showing, false), { initialProps: { showing: true } })
    rerender({ showing: false })
    rerender({ showing: true })
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it('counts the screen still open once usage statistics may be sent, and only once', () => {
    allowed = false
    renderHook(() => usePageviews('/', true, false))
    expect(taken).toEqual([])
    act(() => allow(true))
    expect(taken).toEqual(['/'])
    act(() => allow(false))
    act(() => allow(true))
    expect(taken).toEqual(['/'])
  })

  it('counts no screen left before usage statistics may be sent', () => {
    allowed = false
    const { rerender } = renderHook(({ path }) => usePageviews(path, true, false), { initialProps: { path: '/' } })
    rerender({ path: '/search' })
    act(() => allow(true))
    expect(taken).toEqual(['/search'])
  })

  it("counts nothing once usage statistics may be sent while the app's screens aren't showing, and the screen once they show again", () => {
    allowed = false
    const { rerender } = renderHook(({ showing }) => usePageviews('/', showing, false), { initialProps: { showing: true } })
    rerender({ showing: false })
    act(() => allow(true))
    expect(taken).toEqual([])
    rerender({ showing: true })
    expect(taken).toEqual(['/'])
  })

  it('counts a screen come back to from one that was not counted', () => {
    const { rerender } = renderHook(({ path }) => usePageviews(path, true, false), { initialProps: { path: '/' } })
    act(() => allow(false))
    rerender({ path: '/settings' })
    rerender({ path: '/' })
    act(() => allow(true))
    expect(taken).toEqual(['/', '/'])
  })

  it('counts nothing once the page is gone', () => {
    allowed = false
    const { unmount } = renderHook(() => usePageviews('/', true, false))
    unmount()
    act(() => allow(true))
    expect(taken).toEqual([])
  })

  it('captures nothing for a path that is none of the routes', () => {
    renderHook(() => usePageviews('/elsewhere', true, false))
    expect(captureUsage).not.toHaveBeenCalled()
  })

  it("says this browser's setup as it is at each view: the language shown, the theme chosen, the installed app", async () => {
    await act(() => setLanguagePreference('ru'))
    act(() => setThemePreference('light'))
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' }))
    renderHook(() => usePageviews('/settings', true, false))
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', { $pathname: '/settings', language: 'ru', theme: 'light', display: 'app', layout: 'phone' })
  })

  it('says the app installed on an iPhone, which reads it from navigator.standalone', () => {
    vi.stubGlobal('navigator', { ...navigator, standalone: true })
    renderHook(() => usePageviews('/', true, false))
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', expect.objectContaining({ display: 'app' }))
  })

  // As App has it: the browser answers for a new width a moment before it tells the app (useMediaQuery).
  it('says the layout the screen opened in, whatever the browser says by then, and counts no new view when the window crosses the breakpoint', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === DESKTOP_QUERY }))
    const { rerender } = renderHook(({ path, desktop }) => usePageviews(path, true, desktop), { initialProps: { path: '/', desktop: false } })
    rerender({ path: '/', desktop: true })
    rerender({ path: '/settings', desktop: true })
    expect(vi.mocked(captureUsage).mock.calls.map(([, properties]) => (properties as { layout?: string }).layout)).toEqual(['phone', 'desktop'])
  })

  it('says the layout a screen is in once usage statistics may be sent', () => {
    allowed = false
    const { rerender } = renderHook(({ desktop }) => usePageviews('/', true, desktop), { initialProps: { desktop: false } })
    rerender({ desktop: true })
    act(() => allow(true))
    expect(captureUsage).toHaveBeenLastCalledWith('$pageview', expect.objectContaining({ layout: 'desktop' }))
  })
})
