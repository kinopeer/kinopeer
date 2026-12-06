import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { reportRenderError } from '../telemetry/errorReports'
import { ErrorBoundary } from './ErrorBoundary'

vi.mock('../telemetry/errorReports', () => ({ reportRenderError: vi.fn() }))

function Broken(): never {
  throw new Error('boom')
}

describe('ErrorBoundary', () => {
  it('shows its children', () => {
    render(
      <ErrorBoundary>
        <p>Fine</p>
      </ErrorBoundary>,
    )
    expect(screen.getByText('Fine')).toBeInTheDocument()
  })

  it('shows a crash screen with Reload instead of a blank page', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })

  it('reports the crash', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    )
    expect(reportRenderError).toHaveBeenCalledWith(new Error('boom'))
  })

  it('reports nothing while its children render', () => {
    render(
      <ErrorBoundary>
        <p>Fine</p>
      </ErrorBoundary>,
    )
    expect(reportRenderError).not.toHaveBeenCalled()
  })
})
