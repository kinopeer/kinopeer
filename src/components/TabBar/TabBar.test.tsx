import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderWithRouter } from '../../test/render'
import { TabBar } from './TabBar'

describe('TabBar', () => {
  it('marks the current tab', () => {
    renderWithRouter(
      <TabBar
        label="Main"
        items={[
          { to: '/', icon: 'download', label: 'Downloads' },
          { to: '/search', icon: 'search', label: 'Search' },
        ]}
      />,
      ['/search'],
    )
    expect(screen.getByRole('link', { name: 'Search' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Downloads' })).not.toHaveAttribute('aria-current')
  })

  it('highlights a tab for the screens inside it', () => {
    renderWithRouter(
      <TabBar
        label="Main"
        items={[
          { to: '/', icon: 'download', label: 'Downloads', also: ['/torrent/'] },
          { to: '/search', icon: 'search', label: 'Search' },
        ]}
      />,
      ['/torrent/abc'],
    )
    // Which screens count is isTabOn's (isTabOn.test.ts); the tab shows it with its class.
    expect(screen.getByRole('link', { name: 'Downloads' })).toHaveClass('is-on')
  })

  it('puts a dot on a tab, read out after its label, and none on the others', () => {
    const { container } = renderWithRouter(
      <TabBar
        label="Main"
        items={[
          { to: '/', icon: 'download', label: 'Downloads' },
          { to: '/settings', icon: 'settings', label: 'Settings', dot: 'a new version is available' },
        ]}
      />,
    )
    expect(screen.getByRole('link', { name: 'Settings, a new version is available' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Downloads' })).toBeInTheDocument()
    expect(container.querySelectorAll('.ks-tab-dot')).toHaveLength(1)
    expect(screen.getByRole('link', { name: /^Settings/ }).querySelector('.ks-tab-dot')).toHaveAttribute('aria-hidden', 'true')
  })
})
