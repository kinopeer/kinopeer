import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { TorrentFile } from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import { DUNE_TORRENT } from '../test/fixtures'
import * as deletion from '../torrents/deleteUnselected'
import { RECHECK_TAG } from '../torrents/deleteUnselected'
import * as recheck from '../torrents/recheckAfterDeletion'
import { TorrentFiles, type TorrentFilesProps } from './TorrentFiles'
import { saying } from '../test/render'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  getTorrentFiles: vi.fn(),
  setFilePriority: vi.fn(),
}))
vi.mock('../torrents/deleteUnselected', async (importOriginal) => ({
  ...(await importOriginal<typeof deletion>()),
  cancelDeletion: vi.fn(),
  deleteUnselected: vi.fn(),
  planDeletion: vi.fn(),
}))
vi.mock('../torrents/recheckAfterDeletion', async (importOriginal) => ({
  ...(await importOriginal<typeof recheck>()),
  recheckDeleted: vi.fn(),
}))

const { cancelDeletion, deleteUnselected, planDeletion } = vi.mocked(deletion)
const recheckDeleted = vi.mocked(recheck.recheckDeleted)
const getTorrentFiles = vi.mocked(api.getTorrentFiles)
const setFilePriority = vi.mocked(api.setFilePriority)

/** Renders the section and opens it, in the same tick, so the first request is still on its way. */
function renderFiles(disabled = false) {
  render(<TorrentFiles torrent={DUNE_TORRENT} status="downloading" disabled={disabled} />, { wrapper: ToastProvider })
  fireEvent.click(screen.getByRole('button', { name: 'Files' }))
  return screen.getByRole('region', { name: /Files/ })
}

beforeEach(() => {
  vi.resetAllMocks()
  getTorrentFiles.mockResolvedValue([
    { index: 0, name: 'Dune.Part.Two/Dune.Part.Two.mkv', size: 19_900_000_000, progress: 0.4, priority: 1 },
    { index: 1, name: 'Dune.Part.Two/Extras.mkv', size: 1_500_000_000, progress: 0, priority: 0 },
  ])
  setFilePriority.mockResolvedValue()
  planDeletion.mockReturnValue(new Promise(() => {}))
})

describe('TorrentFiles', () => {
  it('is closed at first and asks for nothing until opened, then keeps the count once closed again', async () => {
    render(<TorrentFiles torrent={DUNE_TORRENT} status="downloading" />, { wrapper: ToastProvider })
    const files = screen.getByRole('region', { name: 'Files' })
    const toggle = within(files).getByRole('button', { name: 'Files' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(files).toHaveAttribute('aria-busy', 'false')
    expect(within(files).queryByRole('status')).not.toBeInTheDocument()
    expect(getTorrentFiles).not.toHaveBeenCalled()

    await userEvent.click(toggle)
    expect(await within(files).findByText('Dune.Part.Two.mkv')).toBeInTheDocument()
    expect(getTorrentFiles).toHaveBeenCalledOnce()

    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(files).queryByText('Dune.Part.Two.mkv')).not.toBeInTheDocument()
    expect(toggle).toHaveTextContent('Files 2')
  })

  it('shows a loading state, then the files with their progress and count', async () => {
    const files = renderFiles()
    expect(within(files).getByRole('status', { name: saying('Loading files') })).toBeInTheDocument()
    expect(files).toHaveAttribute('aria-busy', 'true')

    expect(await within(files).findByText('Dune.Part.Two.mkv')).toBeInTheDocument()
    expect(files).toHaveAttribute('aria-busy', 'false')
    expect(within(files).getByRole('heading', { name: /Files/ })).toHaveTextContent('Files 2')
    expect(within(files).getByRole('progressbar', { name: 'Dune.Part.Two.mkv: progress' })).toHaveAttribute('aria-valuenow', '40')
    expect(within(files).getByText('40% · 19.9 GB')).toBeInTheDocument()
  })

  it('ticks the files that download and gives only them a priority', async () => {
    const files = renderFiles()
    expect(await within(files).findByRole('checkbox', { name: 'Dune.Part.Two.mkv' })).toBeChecked()
    const main = within(files).getByRole('combobox', { name: 'Priority: Dune.Part.Two.mkv' })
    expect(within(main).getAllByRole('option').map((option) => option.textContent)).toEqual(['Normal', 'High'])
    expect(within(files).getByRole('checkbox', { name: 'Extras.mkv' })).not.toBeChecked()
    expect(within(files).queryByRole('combobox', { name: 'Priority: Extras.mkv' })).not.toBeInTheDocument()
    expect(within(files).getByRole('progressbar', { name: 'Extras.mkv: progress' })).toBeInTheDocument()

    await userEvent.selectOptions(main, 'high')
    expect(setFilePriority).toHaveBeenCalledExactlyOnceWith('dune', [0], 6)
    expect(main).toHaveValue('high')
  })

  it('colors a file’s bar as the torrent’s status while it downloads, as completed once it’s whole, and as paused unticked', async () => {
    getTorrentFiles.mockResolvedValue([
      { index: 0, name: 'Show/E01.mkv', size: 1e9, progress: 0.99, priority: 1 },
      { index: 1, name: 'Show/E02.mkv', size: 1e9, progress: 1, priority: 6 },
      { index: 2, name: 'Show/E03.mkv', size: 1e9, progress: 1, priority: 0 },
    ])
    const files = renderFiles()
    await within(files).findByRole('checkbox', { name: 'E01.mkv' })
    // The fill's class is what gives it the color; no role or attribute says it.
    const fill = (name: string) => within(files).getByRole('progressbar', { name: `${name}: progress` }).firstElementChild
    expect(fill('E01.mkv')).toHaveClass('b-downloading')
    expect(fill('E02.mkv')).toHaveClass('b-completed')
    expect(fill('E03.mkv')).toHaveClass('b-paused')
  })

  it('stops a file’s download by its checkbox, and starts it again with the Normal priority', async () => {
    const files = renderFiles()
    await userEvent.click(await within(files).findByRole('checkbox', { name: 'Dune.Part.Two.mkv' }))
    expect(setFilePriority).toHaveBeenLastCalledWith('dune', [0], 0)
    expect(within(files).getByRole('checkbox', { name: 'Dune.Part.Two.mkv' })).not.toBeChecked()

    await userEvent.click(within(files).getByRole('checkbox', { name: 'Extras.mkv' }))
    expect(setFilePriority).toHaveBeenLastCalledWith('dune', [1], 1)
    expect(within(files).getByRole('checkbox', { name: 'Extras.mkv' })).toBeChecked()
    expect(within(files).getByRole('combobox', { name: 'Priority: Extras.mkv' })).toHaveValue('normal')
  })

  it('turns a file’s controls off while its change is on its way, showing what’s being sent, and only that file’s', async () => {
    setFilePriority.mockReturnValue(new Promise(() => {}))
    const files = renderFiles()
    const extras = await within(files).findByRole('checkbox', { name: 'Extras.mkv' })
    await userEvent.click(extras)
    expect(extras).toBeChecked()
    expect(extras).toBeDisabled()
    expect(extras).toHaveAttribute('aria-busy', 'true')
    const priority = within(files).getByRole('combobox', { name: 'Priority: Extras.mkv' })
    expect(priority).toBeDisabled()
    expect(priority).toHaveAttribute('aria-busy', 'true')
    const main = within(files).getByRole('checkbox', { name: 'Dune.Part.Two.mkv' })
    expect(main).toBeEnabled()
    expect(main).not.toHaveAttribute('aria-busy')
    expect(within(files).getByRole('combobox', { name: 'Priority: Dune.Part.Two.mkv' })).toBeEnabled()
  })

  it('keeps the list, with nothing over it, when it can’t be loaded again', async () => {
    const files = renderFiles()
    await within(files).findByRole('checkbox', { name: 'Extras.mkv' })
    getTorrentFiles.mockRejectedValue(new Error('offline'))
    const toggle = within(files).getByRole('button', { name: /^Files/ })
    await userEvent.click(toggle)
    await userEvent.click(toggle)
    expect(getTorrentFiles).toHaveBeenCalledTimes(2)
    // The failure's own render, after the request settles.
    await act(async () => {})
    expect(within(files).getByRole('checkbox', { name: 'Extras.mkv' })).toBeInTheDocument()
    expect(within(files).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says a change qBittorrent refused in a toast, not over the list, keeping the file as it was', async () => {
    setFilePriority.mockRejectedValue(new Error('offline'))
    const files = renderFiles()
    const main = await within(files).findByRole('checkbox', { name: 'Dune.Part.Two.mkv' })
    await userEvent.click(main)
    expect(await screen.findByRole('status', { name: saying('Couldn’t apply the change to the file list. Try again.') })).toBeInTheDocument()
    expect(within(files).queryByRole('alert')).not.toBeInTheDocument()
    expect(main).toBeChecked()
  })

  it('keeps a change qBittorrent took while Files was closed, over the list from before it, once opened again', async () => {
    let take = () => {}
    setFilePriority.mockReturnValue(new Promise((resolve) => (take = () => resolve())))
    const files = renderFiles()
    await userEvent.click(await within(files).findByRole('checkbox', { name: 'Extras.mkv' }))
    const toggle = within(files).getByRole('button', { name: /^Files/ })
    await userEvent.click(toggle)
    await act(async () => take())
    // The list asked for as it opens again doesn't come, so it shows the one from before the change.
    getTorrentFiles.mockReturnValue(new Promise(() => {}))
    await userEvent.click(toggle)
    const extras = within(files).getByRole('checkbox', { name: 'Extras.mkv' })
    expect(extras).toBeChecked()
    expect(extras).toBeEnabled()
  })

  it('says a change that failed after Files was closed in a toast', async () => {
    let refuse = () => {}
    setFilePriority.mockReturnValue(new Promise((_resolve, reject) => (refuse = () => reject(new Error('500')))))
    const files = renderFiles()
    await userEvent.click(await within(files).findByRole('checkbox', { name: 'Extras.mkv' }))
    await userEvent.click(within(files).getByRole('button', { name: /^Files/ }))
    await act(async () => refuse())
    expect(screen.getByRole('status', { name: saying('Couldn’t apply the change to the file list. Try again.') })).toBeInTheDocument()
  })

  it('can’t change a file while qBittorrent is unreachable', async () => {
    const files = renderFiles(true)
    expect(await within(files).findByRole('checkbox', { name: 'Extras.mkv' })).toBeDisabled()
    expect(within(files).getByRole('combobox', { name: 'Priority: Dune.Part.Two.mkv' })).toBeDisabled()
  })

  it('shows the folders as a tree, inside the torrent’s own folder, with each folder’s progress', async () => {
    getTorrentFiles.mockResolvedValue([
      { index: 0, name: 'Show/Season 1/Show.S01E01.mkv', size: 1e9, progress: 0.5, priority: 1 },
      { index: 1, name: 'Show/Season 2/Show.S02E01.mkv', size: 1e9, progress: 0, priority: 1 },
      { index: 2, name: 'Show/Sample.mkv', size: 1e6, progress: 0, priority: 0 },
    ])
    const files = renderFiles()
    expect(await within(files).findByRole('checkbox', { name: 'Sample.mkv' })).toBeInTheDocument()
    expect(within(files).queryByRole('button', { name: /^Show/ })).not.toBeInTheDocument()

    const season2 = within(files).getByRole('button', { name: /Season 2/ })
    expect(season2).toHaveAttribute('aria-expanded', 'false')
    const row = (name: string) => within(files).getByRole('checkbox', { name }).closest('li')!
    expect(within(row('Season 2')).getByText('1 file · 1.00 GB · 0%')).toBeInTheDocument()
    expect(within(row('Season 1')).getByText('1 file · 1.00 GB · 50%')).toBeInTheDocument()
    await userEvent.click(season2)
    expect(within(files).getByRole('combobox', { name: 'Priority: Show.S02E01.mkv' })).toBeInTheDocument()

    // Closed and opened again, the section keeps the folders as they were left.
    await userEvent.click(within(files).getByRole('button', { name: /^Files/ }))
    await userEvent.click(within(files).getByRole('button', { name: /^Files/ }))
    expect(within(files).getByRole('button', { name: /Season 2/ })).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(within(files).getByRole('button', { name: /Season 2/ }))
    expect(within(files).queryByRole('combobox', { name: 'Priority: Show.S02E01.mkv' })).not.toBeInTheDocument()
  })

  it('opens the only folder of a list whose folders changed since one was opened, as naming for a media server changes them', async () => {
    getTorrentFiles.mockResolvedValue([
      { index: 0, name: 'Show/Show.S01E01.mkv', size: 1e9, progress: 1, priority: 1 },
      { index: 1, name: 'Show/Subs/Show.S01E01.srt', size: 1e5, progress: 1, priority: 1 },
    ])
    const files = renderFiles()
    await userEvent.click(await within(files).findByRole('button', { name: /Subs/ }))

    // The next answer, asked for as the section opens again.
    getTorrentFiles.mockResolvedValue([
      { index: 0, name: 'Show (2024)/Season 01/Show S01E01.mkv', size: 1e9, progress: 1, priority: 1 },
      { index: 1, name: 'Show (2024)/Season 01/Show S01E01.srt', size: 1e5, progress: 1, priority: 1 },
    ])
    const toggle = within(files).getByRole('button', { name: /^Files/ })
    await userEvent.click(toggle)
    await userEvent.click(toggle)
    expect(await within(files).findByRole('button', { name: /Season 01/ })).toHaveAttribute('aria-expanded', 'true')
    expect(within(files).getByRole('checkbox', { name: 'Show S01E01.mkv' })).toBeInTheDocument()
  })

  it('ticks a folder by the files under it, mixed while they differ, and changes only those that aren’t that way', async () => {
    // qBittorrent's indexes, which the requests take, aren't the files' places in the tree.
    getTorrentFiles.mockResolvedValue([
      { index: 7, name: 'Show/Season 1/Show.S01E02.mkv', size: 1e9, progress: 0, priority: 0 },
      { index: 3, name: 'Show/Season 1/Show.S01E01.mkv', size: 1e9, progress: 0, priority: 6 },
      { index: 5, name: 'Show/Season 2/Show.S02E01.mkv', size: 1e9, progress: 0, priority: 0 },
    ])
    const files = renderFiles()
    const season1 = await within(files).findByRole('checkbox', { name: 'Season 1' })
    expect(season1).toBePartiallyChecked()
    expect(within(files).getByRole('button', { name: /Season 1/ })).toHaveTextContent('1/2')
    const season2 = within(files).getByRole('checkbox', { name: 'Season 2' })
    expect(season2).not.toBeChecked()
    expect(within(files).getByRole('button', { name: /Season 2/ })).not.toHaveTextContent('0/1')
    expect(within(files).queryByRole('checkbox', { name: 'Show' })).not.toBeInTheDocument()

    // The one on High keeps it.
    await userEvent.click(season1)
    expect(setFilePriority).toHaveBeenLastCalledWith('dune', [7], 1)
    expect(season1).toBeChecked()
    expect(within(files).getByRole('button', { name: /Season 1/ })).not.toHaveTextContent('2/2')
    await userEvent.click(season1)
    expect(setFilePriority).toHaveBeenLastCalledWith('dune', [7, 3], 0)
    expect(season1).not.toBeChecked()
    await userEvent.click(season2)
    expect(setFilePriority).toHaveBeenLastCalledWith('dune', [5], 1)
  })

  it('gives each folder a priority for its ticked files alone, Mixed while they differ, and none without one', async () => {
    getTorrentFiles.mockResolvedValue([
      { index: 7, name: 'Show/Season 1/Show.S01E02.mkv', size: 1e9, progress: 0, priority: 0 },
      { index: 3, name: 'Show/Season 1/Show.S01E01.mkv', size: 1e9, progress: 0, priority: 1 },
      { index: 4, name: 'Show/Season 1/Show.S01E03.mkv', size: 1e9, progress: 0, priority: 6 },
      { index: 5, name: 'Show/Season 2/Show.S02E01.mkv', size: 1e9, progress: 0, priority: 7 },
      { index: 6, name: 'Show/Season 2/Show.S02E02.mkv', size: 1e9, progress: 0, priority: 0 },
      { index: 8, name: 'Show/Season 3/Show.S03E01.mkv', size: 1e9, progress: 0, priority: 0 },
      { index: 9, name: 'Show/Season 4/Show.S04E01.mkv', size: 1e9, progress: 0, priority: 1 },
      { index: 10, name: 'Show/Season 4/Show.S04E02.mkv', size: 1e9, progress: 0, priority: 0 },
    ])
    const files = renderFiles()
    const season1 = await within(files).findByRole('combobox', { name: 'Priority of the selected files in Season 1' })
    expect(season1).toHaveDisplayValue('Mixed')
    const season2 = within(files).getByRole('combobox', { name: 'Priority of the selected files in Season 2' })
    expect(season2).toHaveValue('high')
    // Mixed is a value to show, not one to pick, so a folder whose files agree doesn't have it.
    expect(within(season2).getAllByRole('option', { hidden: true })).toHaveLength(2)
    // An unticked file has no say in it.
    expect(within(files).getByRole('combobox', { name: 'Priority of the selected files in Season 4' })).toHaveValue('normal')
    expect(within(files).queryByRole('combobox', { name: 'Priority of the selected files in Season 3' })).not.toBeInTheDocument()

    await userEvent.selectOptions(season1, 'high')
    expect(setFilePriority).toHaveBeenCalledExactlyOnceWith('dune', [3, 4], 6)
    expect(season1).toHaveValue('high')
    expect(within(files).getByRole('checkbox', { name: 'Season 1' })).toBePartiallyChecked()
  })

  it('turns a folder’s controls and its files’ off while the folder’s change is on its way, and a folder’s while one of its files’ is', async () => {
    setFilePriority.mockReturnValue(new Promise(() => {}))
    getTorrentFiles.mockResolvedValue([
      { index: 1, name: 'Show/Season 1/Show.S01E01.mkv', size: 1e9, progress: 0, priority: 1 },
      { index: 0, name: 'Show/Season 1/Show.S01E02.mkv', size: 1e9, progress: 0, priority: 1 },
      { index: 2, name: 'Show/Season 2/Show.S02E01.mkv', size: 1e9, progress: 0, priority: 1 },
      { index: 3, name: 'Show/Season 2/Show.S02E02.mkv', size: 1e9, progress: 0, priority: 1 },
    ])
    const files = renderFiles()
    const box = (name: string) => within(files).getByRole('checkbox', { name })
    const season1 = await within(files).findByRole('combobox', { name: 'Priority of the selected files in Season 1' })
    await userEvent.click(within(files).getByRole('button', { name: /Season 1/ }))
    await userEvent.click(within(files).getByRole('button', { name: /Season 2/ }))

    await userEvent.click(box('Season 2'))
    expect(box('Season 2')).toBeDisabled()
    expect(box('Season 2')).toHaveAttribute('aria-busy', 'true')
    expect(box('Show.S02E02.mkv')).toBeDisabled()
    expect(box('Show.S02E02.mkv')).not.toBeChecked()
    expect(box('Season 1')).toBeEnabled()
    expect(season1).toBeEnabled()
    expect(season1).not.toHaveAttribute('aria-busy')

    // One of its two files is enough.
    await userEvent.selectOptions(within(files).getByRole('combobox', { name: 'Priority: Show.S01E01.mkv' }), 'high')
    expect(season1).toBeDisabled()
    expect(season1).toHaveAttribute('aria-busy', 'true')
    expect(box('Season 1')).toBeDisabled()
    expect(box('Show.S01E01.mkv')).toBeDisabled()
    expect(box('Show.S01E02.mkv')).toBeEnabled()
  })

  it('can’t change a folder while qBittorrent is unreachable', async () => {
    getTorrentFiles.mockResolvedValue([
      { index: 0, name: 'Show/Season 1/Show.S01E01.mkv', size: 1e9, progress: 0, priority: 1 },
      { index: 1, name: 'Show/Show.S02E01.mkv', size: 1e9, progress: 0, priority: 1 },
    ])
    const files = renderFiles(true)
    expect(await within(files).findByRole('combobox', { name: 'Priority of the selected files in Season 1' })).toBeDisabled()
    expect(within(files).getByRole('checkbox', { name: 'Season 1' })).toBeDisabled()
  })

  it('explains an empty list, as a magnet link has before its metadata arrives', async () => {
    getTorrentFiles.mockResolvedValue([])
    const files = renderFiles()
    expect(await within(files).findByText('The file list appears once the torrent’s metadata arrives from peers.')).toBeInTheDocument()
  })

  it('says when the list can’t be loaded at all', async () => {
    getTorrentFiles.mockRejectedValue(new TypeError('Failed to fetch'))
    const files = renderFiles()
    expect(await within(files).findByRole('alert', { name: saying('Couldn’t load the file list.') })).toBeInTheDocument()
    expect(within(files).queryByRole('status')).not.toBeInTheDocument()
  })

  describe('the files that aren’t ticked and are on disk', () => {
    const LIST: TorrentFile[] = [
      { index: 0, name: 'Show/E01.mkv', size: 1e9, progress: 1, priority: 1, piece_range: [0, 99] },
      { index: 1, name: 'Show/E02.mkv', size: 1e9, progress: 1, priority: 0, piece_range: [100, 199] },
      { index: 2, name: 'Show/E03.mkv', size: 1e9, progress: 0.5, priority: 0, piece_range: [200, 299] },
      { index: 3, name: 'Show/E04.mkv', size: 1e9, progress: 0, priority: 0, piece_range: [300, 399] },
    ]
    const DELETE = /^Delete \d+ files?/
    const NOT_RECHECKED = 'The files are deleted, but qBittorrent hasn’t rechecked the torrent yet.'
    const CUT_OFF = 'Deleting the files hasn’t finished. It may still be running on another device. If not, '
    beforeEach(() => void getTorrentFiles.mockResolvedValue(LIST))

    /** Opens the section for a torrent in this state, its files loaded. */
    async function open(props: Partial<TorrentFilesProps> = {}) {
      render(<TorrentFiles torrent={DUNE_TORRENT} status="paused" {...props} />, { wrapper: ToastProvider })
      await userEvent.click(screen.getByRole('button', { name: 'Files' }))
      const files = screen.getByRole('region', { name: /Files/ })
      await within(files).findByRole('checkbox', { name: 'E01.mkv' })
      return files
    }

    it('can be deleted by a button that says how many and how much, which asks first', async () => {
      const files = await open()
      await userEvent.click(within(files).getByRole('button', { name: /^Delete 2 files · 1\.50\sGB$/ }))
      const dialog = screen.getByRole('alertdialog', { name: 'Delete the files from disk?' })
      expect(planDeletion).toHaveBeenCalledExactlyOnceWith('dune', [LIST[1], LIST[2]], expect.anything())
      expect(dialog).toBeInTheDocument()
    })

    it('are counted as they’re ticked, and the button waits for a change on its way', async () => {
      let take = () => {}
      setFilePriority.mockReturnValue(new Promise((resolve) => (take = () => resolve())))
      const files = await open()
      await userEvent.click(within(files).getByRole('checkbox', { name: 'E03.mkv' }))
      expect(within(files).getByRole('button', { name: /^Delete 1 file · 1\.00\sGB$/ })).toBeDisabled()
      await act(async () => take())
      expect(within(files).getByRole('button', { name: /^Delete 1 file · 1\.00\sGB$/ })).toBeEnabled()
    })

    it('have no button when there are none', async () => {
      getTorrentFiles.mockResolvedValue([LIST[0], LIST[3]])
      expect(within(await open()).queryByRole('button', { name: DELETE })).not.toBeInTheDocument()
    })

    it('have no button while the torrent’s files are being checked', async () => {
      expect(within(await open({ status: 'checking' })).queryByRole('button', { name: DELETE })).not.toBeInTheDocument()
    })

    it('can’t be deleted while qBittorrent is unreachable', async () => {
      expect(within(await open({ disabled: true })).getByRole('button', { name: DELETE })).toBeDisabled()
    })

    it('hold the list still once deleted until the recheck, which can be asked for here', async () => {
      const files = await open({ torrent: { ...DUNE_TORRENT, tags: `mine, ${RECHECK_TAG}` } })
      expect(within(files).getByRole('checkbox', { name: 'E02.mkv' })).toBeDisabled()
      expect(within(files).getByRole('combobox', { name: 'Priority: E01.mkv' })).toBeDisabled()
      expect(within(files).queryByRole('button', { name: DELETE })).not.toBeInTheDocument()
      expect(within(files).queryByText(/hasn’t finished/)).not.toBeInTheDocument()
      expect(within(files).getByText(NOT_RECHECKED)).toBeInTheDocument()

      recheckDeleted.mockReturnValue(new Promise(() => {}))
      await userEvent.click(within(files).getByRole('button', { name: 'Force recheck' }))
      expect(recheckDeleted).toHaveBeenCalledExactlyOnceWith('dune')
      expect(within(files).getByRole('button', { name: 'Force recheck' })).toBeDisabled()
    })

    it.each(['checkingDL', 'moving'] as const)('offer no recheck while qBittorrent reads or moves the files (%s)', async (state) => {
      const files = await open({ torrent: { ...DUNE_TORRENT, tags: RECHECK_TAG, state }, status: 'checking' })
      expect(within(files).queryByText(NOT_RECHECKED)).not.toBeInTheDocument()
      expect(within(files).getByRole('checkbox', { name: 'E02.mkv' })).toBeDisabled()
    })

    it('can’t have the recheck asked for while qBittorrent is unreachable', async () => {
      const files = await open({ torrent: { ...DUNE_TORRENT, tags: RECHECK_TAG }, disabled: true })
      expect(within(files).getByRole('button', { name: 'Force recheck' })).toBeDisabled()
    })

    it('say a deletion that was cut off, which can be done again or canceled', async () => {
      const files = await open({ torrent: { ...DUNE_TORRENT, tags: RECHECK_TAG }, interrupted: true })
      expect(within(files).getByText(`${CUT_OFF}delete the files again or cancel the deletion.`)).toBeInTheDocument()
      expect(within(files).queryByText(NOT_RECHECKED)).not.toBeInTheDocument()
      expect(within(files).getByRole('checkbox', { name: 'E02.mkv' })).toBeEnabled()
      expect(within(files).getByRole('button', { name: DELETE })).toBeEnabled()

      cancelDeletion.mockReturnValue(new Promise(() => {}))
      await userEvent.click(within(files).getByRole('button', { name: 'Cancel the deletion' }))
      expect(cancelDeletion).toHaveBeenCalledExactlyOnceWith('dune')
      expect(within(files).getByRole('button', { name: 'Cancel the deletion' })).toBeDisabled()
      expect(within(files).getByRole('button', { name: DELETE })).toBeDisabled()
    })

    it('don’t take a temporary torrent still in the last answer for a cut-off deletion once the recheck began', async () => {
      const files = await open({ torrent: { ...DUNE_TORRENT, tags: RECHECK_TAG, state: 'checkingDL' }, status: 'checking', interrupted: true })
      expect(within(files).queryByText(/hasn’t finished/)).not.toBeInTheDocument()
      expect(within(files).queryByText(NOT_RECHECKED)).not.toBeInTheDocument()
      expect(within(files).getByRole('checkbox', { name: 'E02.mkv' })).toBeDisabled()
    })

    it('say a cut-off deletion while the torrent is moved, which isn’t the recheck', async () => {
      const files = await open({ torrent: { ...DUNE_TORRENT, tags: RECHECK_TAG, state: 'moving' }, status: 'checking', interrupted: true })
      expect(within(files).getByText(/^Deleting the files hasn’t finished\./)).toBeInTheDocument()
      expect(within(files).queryByText(NOT_RECHECKED)).not.toBeInTheDocument()
      expect(within(files).queryByRole('button', { name: DELETE })).not.toBeInTheDocument()
    })

    it('say a cut-off deletion that can only be canceled when none is left to delete', async () => {
      getTorrentFiles.mockResolvedValue([LIST[0], LIST[3]])
      const files = await open({ torrent: { ...DUNE_TORRENT, tags: RECHECK_TAG }, interrupted: true })
      expect(within(files).getByText(`${CUT_OFF}cancel the deletion.`)).toBeInTheDocument()
      expect(within(files).queryByRole('button', { name: DELETE })).not.toBeInTheDocument()
      expect(within(files).getByRole('button', { name: 'Cancel the deletion' })).toBeEnabled()
    })

    it('can’t have their cut-off deletion canceled while qBittorrent is unreachable', async () => {
      const files = await open({ interrupted: true, disabled: true })
      expect(within(files).getByRole('button', { name: 'Cancel the deletion' })).toBeDisabled()
    })

    it('hold the list still while they’re being deleted from here, saying neither that it was cut off nor that it wasn’t rechecked', async () => {
      const found = [LIST[1], LIST[2]]
      planDeletion.mockResolvedValue({ files: found, bytes: 1.5e9, left: [], shared: [], toTrash: false, neighborsMove: false, folder: '/downloads/', paths: found.map((file) => file.name), contentPath: '/downloads/Show', leftovers: [] })
      deleteUnselected.mockReturnValue(new Promise(() => {}))
      const props = { torrent: DUNE_TORRENT, status: 'downloading' as const }
      const { rerender } = render(<TorrentFiles {...props} />, { wrapper: ToastProvider })
      await userEvent.click(screen.getByRole('button', { name: 'Files' }))
      const files = screen.getByRole('region', { name: /Files/ })
      await userEvent.click(await within(files).findByRole('button', { name: DELETE }))
      await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
      const quiet = () => {
        expect(within(files).queryByText(/hasn’t finished/)).not.toBeInTheDocument()
        expect(within(files).queryByText(NOT_RECHECKED)).not.toBeInTheDocument()
        expect(within(files).getByRole('checkbox', { name: 'E02.mkv' })).toBeDisabled()
        expect(within(files).getByRole('button', { name: DELETE })).toHaveAttribute('aria-busy', 'true')
      }
      quiet()
      // The temporary torrent, once listed, is what a deletion cut off leaves too, and so is the mark.
      const marked = { ...DUNE_TORRENT, tags: RECHECK_TAG }
      rerender(<TorrentFiles {...props} torrent={marked} interrupted />)
      quiet()
      rerender(<TorrentFiles {...props} torrent={marked} />)
      quiet()
    })
  })
})
