import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Badge } from './Badge'

describe('Badge', () => {
  it('lies on the surface’s color only where it is on a picture', () => {
    const { rerender } = render(<Badge kind="coverage" opaque>62%</Badge>)
    // The class is what fills it (tokens.css); the look itself is the screenshots'.
    expect(screen.getByText('62%')).toHaveClass('ks-badge-cov', 'is-opaque')
    rerender(<Badge kind="coverage">62%</Badge>)
    expect(screen.getByText('62%')).not.toHaveClass('is-opaque')
  })
})
