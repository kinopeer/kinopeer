import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { SaveLocations, Torrent } from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import { namesTheFailedLink } from '../test/failedLinks'
import { findToastOnPage, qbittorrentDown, saying } from '../test/render'
import { torrent } from '../test/fixtures'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { requestKey, type TorrentRequests } from '../torrents/torrentRequests'
import { useTorrentRequests } from '../torrents/useTorrentRequests'
import { useAutoManagement } from './useAutoManagement'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  getSaveLocations: vi.fn(),
  setAutoManagement: vi.fn(),
}))

const getSaveLocations = vi.mocked(api.getSaveLocations)
const setAutoManagement = vi.mocked(api.setAutoManagement)

const LOCATIONS: SaveLocations = {
  defaultPath: '/downloads',
  categories: [{ name: 'Movies', savePath: '/downloads/movies' }],
  categoryPaths: true,
  subcategories: false,
  relocateOnCategoryChange: true,
  downloadPath: false,
}
const DUNE = torrent('dune', { name: 'Dune.Part.Two', category: 'Movies', save_path: '/media', content_path: '/media/Dune', auto_tmm: false, added_on: 1 })
const FAILED = 'Couldn’t reach qBittorrent. Try again.'
const TITLE = 'Move to the category’s folder?'

let requests: TorrentRequests | undefined

function Harness({ torrents = { dune: DUNE }, offline = false }: { torrents?: Record<string, Torrent>; offline?: boolean }) {
  const auto = useAutoManagement({ torrents, offline })
  const store = useTorrentRequests()
  useEffect(() => {
    requests = store
  })
  return (
    <section aria-label="Screen">
      {Object.values(torrents).map((item) => (
        // The page's switch: what it shows, off while busy.
        <button
          key={item.hash}
          type="button"
          role="switch"
          aria-checked={auto.value(item)}
          disabled={auto.busy(item.hash)}
          onClick={() => auto.set(item, !auto.value(item))}
        >
          Auto {item.hash}
        </button>
      ))}
      {auto.element}
    </section>
  )
}

function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <TorrentRequestsProvider>{children}</TorrentRequestsProvider>
    </ToastProvider>
  )
}

function renderAuto(props: { torrents?: Record<string, Torrent>; offline?: boolean } = {}) {
  const view = render(<Harness {...props} />, { wrapper: Providers })
  const tap = (hash = 'dune') => userEvent.click(screen.getByRole('switch', { name: `Auto ${hash}` }))
  const confirm = async () => {
    await tap()
    // Its title says what happens, which it knows once qBittorrent's folders have loaded.
    return screen.getByRole('alertdialog')
  }
  const rerender = (next: { torrents?: Record<string, Torrent>; offline?: boolean }) => view.rerender(<Harness {...props} {...next} />)
  return { tap, confirm, rerender }
}

/** A setAutoManagement that answers when told. */
function held() {
  const answers: { resolve: () => void; reject: (error: unknown) => void }[] = []
  setAutoManagement.mockImplementation(() => new Promise<void>((resolve, reject) => void answers.push({ resolve, reject })))
  return answers
}

const turnOn = (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole('button', { name: 'Move' }))

beforeEach(() => {
  vi.resetAllMocks()
  getSaveLocations.mockResolvedValue(LOCATIONS)
  setAutoManagement.mockResolvedValue()
})

describe('useAutoManagement', () => {
  it('asks before turning it on, naming the folder the files move to, and sends nothing until then', async () => {
    const { confirm } = renderAuto()
    const dialog = await confirm()
    expect(await within(dialog).findByText('qBittorrent will move the files to /downloads/movies and from then on keep them in the category’s folder.')).toBeInTheDocument()
    expect(setAutoManagement).not.toHaveBeenCalled()

    await turnOn(dialog)
    expect(setAutoManagement).toHaveBeenCalledWith(['dune'], true)
    expect(await findToastOnPage('Moving files to /downloads/movies')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog', { name: TITLE })).not.toBeInTheDocument()
  })

  it('says an incomplete torrent’s files move once the download is complete', async () => {
    getSaveLocations.mockResolvedValue({ ...LOCATIONS, downloadPath: true })
    const { confirm } = renderAuto({ torrents: { dune: { ...DUNE, progress: 0.3 } } })
    const dialog = await confirm()
    expect(
      await within(dialog).findByText('qBittorrent will move the files to /downloads/movies once the download is complete, and from then on keep them in the category’s folder.'),
    ).toBeInTheDocument()
  })

  it('says the files are there already, asks to keep them there, and moves nothing in its toast', async () => {
    const { confirm } = renderAuto({ torrents: { dune: { ...DUNE, save_path: '/downloads/movies', content_path: '/downloads/movies/Dune' } } })
    const dialog = await confirm()
    expect(await within(dialog).findByText('The files are in the category’s folder already, /downloads/movies. From then on qBittorrent will keep them there.')).toBeInTheDocument()
    // Nothing moves, so neither the title nor the button says it does.
    expect(dialog).toHaveAccessibleName('Keep in the category’s folder?')
    expect(within(dialog).queryByRole('button', { name: 'Move' })).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn on' }))
    expect(setAutoManagement).toHaveBeenCalledWith(['dune'], true)
    expect(screen.queryByRole('status', { name: saying(/Moving files/) })).not.toBeInTheDocument()
  })

  it('names the default folder for a torrent without a category', async () => {
    const { confirm } = renderAuto({ torrents: { dune: { ...DUNE, category: '' } } })
    const dialog = await confirm()
    expect(await within(dialog).findByText('qBittorrent will move the files to /downloads, the default folder, and from then on keep them there.')).toBeInTheDocument()
    expect(dialog).toHaveAccessibleName('Move to the default folder?')
    await turnOn(dialog)
    expect(setAutoManagement).toHaveBeenCalledWith(['dune'], true)
  })

  it('says the files are in the default folder already, for a torrent without a category there', async () => {
    const { confirm } = renderAuto({ torrents: { dune: { ...DUNE, category: '', save_path: '/downloads', content_path: '/downloads/Dune' } } })
    const dialog = await confirm()
    expect(await within(dialog).findByText('The files are in the default folder already, /downloads. From then on qBittorrent will keep them there.')).toBeInTheDocument()
    expect(dialog).toHaveAccessibleName('Keep in the default folder?')
    expect(within(dialog).getByRole('button', { name: 'Turn on' })).toBeEnabled()
  })

  it('holds Move while the folders load, and says the move without a folder when they don’t', async () => {
    let fail: (error: unknown) => void = () => {}
    getSaveLocations.mockImplementation(() => new Promise((_resolve, reject) => (fail = reject)))
    const { confirm } = renderAuto()
    const dialog = await confirm()
    expect(within(dialog).getByText('Loading folders')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Move' })).toBeDisabled()

    fail(qbittorrentDown())
    expect(await within(dialog).findByText('qBittorrent will move the files to the category’s folder and from then on keep them there.')).toBeInTheDocument()
    await turnOn(dialog)
    expect(setAutoManagement).toHaveBeenCalledWith(['dune'], true)
  })

  it('keeps Move off while qBittorrent is unreachable', async () => {
    const { confirm } = renderAuto({ offline: true })
    const dialog = await confirm()
    await within(dialog).findByText(/\/downloads\/movies/)
    expect(within(dialog).getByRole('button', { name: 'Move' })).toBeDisabled()
  })

  it('turns it off at once, without asking', async () => {
    const { tap } = renderAuto({ torrents: { dune: { ...DUNE, auto_tmm: true } } })
    await tap()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(setAutoManagement).toHaveBeenCalledWith(['dune'], false)
  })

  it('shows the value being sent, busy, until it settles, then keeps it until a poll has it', async () => {
    const answers = held()
    const { tap } = renderAuto({ torrents: { dune: { ...DUNE, auto_tmm: true, save_path: '/downloads/movies' } } })
    await tap()
    const toggle = screen.getByRole('switch', { name: 'Auto dune' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(toggle).toBeDisabled()

    answers[0].resolve()
    await vi.waitFor(() => expect(toggle).toBeEnabled())
    const expected = requests?.getExpected().get(requestKey(REQUEST_KINDS.autoManagement, 'dune'))
    // Off, the files stay where they are.
    expect(expected?.expect(DUNE)).toEqual({ ...DUNE, auto_tmm: false })
  })

  it('expects the torrent on, in the folder its files move to', async () => {
    const { confirm } = renderAuto()
    const dialog = await confirm()
    await within(dialog).findByText(/\/downloads\/movies/)
    await turnOn(dialog)
    await findToastOnPage('Moving files to /downloads/movies')
    const expected = requests?.getExpected().get(requestKey(REQUEST_KINDS.autoManagement, 'dune'))
    expect(expected?.expect(DUNE)).toEqual({ ...DUNE, auto_tmm: true, save_path: '/downloads/movies' })
  })

  it('keeps the confirmation open with the failure, which the next try takes back', async () => {
    const answers = held()
    const { confirm } = renderAuto()
    const dialog = await confirm()
    await within(dialog).findByText(/\/downloads\/movies/)
    await turnOn(dialog)
    expect(within(dialog).getByRole('button', { name: 'Move' })).toBeDisabled()
    answers[0].reject(qbittorrentDown())
    expect(await within(dialog).findByRole('alert', { name: saying(FAILED) })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()

    await turnOn(dialog)
    expect(setAutoManagement).toHaveBeenCalledTimes(2)
    expect(within(dialog).queryByRole('alert', { name: saying(FAILED) })).not.toBeInTheDocument()
  })

  it('says in a toast when turning it off fails, and takes the toast back on the next try', async () => {
    const answers = held()
    const { tap } = renderAuto({ torrents: { dune: { ...DUNE, auto_tmm: true } } })
    await tap()
    answers[0].reject(qbittorrentDown())
    expect(await screen.findByRole('status', { name: saying(FAILED) })).toBeInTheDocument()

    await tap()
    expect(setAutoManagement).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()
  })

  it('says in a toast when turning it on fails after the confirmation was closed', async () => {
    const answers = held()
    const { confirm } = renderAuto()
    const dialog = await confirm()
    await within(dialog).findByText(/\/downloads\/movies/)
    await turnOn(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    answers[0].reject(qbittorrentDown())
    expect(await screen.findByRole('status', { name: saying(FAILED) })).toBeInTheDocument()
  })

  it('closes the confirmation when its torrent goes away', async () => {
    const { confirm, rerender } = renderAuto()
    await confirm()
    rerender({ torrents: {} })
    expect(screen.queryByRole('alertdialog', { name: TITLE })).not.toBeInTheDocument()
  })
})

namesTheFailedLink('The automatic management confirmation, when turning it on fails', {
  service: 'qbittorrent',
  show: async (error) => {
    setAutoManagement.mockRejectedValue(error)
    const { confirm } = renderAuto()
    const dialog = await confirm()
    await within(dialog).findByText(/\/downloads\/movies/)
    await turnOn(dialog)
    return within(dialog).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})

namesTheFailedLink('The automatic management toast, when turning it off fails', {
  service: 'qbittorrent',
  show: async (error) => {
    setAutoManagement.mockRejectedValue(error)
    const { tap } = renderAuto({ torrents: { dune: { ...DUNE, auto_tmm: true } } })
    await tap()
    return screen.findByRole('status', { name: saying(/Couldn’t reach/) })
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})
