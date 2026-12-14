import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { Torrent } from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import { torrent } from '../test/fixtures'
import { namesTheFailedLink } from '../test/failedLinks'
import { findToastOnPage, qbittorrentDown, saying } from '../test/render'
import * as serverMatches from '../torrents/serverMatches'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { useTorrentRequests } from '../torrents/useTorrentRequests'
import { useDeleteTorrents } from './useDeleteTorrents'
import { held } from '../test/held'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  deleteTorrents: vi.fn(),
}))
vi.mock('../torrents/serverMatches', async (importOriginal) => ({
  ...(await importOriginal<typeof serverMatches>()),
  forgetMatches: vi.fn(),
}))
const deleteTorrents = vi.mocked(api.deleteTorrents)
const forgetMatches = vi.mocked(serverMatches.forgetMatches)

const DUNE = torrent('dune', { name: 'Dune.Part.Two.2024.2160p', added_on: 1 })
const ALIEN = torrent('alien', { name: 'Alien.1979.1080p', added_on: 2 })
const TORRENTS = { dune: DUNE, alien: ALIEN }
const FAILED = 'Couldn’t reach qBittorrent. Try again.'

/** A screen with its own delete confirmation, for the torrents its button names. */
function Screen({ name, targets, onDeleted, onDone }: { name: string; targets: Torrent[]; onDeleted?: () => void; onDone?: () => void }) {
  const remove = useDeleteTorrents({ torrents: TORRENTS, titleOf: (item) => item.name, onDeleted })
  return (
    <section aria-label={name}>
      <button type="button" onClick={() => remove.open(targets, onDone)}>
        Delete in {name}
      </button>
      {remove.element}
    </section>
  )
}

/** The torrents the requests expect gone once qBittorrent took a delete. */
function Expected() {
  const requests = useTorrentRequests()
  const expected = useSyncExternalStore(requests.subscribe, requests.getExpected)
  const gone = [...expected.values()].filter((item) => item.expect(TORRENTS[item.hash as keyof typeof TORRENTS]) === undefined)
  return <output aria-label="Gone">{gone.map((item) => item.hash).join()}</output>
}

function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <TorrentRequestsProvider>{children}</TorrentRequestsProvider>
    </ToastProvider>
  )
}

function renderScreens({ onDeleted = vi.fn(), onDone = vi.fn(), onSelectionDone = vi.fn(), downloads = true } = {}) {
  const screens = (shown: boolean) => (
    <>
      {shown && <Screen name="Downloads" targets={[DUNE]} onDeleted={onDeleted} onDone={onDone} />}
      <Screen name="Selection" targets={[DUNE, ALIEN]} onDone={onSelectionDone} />
      <Expected />
    </>
  )
  const view = render(screens(downloads), { wrapper: Providers })
  const open = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name: `Delete in ${name}` }))
    return within(screen.getByRole('region', { name })).getByRole('alertdialog')
  }
  return { open, onDeleted, onDone, onSelectionDone, leaveDownloads: () => view.rerender(screens(false)) }
}

const confirmIn = (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

beforeEach(() => {
  vi.resetAllMocks()
  forgetMatches.mockResolvedValue()
})

describe('useDeleteTorrents', () => {
  it('deletes the torrents asked, closes, says so, forgets their titles and takes them away once qBittorrent did', async () => {
    deleteTorrents.mockResolvedValue()
    const { open } = renderScreens()
    const dialog = await open('Selection')
    expect(dialog).toHaveAccessibleName('Delete torrents?')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Also delete files/ }))
    expect(screen.getByRole('status', { name: 'Gone' })).toHaveTextContent(/^$/)

    await confirmIn(dialog)
    expect(deleteTorrents).toHaveBeenCalledWith(['dune', 'alien'], true)
    expect(await findToastOnPage('2 torrents and their files deleted')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(forgetMatches).toHaveBeenCalledWith(['dune', 'alien'])
    expect(screen.getByRole('status', { name: 'Gone' })).toHaveTextContent('dune,alien')
  })

  it('closes what it was opened over once the delete of what it shows went through (#759)', async () => {
    deleteTorrents.mockResolvedValue()
    const { open, onDone } = renderScreens()
    await confirmIn(await open('Downloads'))
    expect(await findToastOnPage('Torrent deleted')).toBeInTheDocument()
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('closes what it was opened over once the delete of all the torrents it shows went through', async () => {
    deleteTorrents.mockResolvedValue()
    const { open, onSelectionDone } = renderScreens()
    await confirmIn(await open('Selection'))
    await vi.waitFor(() => expect(onSelectionDone).toHaveBeenCalledOnce())
  })

  it('keeps what it was opened over while a torrent it shows is left, a delete from elsewhere having taken only one', async () => {
    deleteTorrents.mockResolvedValue()
    const { open, onSelectionDone } = renderScreens()
    const selection = await open('Selection')
    await confirmIn(await open('Downloads'))
    expect(await screen.findByRole('status', { name: saying('Torrent deleted') })).toBeInTheDocument()
    expect(within(selection).getByText(/Alien/)).toBeInTheDocument()
    expect(onSelectionDone).not.toHaveBeenCalled()
  })

  it('closes nothing more when cancelled before the delete went through', async () => {
    const answer = held()
    deleteTorrents.mockReturnValue(answer.promise)
    const { open, onDone } = renderScreens()
    const dialog = await open('Downloads')
    await confirmIn(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    answer.resolve()
    expect(await findToastOnPage('Torrent deleted')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('keeps what it was opened over when the delete fails', async () => {
    deleteTorrents.mockRejectedValue(qbittorrentDown())
    const { open, onDone } = renderScreens()
    const dialog = await open('Downloads')
    await confirmIn(dialog)
    expect(await within(dialog).findByText(FAILED)).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('only says so, without telling the screen, once the screen that sent it is gone', async () => {
    let answer = () => {}
    deleteTorrents.mockReturnValueOnce(new Promise((resolve) => (answer = resolve))).mockResolvedValueOnce()
    const { open, onDeleted, leaveDownloads } = renderScreens()
    await confirmIn(await open('Downloads'))
    leaveDownloads()
    answer()
    expect(await screen.findByRole('status', { name: saying('Torrent deleted') })).toBeInTheDocument()
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('tells the screen that sent it after its confirmation was closed', async () => {
    let answer = () => {}
    deleteTorrents.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { open, onDeleted } = renderScreens()
    const dialog = await open('Downloads')
    await confirmIn(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    answer()
    expect(await screen.findByRole('status', { name: saying('Torrent deleted') })).toBeInTheDocument()
    expect(onDeleted).toHaveBeenCalledOnce()
  })

  it('shows a delete sent from one place busy in another’s confirmation of it, and doesn’t send it again', async () => {
    let answer = () => {}
    deleteTorrents.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { open } = renderScreens()
    const first = await open('Downloads')
    await confirmIn(first)
    await userEvent.click(within(first).getByRole('button', { name: 'Cancel' }))

    // The selection has Dune too.
    const selection = await open('Selection')
    const button = within(selection).getByRole('button', { name: 'Delete' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(deleteTorrents).toHaveBeenCalledOnce()

    // Then the confirmation keeps only what's left, wherever the delete was sent from.
    answer()
    expect(await screen.findByRole('status', { name: saying('Torrent deleted') })).toBeInTheDocument()
    expect(selection).toBeInTheDocument()
    expect(selection).toHaveAccessibleName('Delete torrent?')
    expect(selection).toHaveTextContent('“Alien.1979.1080p” will be removed from qBittorrent.')
    expect(within(selection).getByRole('button', { name: 'Delete' })).toBeEnabled()
  })

  it('closes a confirmation once a delete sent from elsewhere took all it shows', async () => {
    let answer = () => {}
    deleteTorrents.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { open } = renderScreens()
    const selection = await open('Selection')
    await confirmIn(selection)
    await userEvent.click(within(selection).getByRole('button', { name: 'Cancel' }))
    await open('Downloads')
    answer()
    expect(await findToastOnPage('2 torrents deleted')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('keeps a failure in the confirmation that shows the torrents, not in a toast as well, until it’s tried again', async () => {
    deleteTorrents.mockRejectedValueOnce(qbittorrentDown()).mockReturnValueOnce(new Promise(() => {}))
    const { open } = renderScreens()
    const dialog = await open('Selection')
    await confirmIn(dialog)
    expect(await within(dialog).findByRole('alert', { name: saying(FAILED) })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled()
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()
    expect(forgetMatches).not.toHaveBeenCalled()
    expect(screen.getByRole('status', { name: 'Gone' })).toHaveTextContent(/^$/)

    await confirmIn(dialog)
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toHaveAttribute('aria-busy', 'true')
  })

  it('opens again without the failure it showed when closed', async () => {
    deleteTorrents.mockRejectedValue(qbittorrentDown())
    const { open } = renderScreens()
    const dialog = await open('Selection')
    await confirmIn(dialog)
    expect(await within(dialog).findByRole('alert', { name: saying(FAILED) })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(within(await open('Selection')).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says a failure in a toast once its confirmation closed, which the next try takes back', async () => {
    let fail = (_error: unknown) => {}
    deleteTorrents
      .mockReturnValueOnce(new Promise<void>((_resolve, reject) => (fail = reject)))
      .mockReturnValueOnce(new Promise(() => {}))
    const { open, onDeleted } = renderScreens()
    const dialog = await open('Downloads')
    await confirmIn(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    fail(qbittorrentDown())
    expect(await screen.findByRole('status', { name: saying(FAILED) })).toBeInTheDocument()
    expect(onDeleted).not.toHaveBeenCalled()

    await confirmIn(await open('Selection'))
    expect(screen.queryByRole('status', { name: saying(FAILED) })).not.toBeInTheDocument()
  })
})

namesTheFailedLink('The delete confirmation, when the delete fails', {
  service: 'qbittorrent',
  show: async (error) => {
    deleteTorrents.mockRejectedValue(error)
    const { open } = renderScreens()
    const dialog = await open('Selection')
    await confirmIn(dialog)
    return within(dialog).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})

namesTheFailedLink('The delete’s toast, when the delete fails after its confirmation closed', {
  service: 'qbittorrent',
  show: async (error) => {
    let fail = (_error: unknown) => {}
    deleteTorrents.mockReturnValue(new Promise<void>((_resolve, reject) => (fail = reject)))
    const { open } = renderScreens()
    const dialog = await open('Downloads')
    await confirmIn(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    fail(error)
    return screen.findByRole('status', { name: saying(/Couldn’t reach/) })
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})
