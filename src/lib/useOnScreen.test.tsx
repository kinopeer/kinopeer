import { render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { stubOnScreen } from './stubOnScreen'
import { useOnScreen } from './useOnScreen'

function Row({ active, onSeen }: { active: boolean; onSeen: () => void }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useOnScreen(ref, active, onSeen)
  return <p ref={ref}>The row</p>
}

describe('useOnScreen', () => {
  it('calls once the whole element is in view, not a part of it', () => {
    const page = stubOnScreen()
    const onSeen = vi.fn()
    render(<Row active onSeen={onSeen} />)
    page.show(screen.getByText('The row'), 0)
    page.show(screen.getByText('The row'), 0.5)
    expect(onSeen).not.toHaveBeenCalled()
    page.show(screen.getByText('The row'), 1)
    expect(onSeen).toHaveBeenCalledOnce()
  })

  it('calls for one that came into view and left before the browser said so', () => {
    const page = stubOnScreen()
    const onSeen = vi.fn()
    render(<Row active onSeen={onSeen} />)
    page.show(screen.getByText('The row'), 1, 0)
    expect(onSeen).toHaveBeenCalledOnce()
  })

  it('watches nothing until it’s active, nor once the element is gone', () => {
    const page = stubOnScreen()
    const { rerender, unmount } = render(<Row active={false} onSeen={vi.fn()} />)
    const row = screen.getByText('The row')
    expect(page.watched(row)).toBe(false)
    const onSeen = vi.fn()
    rerender(<Row active onSeen={onSeen} />)
    expect(page.watched(row)).toBe(true)
    unmount()
    expect(page.watched(row)).toBe(false)
  })
})
