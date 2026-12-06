import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { captureUsage } from './usage'
import { useTitleOpens } from './useTitleOpens'

vi.mock('./usage', () => ({ captureUsage: vi.fn() }))

interface Props {
  path: string
  search?: string
  page?: string
  showing?: boolean
  back?: boolean
}

function render(initialProps: Props) {
  return renderHook(({ path, search = '', page, showing = true, back = false }: Props) => useTitleOpens(path, search, page, showing, back), { initialProps })
}

describe('useTitleOpens', () => {
  beforeEach(() => {
    vi.mocked(captureUsage).mockClear()
  })

  it("captures a title opened from Search's results, never the query or the title", () => {
    const { rerender } = render({ path: '/search' })
    rerender({ path: '/search', search: '?q=matrix' })
    rerender({ path: '/title/movie/603' })
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('title_opened', { type: 'movie', from: 'search' })
  })

  it("says Search's suggestions when the query was cleared before the title was opened", () => {
    const { rerender } = render({ path: '/search', search: '?q=matrix' })
    rerender({ path: '/search', search: '?q=%20' })
    rerender({ path: '/title/movie/603' })
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('title_opened', { type: 'movie', from: 'browse' })
  })

  it('captures a title the app opens at, as opened directly, a reload or a link included', () => {
    render({ path: '/title/tv/1399', back: true })
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('title_opened', { type: 'tv', from: 'direct' })
  })

  it('captures nothing again when the screens show again on the same title', () => {
    const { rerender } = render({ path: '/title/movie/603' })
    rerender({ path: '/title/movie/603', showing: false })
    rerender({ path: '/title/movie/603' })
    expect(captureUsage).toHaveBeenCalledTimes(1)
  })

  it("captures nothing while the app's screens aren't showing, and counts from the screen they show first", () => {
    const { rerender } = render({ path: '/', showing: false })
    rerender({ path: '/title/movie/603', showing: false })
    expect(captureUsage).not.toHaveBeenCalled()
    rerender({ path: '/title/movie/603' })
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('title_opened', { type: 'movie', from: 'direct' })
  })

  it('follows the title under a torrent opened over it, and counts a title opened from the torrent as from Downloads (round 1)', () => {
    // A torrent's drawer restored over a title: the title is the one showing.
    const { rerender } = render({ path: '/torrent/abc', page: '/title/movie/603' })
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('title_opened', { type: 'movie', from: 'direct' })
    // The drawer closed, and opened again: the same title still shows.
    rerender({ path: '/title/movie/603' })
    rerender({ path: '/torrent/abc', page: '/title/movie/603' })
    expect(captureUsage).toHaveBeenCalledTimes(1)
    rerender({ path: '/title/movie/604' })
    expect(captureUsage).toHaveBeenLastCalledWith('title_opened', { type: 'movie', from: 'downloads' })
  })

  it('captures nothing on Back or Forward to a title, and counts the next title opened from it', () => {
    const { rerender } = render({ path: '/title/movie/603' })
    rerender({ path: '/torrent/abc' })
    rerender({ path: '/title/movie/603', back: true })
    expect(captureUsage).toHaveBeenCalledTimes(1)
    rerender({ path: '/title/movie/604' })
    expect(captureUsage).toHaveBeenLastCalledWith('title_opened', { type: 'movie', from: 'related' })
  })
})
