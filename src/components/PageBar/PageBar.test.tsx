import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { PageBar } from './PageBar'

// What it shows as the page scrolls is the stylesheet's: e2e/headers.spec.ts.
describe('PageBar', () => {
  it('goes back, with the page’s own button beside it', async () => {
    const onBack = vi.fn()
    render(
      <PageBar name="Dune" onBack={onBack}>
        <button type="button">More</button>
      </PageBar>,
    )
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['Back', 'More'])
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('leaves the name to the page’s heading for a screen reader, and has none until the page has', () => {
    const { rerender } = render(<PageBar name="Dune" onBack={() => {}} />)
    expect(screen.getByText('Dune')).toHaveAttribute('aria-hidden', 'true')
    rerender(<PageBar onBack={() => {}} />)
    expect(screen.queryByText('Dune')).not.toBeInTheDocument()
  })
})
