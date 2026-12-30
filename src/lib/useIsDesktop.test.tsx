import { act, render, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { stubDesktop } from './stubDesktop'
import { useIsDesktop } from './useIsDesktop'

describe('useIsDesktop', () => {
  it('is false without matchMedia', () => {
    const { result } = renderHook(() => useIsDesktop())
    expect(result.current).toBe(false)
  })

  it('follows the desktop media query as the window is resized', () => {
    const resize = stubDesktop(false)
    const { result } = renderHook(() => useIsDesktop())
    expect(result.current).toBe(false)

    act(() => resize(true))
    expect(result.current).toBe(true)

    act(() => resize(false))
    expect(result.current).toBe(false)
  })
  // The browser calls the listeners one by one, and React renders between them: a screen that knew of the
  // new layout before the app did would keep its scroll under the other layout's name (#902).
  it('changes in every component in one render', () => {
    const listeners = new Set<() => void>()
    let desktop = false
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return desktop
      },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }))
    const seen: [boolean, boolean][] = []
    let poll!: () => void
    function Screen({ app }: { app: boolean }) {
      const [, setPolls] = useState(0)
      poll = () => setPolls((polls) => polls + 1)
      seen.push([app, useIsDesktop()])
      return null
    }
    function App() {
      return <Screen app={useIsDesktop()} />
    }
    const { unmount } = render(<App />)
    desktop = true
    // The query answers anew before the browser says so, and a screen may render meanwhile.
    act(() => poll())
    for (const listener of [...listeners]) act(listener)
    expect(seen).toEqual([[false, false], [false, false], [true, true]])
    unmount()
    expect(listeners.size).toBe(0)
  })
  it('goes on for the rest when one component leaves', () => {
    const resize = stubDesktop(false)
    const { unmount } = renderHook(() => useIsDesktop())
    const { result } = renderHook(() => useIsDesktop())
    unmount()
    act(() => resize(true))
    expect(result.current).toBe(true)
  })
})
