import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StatusChip } from './StatusChip'

describe('StatusChip', () => {
  it('renders the label with the status style', () => {
    render(<StatusChip status="seeding">Seeding</StatusChip>)
    expect(screen.getByText('Seeding')).toHaveClass('ks-status', 'st-seeding')
  })

  it('lies on the surface’s color only where it is on a picture', () => {
    const { rerender } = render(<StatusChip status="paused" opaque>Paused</StatusChip>)
    // The class is what fills it (tokens.css); the look itself is the screenshots'.
    expect(screen.getByText('Paused')).toHaveClass('st-paused', 'is-opaque')
    rerender(<StatusChip status="paused">Paused</StatusChip>)
    expect(screen.getByText('Paused')).not.toHaveClass('is-opaque')
  })

  it('marks a torrent started past the queue after its label, named for screen readers', () => {
    const { rerender } = render(<StatusChip status="downloading" pastQueue="Past the queue">Downloading</StatusChip>)
    expect(screen.getByText('Downloading')).toContainElement(screen.getByRole('img', { name: 'Past the queue' }))
    rerender(<StatusChip status="downloading">Downloading</StatusChip>)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('only draws the mark where the label says it in words', () => {
    const { container } = render(
      <StatusChip status="downloading" pastQueue="Past the queue" pastQueueSaid>
        Downloading · past the queue
      </StatusChip>,
    )
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(container.querySelector('svg')).toBeInTheDocument()
  })
})
