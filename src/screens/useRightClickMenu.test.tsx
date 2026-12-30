import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DUNE_TORRENT } from '../test/fixtures'
import { useRightClickMenu } from './useRightClickMenu'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'

function Row({ onMore, selecting, onClick }: { onMore: Parameters<typeof useRightClickMenu>[1]; selecting?: boolean; onClick?: () => void }) {
  const { more, rightClick } = useRightClickMenu(DUNE_TORRENT, onMore)
  return (
    <div data-testid="row" {...rightClick}>
      <a href="#details" onClick={onClick}>
        Details
      </a>
      {!selecting && (
        <>
          <button type="button" onClick={onClick}>
            Pause
          </button>
          <button type="button" ref={more} onClick={onClick}>
            More
          </button>
        </>
      )}
    </div>
  )
}

/** Sends `contextmenu` to the row; whether the page took it, in place of the browser's own menu. */
function contextMenu(init: MouseEventInit, selecting?: boolean) {
  const onMore = vi.fn()
  render(<Row onMore={onMore} selecting={selecting} />)
  const row = screen.getByTestId('row')
  const event = createEvent.contextMenu(row, { clientX: 320, clientY: 240, ...init })
  fireEvent(row, event)
  return { onMore, taken: event.defaultPrevented }
}

describe('useRightClickMenu', () => {
  // The button each sends: Chromium's and Safari's measured, Firefox's read in its source (#908).
  it.each([
    ['a right click', { button: 2 }],
    ['a Mac’s Ctrl+click', { button: 0, ctrlKey: true }],
  ])('opens More’s menu at the pointer on %s, in place of the browser’s', (_what, init) => {
    const { onMore, taken } = contextMenu(init)
    expect(onMore).toHaveBeenCalledExactlyOnceWith(DUNE_TORRENT, screen.getByRole('button', { name: 'More' }), { x: 320, y: 240 })
    expect(taken).toBe(true)
  })

  it.each([
    ['a right click with Shift', { button: 2, shiftKey: true }],
    ['Ctrl+click with Shift', { button: 0, ctrlKey: true, shiftKey: true }],
    ['a long press or the menu key in Chromium', { button: -1 }],
    ['the menu key with Ctrl held', { button: -1, ctrlKey: true }],
    ['a long press in Firefox', { button: 0 }],
  ])('leaves %s to the browser', (_what, init) => {
    const { onMore, taken } = contextMenu(init)
    expect(onMore).not.toHaveBeenCalled()
    expect(taken).toBe(false)
  })

  // Safari sends it, unlike Chromium and Firefox: seen in macOS 27.2's own WebKit (#908).
  describe('a click with Ctrl', () => {
    /** Whether the page's handler ran, and whether the browser still follows the click. */
    const click = (agent: string, name: string, init: MouseEventInit) => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent)
      const onClick = vi.fn()
      render(<Row onMore={vi.fn()} onClick={onClick} />)
      const followed = fireEvent.click(screen.getByText(name), init)
      return { ran: onClick.mock.calls.length > 0, followed }
    }

    it.each(['Details', 'Pause', 'More'])('does nothing on %s on a Mac, where it ends a right click', (name) => {
      expect(click(MAC, name, { ctrlKey: true })).toEqual({ ran: false, followed: false })
    })

    it.each([
      ['on Windows, where it opens a tab', WINDOWS, { ctrlKey: true }],
      ['without Ctrl on a Mac, ⌘ held', MAC, { metaKey: true }],
    ])('still reaches the link %s', (_where, agent, init) => {
      expect(click(agent, 'Details', init)).toEqual({ ran: true, followed: true })
    })
  })

  it('leaves a right click to the browser while selecting, when there’s no More button', () => {
    const { onMore, taken } = contextMenu({ button: 2 }, true)
    expect(onMore).not.toHaveBeenCalled()
    expect(taken).toBe(false)
  })
})
