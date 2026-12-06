import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { captureUsage } from './usage'
import { useSearchSubmits } from './useSearchSubmits'

vi.mock('./usage', () => ({ captureUsage: vi.fn() }))

interface Props {
  term: string | null
  type?: 'all' | 'movie' | 'tv'
  withYear?: boolean
}

function render(initialProps: Props) {
  return renderHook(({ term, type = 'all', withYear = false }: Props) => useSearchSubmits(term, type, withYear), { initialProps })
}

describe('useSearchSubmits', () => {
  beforeEach(() => {
    vi.mocked(captureUsage).mockClear()
  })

  it('captures each new search with its type and whether a year narrows it, never the query', () => {
    const { rerender } = render({ term: null })
    rerender({ term: 'dune|', type: 'movie' })
    rerender({ term: 'dune|2024', type: 'movie', withYear: true })
    expect(vi.mocked(captureUsage).mock.calls).toEqual([
      ['search_submitted', { type: 'movie', with_year: false }],
      ['search_submitted', { type: 'movie', with_year: true }],
    ])
  })

  it('captures nothing for the search the screen opens with, nor while the search stays', () => {
    const { rerender } = render({ term: 'dune|' })
    rerender({ term: 'dune|' })
    expect(captureUsage).not.toHaveBeenCalled()
  })

  it('captures nothing as the query is cleared, and the same query typed again after', () => {
    const { rerender } = render({ term: 'dune|' })
    rerender({ term: null })
    expect(captureUsage).not.toHaveBeenCalled()
    rerender({ term: 'dune|' })
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('search_submitted', { type: 'all', with_year: false })
  })
})
