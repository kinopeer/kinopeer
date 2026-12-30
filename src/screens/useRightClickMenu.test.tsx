import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DUNE_TORRENT } from '../test/fixtures'
import { useRightClickMenu } from './useRightClickMenu'

function Row({ onMore, selecting }: { onMore: Parameters<typeof useRightClickMenu>[1]; selecting?: boolean }) {
  const { more, onContextMenu } = useRightClickMenu(DUNE_TORRENT, onMore)
  return (
    <div data-testid="row" onContextMenu={onContextMenu}>
      {!selecting && (
        <button type="button" ref={more}>
          More
        </button>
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
  // The button each sends: Chromium's measured, Firefox's and Safari's read in their sources (#908).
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

  it('leaves a right click to the browser while selecting, when there’s no More button', () => {
    const { onMore, taken } = contextMenu({ button: 2 }, true)
    expect(onMore).not.toHaveBeenCalled()
    expect(taken).toBe(false)
  })
})
