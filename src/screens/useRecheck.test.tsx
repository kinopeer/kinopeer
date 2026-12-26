import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { Torrent, TorrentFile } from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import { torrent } from '../test/fixtures'
import { namesTheFailedLink } from '../test/failedLinks'
import { findToastOnPage, qbittorrentDown, saying } from '../test/render'
import { resetStateLag } from '../torrents/stateLag'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { useTorrentRequests } from '../torrents/useTorrentRequests'
import { useRecheck } from './useRecheck'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  getRefreshInterval: vi.fn(),
  getTorrentFiles: vi.fn(),
  getTorrents: vi.fn(),
  recheckTorrents: vi.fn(),
  removeTags: vi.fn(),
  toggleFirstLastPiecePrio: vi.fn(),
}))
const { getRefreshInterval, getTorrentFiles, getTorrents, recheckTorrents, removeTags, toggleFirstLastPiecePrio } = vi.mocked(api)

const DUNE = torrent('dune', { name: 'Dune.Part.Two.2024.2160p', state: 'stoppedDL', progress: 0.4, added_on: 1 })
const FILES: TorrentFile[] = [
  { index: 0, name: 'Dune/Dune.mkv', size: 1e9, progress: 0.4, priority: 1, piece_range: [0, 9] },
  { index: 1, name: 'Dune/Extras.mkv', size: 1e9, progress: 0.4, priority: 0, piece_range: [10, 19] },
]
const FAILED = 'Couldn’t reach qBittorrent. Try again.'
const CHECKING = 'Checking the files'

/** A screen with its own recheck confirmation, as Downloads and the torrent's details have. */
function Screen({ name, torrents }: { name: string; torrents: Record<string, Torrent> }) {
  const recheck = useRecheck({ torrents, titleOf: (item) => item.name })
  return (
    <section aria-label={name}>
      <button type="button" onClick={() => recheck.open('dune')}>
        Recheck in {name}
      </button>
      {recheck.element}
    </section>
  )
}

/** The state the requests keep for Dune once qBittorrent took one. */
function Expected() {
  const requests = useTorrentRequests()
  const expected = useSyncExternalStore(requests.subscribe, requests.getExpected)
  const items = [...expected.values()]
  return (
    <>
      <output aria-label="Expected">{items.map((item) => item.expect(DUNE)?.state).join()}</output>
      <output aria-label="Held until">{items.map((item) => item.until).join()}</output>
    </>
  )
}

function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <TorrentRequestsProvider>{children}</TorrentRequestsProvider>
    </ToastProvider>
  )
}

function renderScreens(torrents: Record<string, Torrent> = { dune: DUNE }) {
  const view = render(
    <>
      <Screen name="Downloads" torrents={torrents} />
      <Screen name="Drawer" torrents={torrents} />
      <Expected />
    </>,
    { wrapper: Providers },
  )
  const open = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name: `Recheck in ${name}` }))
    return within(screen.getByRole('region', { name })).getByRole('alertdialog', { name: 'Recheck the files?' })
  }
  return { ...view, open }
}

const confirmIn = (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole('button', { name: 'Force recheck' }))

beforeEach(() => {
  vi.resetAllMocks()
  resetStateLag()
  getRefreshInterval.mockResolvedValue(undefined)
  getTorrentFiles.mockResolvedValue(FILES)
  getTorrents.mockResolvedValue([DUNE])
})

describe('useRecheck', () => {
  it('asks first, then rechecks, closes, says so and shows the torrent checking once qBittorrent took it', async () => {
    recheckTorrents.mockResolvedValue()
    const { open } = renderScreens()
    const dialog = await open('Downloads')
    expect(dialog).toHaveTextContent('Dune.Part.Two.2024.2160p')
    expect(screen.getByRole('status', { name: 'Expected' })).toHaveTextContent(/^$/)

    await confirmIn(dialog)
    expect(recheckTorrents).toHaveBeenCalledWith(['dune'])
    expect(await findToastOnPage(CHECKING)).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Expected' })).toHaveTextContent('checkingDL')
  })

  it('shows a recheck sent from one screen busy in another’s confirmation, and doesn’t send it again', async () => {
    let answer = () => {}
    recheckTorrents.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { open } = renderScreens()
    const first = await open('Downloads')
    await confirmIn(first)
    await userEvent.click(within(first).getByRole('button', { name: 'Cancel' }))

    const drawer = await open('Drawer')
    const button = within(drawer).getByRole('button', { name: 'Force recheck' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(recheckTorrents).toHaveBeenCalledOnce()

    // The confirmation that shows the torrent then closes, wherever the recheck was sent from.
    answer()
    expect(await findToastOnPage(CHECKING)).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  // The three of #889, which only real qBittorrents with a peer showed.
  it('has qBittorrent go by the files ticked after it, so those deleted from the disk aren’t downloaded again', async () => {
    const { open } = renderScreens()
    await confirmIn(await open('Downloads'))
    expect(await findToastOnPage(CHECKING)).toBeInTheDocument()
    expect(toggleFirstLastPiecePrio.mock.calls).toEqual([[['dune']], [['dune']]])
    expect(recheckTorrents.mock.invocationCallOrder[0]).toBeLessThan(toggleFirstLastPiecePrio.mock.invocationCallOrder[0])
    // The mark of a deletion may be another page's, still deleting.
    expect(removeTags).not.toHaveBeenCalled()
  })

  it('says it when that failed, and the next press asks for no second recheck during the first, which could leave the torrent checking', async () => {
    getTorrents.mockResolvedValue([{ ...DUNE, state: 'stoppedUP', progress: 1 }])
    toggleFirstLastPiecePrio.mockRejectedValueOnce(qbittorrentDown())
    const { open } = renderScreens()
    const dialog = await open('Downloads')
    await confirmIn(dialog)
    expect(await within(dialog).findByRole('alert', { name: saying(FAILED) })).toBeInTheDocument()

    // qBittorrent took the recheck: the files read 0 at once, its list only at its next refresh.
    getTorrentFiles.mockResolvedValue(FILES.map((file) => ({ ...file, progress: 0 })))
    await confirmIn(dialog)
    expect(await findToastOnPage(CHECKING)).toBeInTheDocument()
    expect(recheckTorrents).toHaveBeenCalledOnce()
    expect(toggleFirstLastPiecePrio).toHaveBeenCalledTimes(3)
  })

  it('shows the torrent checking for as long as qBittorrent’s own refresh takes, so it isn’t offered again meanwhile', async () => {
    getRefreshInterval.mockResolvedValue(5_000)
    const { open } = renderScreens()
    const from = Date.now()
    await confirmIn(await open('Downloads'))
    expect(await findToastOnPage(CHECKING)).toBeInTheDocument()
    expect(Number(screen.getByRole('status', { name: 'Held until' }).textContent)).toBeGreaterThanOrEqual(from + 5_000)
  })

  it('keeps a failure in the confirmation that shows the torrent, not in a toast as well', async () => {
    recheckTorrents.mockRejectedValue(qbittorrentDown())
    const { open } = renderScreens()
    const dialog = await open('Downloads')
    await confirmIn(dialog)
    expect(await within(dialog).findByRole('alert', { name: saying(FAILED) })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Force recheck' })).toBeEnabled()
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Expected' })).toHaveTextContent(/^$/)
  })

  it('says a failure in a toast once its confirmation closed, which the next try takes back', async () => {
    let fail = (_error: unknown) => {}
    recheckTorrents
      .mockReturnValueOnce(new Promise<void>((_resolve, reject) => (fail = reject)))
      .mockReturnValueOnce(new Promise(() => {}))
    const { open } = renderScreens()
    const dialog = await open('Downloads')
    await confirmIn(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    fail(qbittorrentDown())
    expect(await screen.findByRole('status', { name: saying(FAILED) })).toBeInTheDocument()

    await confirmIn(await open('Drawer'))
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()
  })
})

namesTheFailedLink('Force recheck’s confirmation, when the recheck fails', {
  service: 'qbittorrent',
  show: async (error) => {
    recheckTorrents.mockRejectedValue(error)
    const { open } = renderScreens()
    const dialog = await open('Downloads')
    await confirmIn(dialog)
    return within(dialog).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})

namesTheFailedLink('Force recheck’s toast, when the recheck fails after its confirmation closed', {
  service: 'qbittorrent',
  show: async (error) => {
    let fail = (_error: unknown) => {}
    recheckTorrents.mockReturnValue(new Promise<void>((_resolve, reject) => (fail = reject)))
    const { open } = renderScreens()
    const dialog = await open('Downloads')
    await confirmIn(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    fail(error)
    return screen.findByRole('status', { name: saying(/Couldn’t reach/) })
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})
