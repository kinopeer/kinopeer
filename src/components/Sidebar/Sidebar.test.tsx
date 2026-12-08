import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { forgetTabPlaces, saveTabPlace } from '../../lib/tabPlaces'
import { unreachable } from '../../api/qbittorrent'
import { namesTheFailedLink } from '../../test/failedLinks'
import { renderWithRouter } from '../../test/render'
import type { TabBarItem } from '../TabBar'
import { Sidebar } from './Sidebar'
import { SidebarStatus } from './SidebarStatus'

const items: TabBarItem[] = [
  { to: '/', icon: 'download', label: 'Downloads', also: ['/torrent/'] },
  { to: '/search', icon: 'search', label: 'Search' },
  { to: '/settings', icon: 'settings', label: 'Settings' },
]

function renderSidebar(path: string, pathname?: string) {
  renderWithRouter(<Sidebar label="Main" items={items} pathname={pathname} />, [path])
  return screen.getByRole('navigation', { name: 'Main' })
}

describe('Sidebar', () => {
  it('links to every destination with its label and marks the current one', () => {
    const nav = renderSidebar('/search')
    expect(within(nav).getAllByRole('link')).toHaveLength(3)
    expect(within(nav).getByRole('link', { name: 'Search' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: 'Search' })).toHaveClass('is-on')
    expect(within(nav).getByRole('link', { name: 'Downloads' })).not.toHaveAttribute('aria-current')
    expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings')
  })

  it('takes its items back to where their tabs were left, and its current one to the top', async () => {
    forgetTabPlaces()
    saveTabPlace('/search', { search: '?q=dune', y: 640 })
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    onTestFinished(() => scrollTo.mockRestore())
    const nav = renderSidebar('/')
    // The tab's link, with what it does, is TabLink's (TabLink.test.tsx); the sidebar's items are such links.
    expect(within(nav).getByRole('link', { name: 'Search' })).toHaveAttribute('href', '/search?q=dune')
    await userEvent.click(within(nav).getByRole('link', { name: 'Downloads' }))
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }))
  })

  it("shows the app's wordmark", () => {
    renderSidebar('/')
    // Its two halves in order; how the second is set apart is the desktop screenshots'.
    expect(screen.getByText('kino')).toHaveTextContent(/^kinopeer$/)
  })

  it('highlights an item for the screens inside it', () => {
    const nav = renderSidebar('/torrent/abc')
    // Which screens count is isTabOn's (isTabOn.test.ts); the item shows it with its class.
    expect(within(nav).getByRole('link', { name: 'Downloads' })).toHaveClass('is-on')
  })

  it('marks the item of the page a drawer is open over, rather than the URL’s', () => {
    let nav = renderSidebar('/torrent/abc', '/title/movie/1')
    expect(within(nav).getByRole('link', { name: 'Downloads' })).not.toHaveClass('is-on')
    expect(within(nav).getByRole('link', { name: 'Search' })).not.toHaveClass('is-on')
    cleanup()

    nav = renderSidebar('/torrent/abc', '/search')
    expect(within(nav).getByRole('link', { name: 'Search' })).toHaveClass('is-on')
    expect(within(nav).getByRole('link', { name: 'Downloads' })).not.toHaveClass('is-on')
  })

  it('shows a count after an item, read out with its meaning, and a footer', () => {
    renderWithRouter(
      <Sidebar
        label="Main"
        items={[{ ...items[0], count: { value: 2, label: '2 downloading' } }, ...items.slice(1)]}
        footer={<p>Status</p>}
      />,
    )
    expect(screen.getByRole('link', { name: /^Downloads.*2 downloading$/ })).toBeInTheDocument()
    expect(screen.getByText('Status')).toBeInTheDocument()
  })

  it('puts a dot on an item’s icon, read out after its label', () => {
    const { container } = renderWithRouter(
      <Sidebar label="Main" items={[...items.slice(0, -1), { ...items[items.length - 1], dot: 'a new version is available' }]} />,
    )
    const last = items[items.length - 1].label
    expect(screen.getByRole('link', { name: `${last}, a new version is available` })).toBeInTheDocument()
    expect(container.querySelectorAll('.ks-nav-dot')).toHaveLength(1)
  })
})

describe('SidebarStatus', () => {
  it('shows qBittorrent’s version, total speeds and free space', () => {
    render(<SidebarStatus version="5.0.1" offline={false} downloadSpeed={4_300_000} uploadSpeed={120_000} freeSpace={1_210_000_000_000} onToggleAltSpeed={() => {}} />)
    const card = screen.getByRole('region', { name: 'qBittorrent' })
    expect(within(card).getAllByText('qBittorrent 5.0.1')).toHaveLength(2)
    expect(card).toHaveTextContent('↓Download speed 4.3 MB/s')
    expect(card).toHaveTextContent('↑Upload speed 120 KB/s')
    expect(within(card).getByText('1.21 TB free')).toBeInTheDocument()
  })

  it('stacks each number over its unit for the rail', () => {
    render(<SidebarStatus version="5.0.1" offline={false} downloadSpeed={4_300_000} uploadSpeed={120_000} freeSpace={1_210_000_000_000} onToggleAltSpeed={() => {}} />)
    const download = screen.getByText('MB/s').closest('p')
    expect(download).toHaveTextContent(/^↓Download speed 4\.3MB\/s$/)
    expect(screen.getByText('KB/s').closest('p')).toHaveTextContent(/^↑Upload speed 120KB\/s$/)
    expect(screen.getByText('TB').closest('p')).toHaveTextContent(/^Free space 1\.21TB$/)
  })

  it('says when qBittorrent doesn’t answer', () => {
    render(<SidebarStatus version="5.0.1" offline downloadSpeed={4_300_000} onToggleAltSpeed={() => {}} />)
    // In the card and in the rail's column.
    expect(screen.getAllByText('qBittorrent isn’t answering')).toHaveLength(2)
    expect(screen.getByRole('region', { name: 'qBittorrent' })).toHaveTextContent('↓Download speed —')
    expect(screen.queryByText('TB')).not.toBeInTheDocument()
    // Before its first answer, the card keeps its room as while loading.
    expect(screen.getByText('— free')).toBeInTheDocument()
    for (const button of screen.getAllByRole('button', { name: /^Alt(ernative|\.) speed limits$/ })) {
      expect(button).toBeDisabled()
    }
  })

  it('shows the indicator in the card and in the rail, the rail’s with the connection for its tooltip', () => {
    render(
      <SidebarStatus
        version="5.0.1"
        offline={false}
        onToggleAltSpeed={() => {}}
        indicator={(status) => <span role="img" aria-label="Poll" title={status ?? 'none'} />}
      />,
    )
    expect(screen.getAllByRole('img', { name: 'Poll' })).toHaveLength(2)
    // The card writes the connection beside it; nothing in the rail does.
    expect(screen.getByTitle('none')).toBeInTheDocument()
    expect(screen.getByTitle('qBittorrent 5.0.1')).toBeInTheDocument()
  })

  it('switches the alternative speed limits from the card and from the rail', async () => {
    const onToggle = vi.fn()
    const { rerender } = render(
      <SidebarStatus version="5.0.1" offline={false} altSpeedLimits={false} onToggleAltSpeed={onToggle} />,
    )
    // The card's labelled button (a short label) and the rail's icon button.
    const buttons = screen.getAllByRole('button', { name: /^Alt(ernative|\.) speed limits$/ })
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button).toHaveAttribute('aria-pressed', 'false')
      await userEvent.click(button)
    }
    expect(onToggle).toHaveBeenCalledTimes(buttons.length)

    rerender(<SidebarStatus version="5.0.1" offline={false} altSpeedLimits altSpeedDisabled onToggleAltSpeed={onToggle} />)
    for (const button of screen.getAllByRole('button', { name: /^Alt(ernative|\.) speed limits$/ })) {
      expect(button).toHaveAttribute('aria-pressed', 'true')
      expect(button).toBeDisabled()
    }
  })

  // The card keeps the room it has loaded from the first paint, rather than growing up from the sidebar's
  // foot as the first poll lands (#404).
  it('holds the free space and a disabled switch until qBittorrent says them', () => {
    render(<SidebarStatus version="5.0.1" offline={false} onToggleAltSpeed={() => {}} />)
    expect(screen.getByText('— free')).toBeInTheDocument()
    expect(screen.getByText('Free space').closest('p')).toHaveTextContent(/^Free space —$/)
    const buttons = screen.getAllByRole('button', { name: /^Alt(ernative|\.) speed limits$/ })
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('aria-pressed', 'false')
    }
  })
})

namesTheFailedLink('The sidebar’s qBittorrent card, when the poll fails', {
  service: 'qbittorrent',
  show: async (error) => {
    render(<SidebarStatus version="5.0.1" offline unreachable={unreachable(error)} onToggleAltSpeed={() => {}} />)
    return screen.getByRole('region', { name: 'qBittorrent' })
  },
  says: { kinopeer: 'Kinopeer isn’t answering', service: 'qBittorrent isn’t answering' },
})
