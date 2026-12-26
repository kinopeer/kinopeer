import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { TorrentFile } from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import i18n from '../i18n'
import { namesTheFailedLink } from '../test/failedLinks'
import { GB, torrent } from '../test/fixtures'
import { held } from '../test/held'
import { findToastOnPage, qbittorrentDown, saying } from '../test/render'
import * as deletion from '../torrents/deleteUnselected'
import { NotDeletedError, type Deletion } from '../torrents/deleteUnselected'
import { recheckAfterDeletion } from '../torrents/recheckAfterDeletion'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { useTorrentRequests } from '../torrents/useTorrentRequests'
import { useDeleteUnselected } from './useDeleteUnselected'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  getRefreshInterval: vi.fn(async () => 1500),
  recheckTorrents: vi.fn(),
  getTorrentFiles: vi.fn(),
  getTorrents: vi.fn(),
  setFilePriority: vi.fn(),
}))
vi.mock('../torrents/deleteUnselected', async (importOriginal) => ({
  ...(await importOriginal<typeof deletion>()),
  deleteUnselected: vi.fn(),
  planDeletion: vi.fn(),
}))
const { recheckTorrents, getTorrentFiles, getTorrents, setFilePriority } = vi.mocked(api)
const { deleteUnselected, planDeletion } = vi.mocked(deletion)

const SHOW = torrent('show', { name: 'Show.S01', state: 'stoppedDL', added_on: 1 })
const episode = (index: number): TorrentFile => ({ index, name: `Show/S1/E${index}.mkv`, size: GB, progress: 1, priority: 0, piece_range: [index, index] })
const OTHER = torrent('other', { name: 'Other' })
const FILES = [episode(1), episode(2)]
const plan = (over: Partial<Deletion> = {}): Deletion => ({
  files: FILES,
  bytes: 2 * GB,
  left: [],
  shared: [],
  toTrash: false,
  neighborsMove: false,
  folder: '/downloads/',
  paths: FILES.map((file) => file.name),
  contentPath: '/downloads/Show',
  leftovers: [],
  ...over,
})

/** A place with the button, as the torrent's page and its drawer have. */
function Screen({ name }: { name: string }) {
  const { open, busy, element } = useDeleteUnselected(SHOW)
  return (
    <section aria-label={name}>
      <button type="button" aria-busy={busy} onClick={() => open(FILES)}>
        Delete in {name}
      </button>
      {element}
    </section>
  )
}

/** The state the requests keep for the torrent once qBittorrent took the recheck. */
function Expected() {
  const requests = useTorrentRequests()
  const expected = useSyncExternalStore(requests.subscribe, requests.getExpected)
  return <output aria-label="Expected">{[...expected.values()].map((item) => item.expect(SHOW)).map((item) => `${item?.state} ${item?.tags}`).join()}</output>
}

const Providers = ({ children }: { children: ReactNode }) => (
  <ToastProvider>
    <TorrentRequestsProvider>{children}</TorrentRequestsProvider>
  </ToastProvider>
)

function renderScreens() {
  render(
    <>
      <Screen name="Page" />
      <Screen name="Drawer" />
      <Expected />
    </>,
    { wrapper: Providers },
  )
  return async (name = 'Page', title = 'Delete the files from disk?') => {
    await userEvent.click(screen.getByRole('button', { name: `Delete in ${name}` }))
    return within(screen.getByRole('region', { name })).getByRole('alertdialog', { name: title })
  }
}

const REFUSED = 'These files can’t be deleted'
const deleteIn = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Delete' })
/** Once the files are being deleted there's nothing left to cancel. */
const closeBusy = (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

beforeEach(() => {
  vi.resetAllMocks()
  recheckAfterDeletion.clear()
  planDeletion.mockResolvedValue(plan())
  deleteUnselected.mockResolvedValue(FILES)
  recheckTorrents.mockResolvedValue()
  getTorrentFiles.mockResolvedValue([...FILES, { ...episode(3), priority: 1 }])
  getTorrents.mockResolvedValue([SHOW])
  setFilePriority.mockResolvedValue()
})

describe('useDeleteUnselected', () => {
  it('asks qBittorrent first what would be deleted, and can’t be confirmed until it’s known', async () => {
    const asked = held<Deletion>()
    planDeletion.mockReturnValue(asked.promise)
    const dialog = await renderScreens()()
    expect(dialog).toHaveTextContent('Checking where the files are…')
    expect(deleteIn(dialog)).toBeDisabled()
    expect(planDeletion).toHaveBeenCalledWith('show', FILES, expect.anything())

    await act(async () => asked.resolve(plan()))
    expect(dialog).toHaveTextContent('2 files, 2.15 GB. This can’t be undone.')
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['E1.mkv', 'E2.mkv'])
    expect(dialog).toHaveTextContent('qBittorrent will then recheck the torrent.')
    expect(dialog).not.toHaveTextContent('Checking where the files are…')
    expect(dialog).not.toHaveTextContent('trash')
    expect(dialog).not.toHaveTextContent('it isn’t clear')
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    expect(deleteIn(dialog)).toBeEnabled()
    expect(deleteUnselected).not.toHaveBeenCalled()
  })

  it('warns that files kept beside those deleted may be renamed or moved, only when they may be', async () => {
    const MOVED = 'Until that part is downloaded, qBittorrent may rename or move the neighboring files, and a media server won’t see them. If the torrent is stopped, resume it.'
    const open = renderScreens()
    expect(await open()).not.toHaveTextContent('media server')
    planDeletion.mockResolvedValue(plan({ neighborsMove: true }))
    expect(await open('Drawer')).toHaveTextContent(MOVED)
  })

  it('names the first files and counts the rest, says which stay, and that the trash still has them', async () => {
    const many = Array.from({ length: 7 }, (_, index) => episode(index + 1))
    planDeletion.mockResolvedValue(plan({ files: many, bytes: 7 * GB, left: [episode(9)], shared: [{ by: OTHER, files: [episode(8)] }], toTrash: true }))
    const dialog = await renderScreens()()
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['E1.mkv', 'E2.mkv', 'E3.mkv', 'and 4 more', 'E8.mkv', 'E9.mkv'])
    expect(dialog).toHaveTextContent('1 file stays: it isn’t clear which file on disk is this torrent’s.')
    expect(dialog).toHaveTextContent('1 file stays: the torrent “Other” uses it too.')
    expect(dialog).toHaveTextContent('qBittorrent moves deleted files to the trash')
    expect(dialog).not.toHaveTextContent('This can’t be undone')
    expect(deleteIn(dialog)).toBeEnabled()
  })

  it('names every file while there are no more than three', async () => {
    planDeletion.mockResolvedValue(plan({ files: [1, 2, 3].map(episode) }))
    expect(within(await renderScreens()()).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['E1.mkv', 'E2.mkv', 'E3.mkv'])
  })

  it('deletes only what the confirmation named, not what it said stays', async () => {
    planDeletion.mockResolvedValue(plan({ files: [FILES[0]], left: [FILES[1]] }))
    const dialog = await renderScreens()()
    await userEvent.click(deleteIn(dialog))
    expect(deleteUnselected).toHaveBeenCalledExactlyOnceWith('show', [FILES[0]])
  })

  it('says why no file can be deleted and what to do, with nothing to confirm', async () => {
    planDeletion.mockResolvedValue(plan({ files: [], bytes: 0, left: [episode(1), episode(3)], shared: [{ by: OTHER, files: [episode(2), episode(4)] }] }))
    const dialog = await renderScreens()('Page', REFUSED)
    expect(dialog).toHaveTextContent('The torrent “Other” uses these files too. To free up the space, delete that torrent first.')
    expect(dialog).toHaveTextContent('It isn’t clear which files on disk are this torrent’s. Check the folder and delete the ones you don’t need yourself.')
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['E2.mkv', 'E4.mkv', 'E1.mkv', 'E3.mkv'])
    expect(dialog).not.toHaveTextContent('recheck')
    expect(within(dialog).getAllByRole('button').map((button) => button.textContent)).toEqual(['Close'])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('says so of several files of another torrent’s', async () => {
    planDeletion.mockResolvedValue(plan({ files: [], bytes: 0, shared: [{ by: OTHER, files: [episode(1), episode(2)] }] }))
    expect(await renderScreens()('Page', REFUSED)).toHaveTextContent('The torrent “Other” uses these files too.')
  })

  it('says so of a single file', async () => {
    planDeletion.mockResolvedValueOnce(plan({ files: [], bytes: 0, shared: [{ by: OTHER, files: [episode(1)] }] }))
    const open = renderScreens()
    const shared = await open('Page', 'This file can’t be deleted')
    expect(shared).toHaveTextContent('The torrent “Other” uses this file too. To free up the space, delete that torrent first.')
    await userEvent.click(within(shared).getByRole('button', { name: 'Close' }))
    planDeletion.mockResolvedValueOnce(plan({ files: [], bytes: 0, left: [episode(1)] }))
    expect(await open('Page', 'This file can’t be deleted')).toHaveTextContent(
      'It isn’t clear which file on disk is this torrent’s. Check the folder and delete the one you don’t need yourself.',
    )
  })

  it('says several files in Russian where a number would take the form for one', async () => {
    await i18n.changeLanguage('ru')
    planDeletion.mockResolvedValue(plan({ files: [], bytes: 0, left: Array.from({ length: 21 }, (_, index) => episode(index + 1)) }))
    const dialog = await renderScreens()('Page', 'Файлы не получится удалить')
    expect(dialog).toHaveTextContent('Непонятно, какие файлы на диске относятся к этому торренту.')
  })

  it.each([
    [new NotDeletedError('place'), 'It isn’t clear which files on disk are this torrent’s. Check the folder and delete the ones you don’t need yourself.'],
    [new NotDeletedError('changed'), 'The files changed in the meantime. Close this and check the list.'],
    [new NotDeletedError('windows'), 'Kinopeer can’t delete single files yet when qBittorrent runs on Windows. Delete them by hand and recheck the torrent.'],
  ])('says why nothing can be deleted, looking or deleting, with nothing to confirm: %s', async (error, text) => {
    planDeletion.mockRejectedValueOnce(error)
    const open = renderScreens()
    const dialog = await open('Page', REFUSED)
    expect(within(dialog).getByRole('alert', { name: saying(text) })).toBeInTheDocument()
    expect(within(dialog).getAllByRole('button').map((button) => button.textContent)).toEqual(['Close'])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

    deleteUnselected.mockRejectedValue(error)
    const again = await open()
    await userEvent.click(deleteIn(again))
    expect(await within(again).findByRole('alert', { name: saying(text) })).toBeInTheDocument()
    expect(again).toHaveAccessibleName(REFUSED)
    expect(within(again).queryAllByRole('listitem')).toEqual([])
    expect(within(again).getAllByRole('button').map((button) => button.textContent)).toEqual(['Close'])
    expect(recheckTorrents).not.toHaveBeenCalled()
  })

  it.each([
    [new NotDeletedError('slow'), 'qBittorrent didn’t get the deletion ready in time. Nothing was deleted. Try again.'],
    [new NotDeletedError('canceled'), 'The deletion was canceled or started again elsewhere. This page deleted nothing.'],
  ])('says why nothing was deleted and can be confirmed again, the files still named: %s', async (error, text) => {
    deleteUnselected.mockRejectedValueOnce(error)
    const dialog = await renderScreens()()
    await userEvent.click(deleteIn(dialog))
    expect(await within(dialog).findByRole('alert', { name: saying(text) })).toBeInTheDocument()
    expect(dialog).toHaveAccessibleName('Delete the files from disk?')
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2)
    expect(recheckTorrents).not.toHaveBeenCalled()
    await userEvent.click(deleteIn(dialog))
    expect(deleteUnselected).toHaveBeenCalledTimes(2)
  })

  it('looks again on Try again when qBittorrent didn’t answer', async () => {
    planDeletion.mockRejectedValueOnce(qbittorrentDown())
    const dialog = await renderScreens()()
    expect(deleteIn(dialog)).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    expect(deleteIn(dialog)).toBeEnabled()
  })

  it('deletes the files shown, begins the recheck, closes, says so and shows the torrent checking', async () => {
    const deleted = vi.spyOn(recheckAfterDeletion, 'deleted')
    const dialog = await renderScreens()()
    await userEvent.click(deleteIn(dialog))
    expect(await findToastOnPage('Deleting the files, qBittorrent is rechecking the torrent')).toBeInTheDocument()
    expect(deleteUnselected).toHaveBeenCalledExactlyOnceWith('show', FILES)
    expect(recheckTorrents).toHaveBeenCalledExactlyOnceWith(['show'])
    expect(setFilePriority.mock.calls).toEqual([['show', [3], 6], ['show', [3], 1]])
    expect(deleted).toHaveBeenCalledExactlyOnceWith('show', FILES, expect.objectContaining({ index: 3, priority: 1 }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Expected' })).toHaveTextContent('checkingDL kinopeer:recheck')
  })

  it('says a recheck that didn’t begin comes later, and leaves it to the poll', async () => {
    const deleted = vi.spyOn(recheckAfterDeletion, 'deleted')
    recheckTorrents.mockRejectedValue(qbittorrentDown())
    const dialog = await renderScreens()()
    await userEvent.click(deleteIn(dialog))
    expect(await findToastOnPage('The files are deleted, but the recheck didn’t start. Kinopeer will start it once qBittorrent answers.')).toBeInTheDocument()
    expect(deleted).toHaveBeenCalledExactlyOnceWith('show', FILES, undefined)
    expect(screen.getByRole('status', { name: 'Expected' })).not.toHaveTextContent('checkingDL')
  })

  it('goes on once its confirmation is closed, busy everywhere, and isn’t sent again', async () => {
    const sent = held<TorrentFile[]>()
    deleteUnselected.mockReturnValue(sent.promise)
    const open = renderScreens()
    const dialog = await open()
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    await userEvent.click(deleteIn(dialog))
    await closeBusy(dialog)
    expect(screen.getByRole('button', { name: 'Delete in Drawer' })).toHaveAttribute('aria-busy', 'true')
    expect(deleteIn(await open('Drawer'))).toBeDisabled()

    await act(async () => sent.resolve(FILES))
    expect(await findToastOnPage(/^Deleting the files/)).toBeInTheDocument()
    expect(deleteUnselected).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Delete in Drawer' })).toHaveAttribute('aria-busy', 'false')
  })

  it('keeps a failure in the confirmation that shows the torrent, else says it in a toast, which the next try takes back', async () => {
    deleteUnselected.mockRejectedValueOnce(qbittorrentDown())
    const down = /^Couldn’t reach qBittorrent/
    const open = renderScreens()
    const dialog = await open()
    await userEvent.click(deleteIn(dialog))
    expect(await within(dialog).findByRole('alert', { name: saying(down) })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(recheckTorrents).not.toHaveBeenCalled()
    expect(screen.queryByRole('status', { name: saying(down) })).not.toBeInTheDocument()

    const sent = held<TorrentFile[]>()
    deleteUnselected.mockReturnValueOnce(sent.promise).mockReturnValueOnce(new Promise(() => {}))
    await userEvent.click(deleteIn(dialog))
    await closeBusy(dialog)
    await act(async () => sent.reject(qbittorrentDown()))
    expect(await findToastOnPage(down)).toBeInTheDocument()

    await userEvent.click(deleteIn(await open()))
    expect(screen.queryByRole('status', { name: saying(down) })).not.toBeInTheDocument()
  })
})

namesTheFailedLink('The confirmation of deleting files, when qBittorrent can’t say where they are', {
  service: 'qbittorrent',
  show: async (error) => {
    planDeletion.mockRejectedValue(error)
    return within(await renderScreens()()).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})

namesTheFailedLink('The toast of deleting files, when it fails after its confirmation closed', {
  service: 'qbittorrent',
  show: async (error) => {
    const sent = held<TorrentFile[]>()
    deleteUnselected.mockReturnValue(sent.promise)
    const dialog = await renderScreens()()
    await userEvent.click(deleteIn(dialog))
    await closeBusy(dialog)
    sent.reject(error)
    return screen.findByRole('status', { name: saying(/Couldn’t reach/) })
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})
