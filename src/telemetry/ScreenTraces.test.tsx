import { render } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router'
import { act, useEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ScreenTraces } from './ScreenTraces'

const order: string[] = []
vi.mock('./tracing', () => ({ traceScreen: (pathname: string) => void order.push(`screen ${pathname}`) }))

let go: (path: string) => void = () => {}

/** A screen that calls its service in an effect, as the app's screens do. */
function Screen() {
  const navigate = useNavigate()
  useEffect(() => {
    go = navigate
    order.push('call')
  })
  return null
}

describe('ScreenTraces', () => {
  it('tells tracing of each screen before the screen’s own effects call anything, on the first render and after a move', () => {
    render(
      <MemoryRouter initialEntries={['/title/movie/603']}>
        <ScreenTraces />
        <div>
          <Screen />
        </div>
      </MemoryRouter>,
    )
    act(() => go('/settings'))
    expect(order).toEqual(['screen /title/movie/603', 'call', 'screen /settings', 'call'])
  })
})
