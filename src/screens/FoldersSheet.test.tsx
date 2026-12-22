import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { Folders } from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import * as settings from '../settings/settings'
import { FoldersSheet } from './FoldersSheet'
import { namesTheFailedLink } from '../test/failedLinks'
import { held } from '../test/held'
import { findToastOnPage, saying } from '../test/render'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  getFolders: vi.fn(),
  prepareFolder: vi.fn(),
  setDefaultSavePath: vi.fn(),
  setCategoryFolder: vi.fn(),
  setAutoTmm: vi.fn(),
  setIncompleteApart: vi.fn(),
  setIncompleteFolder: vi.fn(),
  createCategory: vi.fn(),
  removeCategories: vi.fn(),
}))

vi.mock('../settings/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof settings>()),
  forgetCategoryDefaults: vi.fn(),
}))

const getFolders = vi.mocked(api.getFolders)
const prepareFolder = vi.mocked(api.prepareFolder)
const setDefaultSavePath = vi.mocked(api.setDefaultSavePath)
const setCategoryFolder = vi.mocked(api.setCategoryFolder)
const setAutoTmm = vi.mocked(api.setAutoTmm)
const setIncompleteApart = vi.mocked(api.setIncompleteApart)
const setIncompleteFolder = vi.mocked(api.setIncompleteFolder)
const createCategory = vi.mocked(api.createCategory)
const removeCategories = vi.mocked(api.removeCategories)
const forgetCategoryDefaults = vi.mocked(settings.forgetCategoryDefaults)

const MOVIES = { name: 'Movies', savePath: '/media/movies', download_path: '/downloads/incomplete' }
const TV = { name: 'TV', savePath: '' }
const FOLDERS: Folders = {
  defaultPath: '/downloads',
  categories: [MOVIES, TV],
  categoryPaths: true,
  subcategories: true,
  relocateOnCategoryChange: true,
  downloadPath: false,
  relocateOnDefaultPathChange: false,
  relocateOnCategoryPathChange: false,
  autoTmm: true,
  categoryPathsInManualMode: false,
  subcategoryTree: true,
  incompleteFolder: '/downloads/temp',
}

/** Settings' row and the sheet it opens. */
function Harness({ onCategoriesChanged }: { onCategoriesChanged?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Folders
      </button>
      <FoldersSheet open={open} onClose={() => setOpen(false)} onCategoriesChanged={onCategoriesChanged} />
    </>
  )
}

/** Settings with the sheet open, left without closing it (the browser's Back on desktop), and opened again. */
function Leaving() {
  const [here, setHere] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setHere(!here)}>
        {here ? 'Leave' : 'Come back'}
      </button>
      {here && <FoldersSheet open onClose={() => {}} />}
    </>
  )
}

async function openSheet(onCategoriesChanged?: () => void) {
  render(<Harness onCategoriesChanged={onCategoriesChanged} />, { wrapper: ToastProvider })
  await userEvent.click(screen.getByRole('button', { name: 'Folders' }))
  return screen.getByRole('dialog', { name: 'qBittorrent folders' })
}

async function edit(sheet: HTMLElement, row: RegExp) {
  await userEvent.click(await within(sheet).findByRole('button', { name: row }))
  return within(sheet).getByRole('textbox', { name: 'Folder' })
}

async function type(field: HTMLElement, folder: string) {
  await userEvent.clear(field)
  await userEvent.type(field, folder)
}

beforeEach(() => {
  vi.resetAllMocks()
  getFolders.mockResolvedValue(FOLDERS)
  prepareFolder.mockResolvedValue()
  setDefaultSavePath.mockResolvedValue()
  setCategoryFolder.mockResolvedValue()
  setAutoTmm.mockResolvedValue()
  setIncompleteApart.mockResolvedValue()
  setIncompleteFolder.mockResolvedValue()
  createCategory.mockResolvedValue()
  removeCategories.mockResolvedValue()
  forgetCategoryDefaults.mockResolvedValue(undefined)
})

describe('FoldersSheet', () => {
  it('asks for the folders only when it opens, and lists the default one and each category’s, as qBittorrent places them', async () => {
    render(<Harness />, { wrapper: ToastProvider })
    expect(getFolders).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Folders' }))
    const sheet = screen.getByRole('dialog', { name: 'qBittorrent folders' })

    const rows = await within(sheet).findAllByRole('button', { name: /^(Default folder|Movies|TV)/ })
    expect(rows.map((row) => row.textContent)).toEqual(['Default folder/downloads', 'Movies/media/movies', 'TV/downloads/TV'])
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says it’s loading until the folders come', async () => {
    const answer = held<Folders>()
    getFolders.mockReturnValue(answer.promise)
    const sheet = await openSheet()
    expect(within(sheet).getByRole('status', { name: 'Loading folders' })).toBeInTheDocument()

    answer.resolve(FOLDERS)
    expect(await within(sheet).findByRole('button', { name: /^Default folder/ })).toBeInTheDocument()
    expect(within(sheet).queryByRole('status', { name: 'Loading folders' })).not.toBeInTheDocument()
  })

  it('says when qBittorrent didn’t send its folders, and asks again on Try again', async () => {
    getFolders.mockRejectedValueOnce(new api.QbittorrentError('qBittorrent responded 500', 500))
    const sheet = await openSheet()

    expect(await within(sheet).findByRole('alert', { name: saying('qBittorrent didn’t send its folders. Try again.') })).toBeInTheDocument()
    expect(within(sheet).queryByRole('status', { name: 'Loading folders' })).not.toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Try again' }))
    expect(await within(sheet).findByRole('button', { name: /^Default folder/ })).toBeInTheDocument()
  })

  it('has qBittorrent create the default folder, then saves it, and shows the folders again as they are now', async () => {
    const sheet = await openSheet()
    const field = await edit(sheet, /^Default folder/)
    expect(field).toHaveValue('/downloads')
    // The incomplete folder's note is its own.
    expect(within(sheet).queryByText(/^A media server mustn’t/)).not.toBeInTheDocument()
    // A path is machine text: no autocorrect (iOS Safari's, #494) or spell check.
    expect(field).toHaveAttribute('autocorrect', 'off')
    expect(field).toHaveAttribute('spellcheck', 'false')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()

    getFolders.mockResolvedValue({ ...FOLDERS, defaultPath: '/media/downloads' })
    await type(field, '/media/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(prepareFolder).toHaveBeenCalledWith('/media/downloads')
    expect(setDefaultSavePath).toHaveBeenCalledWith('/media/downloads')
    expect(prepareFolder.mock.invocationCallOrder[0]).toBeLessThan(setDefaultSavePath.mock.invocationCallOrder[0])
    expect(setCategoryFolder).not.toHaveBeenCalled()
    expect(await screen.findByRole('status', { name: saying('Folder saved') })).toBeInTheDocument()
    expect(await within(sheet).findByRole('button', { name: 'Default folder/media/downloads' })).toBeInTheDocument()
    expect(getFolders).toHaveBeenCalledTimes(2)
  })

  it('saves nothing but a full path', async () => {
    const sheet = await openSheet()
    const field = await edit(sheet, /^Default folder/)
    // A path, not words: no spelling marks.
    expect(field).toHaveAttribute('spellcheck', 'false')

    await type(field, 'media/downloads')
    expect(within(sheet).getByText(/Type the full path/)).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()

    // Spaces around a full path are no part of it.
    await type(field, ' /media/downloads ')
    expect(within(sheet).queryByText(/Type the full path/)).not.toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(prepareFolder).toHaveBeenCalledWith('/media/downloads')
    expect(setDefaultSavePath).toHaveBeenCalledWith('/media/downloads')
  })

  it('keeps the page where it is when the folder is sent with Enter', async () => {
    const sheet = await openSheet()
    await type(await edit(sheet, /^Default folder/), '/media/downloads')
    const submit = createEvent.submit(within(sheet).getByRole('textbox', { name: 'Folder' }).closest('form')!)
    fireEvent(within(sheet).getByRole('textbox', { name: 'Folder' }).closest('form')!, submit)

    expect(submit.defaultPrevented).toBe(true)
    expect(prepareFolder).toHaveBeenCalledWith('/media/downloads')
  })

  it('holds the folder while it’s sent', async () => {
    prepareFolder.mockReturnValue(new Promise(() => {}))
    const sheet = await openSheet()
    const field = await edit(sheet, /^Movies/)
    await type(field, '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(field).toHaveAttribute('readonly')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(within(sheet).getByRole('button', { name: 'Use the default' })).toBeDisabled()
    expect(within(sheet).getByRole('button', { name: '/downloads' })).toBeDisabled()
    expect(within(sheet).getByRole('button', { name: 'Save' })).toHaveAttribute('aria-busy', 'true')
    expect(within(sheet).getByRole('button', { name: 'Delete category' })).not.toHaveAttribute('aria-busy')
    expect(within(sheet).getByRole('button', { name: 'Delete category' })).toBeDisabled()
  })

  it('offers the folders qBittorrent knows', async () => {
    const sheet = await openSheet()
    const field = await edit(sheet, /^Default folder/)

    expect(within(sheet).getByRole('button', { name: '/downloads' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(within(sheet).getByRole('button', { name: '/media/movies' }))
    expect(field).toHaveValue('/media/movies')
    expect(within(sheet).getByRole('button', { name: '/media/movies' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(sheet).getByRole('button', { name: '/downloads' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('says in the sheet when qBittorrent can’t create the folder, saves nothing, and takes the failure back on another try', async () => {
    prepareFolder.mockRejectedValueOnce(new api.QbittorrentError('qBittorrent responded 409', 409))
    const sheet = await openSheet()
    await type(await edit(sheet, /^Default folder/), '/root/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(await within(sheet).findByRole('alert', { name: saying('qBittorrent couldn’t create that folder.') })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying('qBittorrent couldn’t create that folder.') })).not.toBeInTheDocument()
    expect(setDefaultSavePath).not.toHaveBeenCalled()
    expect(within(sheet).getByRole('textbox', { name: 'Folder' })).toHaveValue('/root/downloads')

    prepareFolder.mockReturnValue(new Promise(() => {}))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    // A category's step only says a category is gone.
    ['the default folder', /^Default folder/, setDefaultSavePath, 404],
    ['a category’s folder', /^Movies/, setCategoryFolder, 500],
  ])('says when qBittorrent didn’t take %s, and asks for nothing more on Back', async (_, row, call, status) => {
    call.mockRejectedValue(new api.QbittorrentError(`qBittorrent responded ${status}`, status))
    const sheet = await openSheet()
    await type(await edit(sheet, row), '/media/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(await within(sheet).findByRole('alert', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    // Free to try again.
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeEnabled()
    expect(within(sheet).getByRole('textbox', { name: 'Folder' })).not.toHaveAttribute('readonly')

    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await edit(sheet, row)
    // The failure was that time's.
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
    expect(getFolders).toHaveBeenCalledTimes(1)
  })

  it('says a failure in a toast once the sheet has closed', async () => {
    const save = held()
    prepareFolder.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await type(await edit(sheet, /^Default folder/), '/root/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))

    save.reject(new api.QbittorrentError('qBittorrent responded 409', 409))
    expect(await findToastOnPage('qBittorrent couldn’t create /root/downloads.')).toBeInTheDocument()
  })

  it('leaves another folder shown alone when a save settles after its form, and shows the list as it is now once back', async () => {
    const save = held()
    setCategoryFolder.mockReturnValueOnce(save.promise)
    const sheet = await openSheet()
    await type(await edit(sheet, /^Movies/), '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    const field = await edit(sheet, /^TV/)
    await type(field, '/media/shows')

    getFolders.mockResolvedValue({ ...FOLDERS, categories: [{ ...MOVIES, savePath: '/media/films' }, TV] })
    save.resolve()
    expect(await screen.findByRole('status', { name: saying('Folder saved') })).toBeInTheDocument()
    expect(within(sheet).getByRole('heading', { name: 'TV' })).toBeInTheDocument()
    expect(field).toHaveValue('/media/shows')
    expect(getFolders).toHaveBeenCalledTimes(1)

    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(await within(sheet).findByRole('button', { name: 'Movies/media/films' })).toBeInTheDocument()
    expect(getFolders).toHaveBeenCalledTimes(2)
    // Once.
    await edit(sheet, /^TV/)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(getFolders).toHaveBeenCalledTimes(2)
  })

  it('shows the list as it is now once, when a folder saved there follows a save settled elsewhere', async () => {
    const save = held()
    setCategoryFolder.mockReturnValueOnce(save.promise)
    const sheet = await openSheet()
    await type(await edit(sheet, /^Movies/), '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await type(await edit(sheet, /^TV/), '/media/shows')
    await act(async () => save.resolve())

    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await within(sheet).findByRole('button', { name: /^Default folder/ })).toBeInTheDocument()
    expect(getFolders).toHaveBeenCalledTimes(2)
    await edit(sheet, /^TV/)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(getFolders).toHaveBeenCalledTimes(2)
  })

  it('shows the list as it is now when a save settles there', async () => {
    const save = held()
    setDefaultSavePath.mockReturnValueOnce(save.promise)
    const sheet = await openSheet()
    await type(await edit(sheet, /^Default folder/), '/media/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))

    getFolders.mockResolvedValue({ ...FOLDERS, defaultPath: '/media/downloads' })
    save.resolve()
    expect(await within(sheet).findByRole('button', { name: 'Default folder/media/downloads' })).toBeInTheDocument()
  })

  it('keeps a folder busy with what’s sent when it’s opened again before its save settles', async () => {
    prepareFolder.mockReturnValue(new Promise(() => {}))
    const sheet = await openSheet()
    await type(await edit(sheet, /^Movies/), '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))

    expect(getFolders).toHaveBeenCalledTimes(1)
    const field = await edit(sheet, /^Movies/)
    expect(field).toHaveValue('/media/films')
    expect(field).toHaveAttribute('readonly')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(within(sheet).getByRole('button', { name: 'Use the default' })).toBeDisabled()
    expect(prepareFolder).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['before 5.2', 409],
    ['from 5.2', 404],
  ])('says when qBittorrent no longer has the category (%s), and shows the list as it is now once back', async (_, status) => {
    setCategoryFolder.mockRejectedValue(new api.QbittorrentError(`qBittorrent responded ${status}`, status))
    const sheet = await openSheet()
    await type(await edit(sheet, /^Movies/), '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(
      await within(sheet).findByRole('alert', { name: saying('qBittorrent no longer has this category. Go back to see the ones it has.') }),
    ).toBeInTheDocument()
    expect(prepareFolder).toHaveBeenCalledWith('/media/films')

    getFolders.mockResolvedValue({ ...FOLDERS, categories: [TV] })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(await within(sheet).findByRole('button', { name: 'TV/downloads/TV' })).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: /^Movies/ })).not.toBeInTheDocument()
  })

  it('asks for the folders once each time it opens, whatever a save settled while it was elsewhere', async () => {
    const save = held()
    const later = held()
    setCategoryFolder.mockReturnValueOnce(save.promise)
    setCategoryFolder.mockReturnValueOnce(later.promise)
    const sheet = await openSheet()
    // Settled while another folder is shown, then closed: the next opening's load is the one.
    await type(await edit(sheet, /^Movies/), '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await edit(sheet, /^TV/)
    save.resolve()
    expect(await screen.findByRole('status', { name: saying('Folder saved') })).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', { name: 'Folders' }))
    await edit(screen.getByRole('dialog', { name: 'qBittorrent folders' }), /^TV/)
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(getFolders).toHaveBeenCalledTimes(2)

    // Settled while closed: the same.
    await type(await edit(screen.getByRole('dialog', { name: 'qBittorrent folders' }), /^Movies/), '/media/other')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await act(async () => later.resolve())
    await userEvent.click(screen.getByRole('button', { name: 'Folders' }))
    await edit(screen.getByRole('dialog', { name: 'qBittorrent folders' }), /^TV/)
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(getFolders).toHaveBeenCalledTimes(3)
  })

  it('says a failure in a toast once Settings has gone with the sheet open', async () => {
    const save = held()
    prepareFolder.mockReturnValue(save.promise)
    render(<Leaving />, { wrapper: ToastProvider })
    const sheet = screen.getByRole('dialog', { name: 'qBittorrent folders' })
    await type(await edit(sheet, /^Default folder/), '/root/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(screen.getByRole('button', { name: 'Leave', hidden: true }))
    expect(screen.queryByRole('dialog', { name: 'qBittorrent folders' })).not.toBeInTheDocument()

    save.reject(new api.QbittorrentError('qBittorrent responded 409', 409))
    expect(await findToastOnPage('qBittorrent couldn’t create /root/downloads.')).toBeInTheDocument()
  })

  it('shows a folder’s save from Settings left in the sheet opened again, busy with what’s sent, and goes back to the list once it’s saved', async () => {
    const save = held()
    setCategoryFolder.mockReturnValueOnce(save.promise)
    render(<Leaving />, { wrapper: ToastProvider })
    await type(await edit(screen.getByRole('dialog', { name: 'qBittorrent folders' }), /^Movies/), '/media/films')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await userEvent.click(screen.getByRole('button', { name: 'Leave', hidden: true }))
    await userEvent.click(screen.getByRole('button', { name: 'Come back' }))

    const sheet = screen.getByRole('dialog', { name: 'qBittorrent folders' })
    const field = await edit(sheet, /^Movies/)
    expect(field).toHaveValue('/media/films')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [{ ...MOVIES, savePath: '/media/films' }, TV] })
    await act(async () => save.resolve())
    expect(await within(sheet).findByRole('button', { name: 'Movies/media/films' })).toBeInTheDocument()
    expect(setCategoryFolder).toHaveBeenCalledTimes(1)
  })

  it('says a folder’s failure from Settings left in the sheet opened again on that folder, with no toast', async () => {
    const save = held()
    prepareFolder.mockReturnValueOnce(save.promise)
    render(<Leaving />, { wrapper: ToastProvider })
    await type(await edit(screen.getByRole('dialog', { name: 'qBittorrent folders' }), /^Default folder/), '/root/downloads')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await userEvent.click(screen.getByRole('button', { name: 'Leave', hidden: true }))
    await userEvent.click(screen.getByRole('button', { name: 'Come back' }))

    const sheet = screen.getByRole('dialog', { name: 'qBittorrent folders' })
    await edit(sheet, /^Default folder/)
    await act(async () => save.reject(new api.QbittorrentError('qBittorrent responded 409', 409)))
    expect(await within(sheet).findByRole('alert', { name: saying('qBittorrent couldn’t create that folder.') })).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it.each([
    ['the folder it couldn’t create', prepareFolder, 409, 'qBittorrent couldn’t create /media/films.'],
    ['the category it no longer has', setCategoryFolder, 404, 'qBittorrent no longer has the category Movies.'],
  ])('names %s in the toast when another folder is shown', async (_, call, status, says) => {
    const save = held()
    call.mockReturnValueOnce(save.promise)
    const sheet = await openSheet()
    await type(await edit(sheet, /^Movies/), '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await edit(sheet, /^TV/)

    save.reject(new api.QbittorrentError(`qBittorrent responded ${status}`, status))
    expect(await screen.findByRole('status', { name: saying(says) })).toBeInTheDocument()
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says a failure its form shows only there, not in a toast too', async () => {
    prepareFolder.mockRejectedValueOnce(new api.QbittorrentError('qBittorrent responded 409', 409))
    const sheet = await openSheet()
    await type(await edit(sheet, /^Default folder/), '/root/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(await within(sheet).findByRole('alert', { name: saying('qBittorrent couldn’t create that folder.') })).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows the list as it is now once back, when a category went while another folder was shown', async () => {
    const save = held()
    setCategoryFolder.mockReturnValueOnce(save.promise)
    const sheet = await openSheet()
    await type(await edit(sheet, /^Movies/), '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await edit(sheet, /^TV/)

    getFolders.mockResolvedValue({ ...FOLDERS, categories: [TV] })
    save.reject(new api.QbittorrentError('qBittorrent responded 404', 404))
    expect(await screen.findByRole('status', { name: saying('qBittorrent no longer has the category Movies.') })).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(await within(sheet).findByRole('button', { name: 'TV/downloads/TV' })).toBeInTheDocument()
    expect(getFolders).toHaveBeenCalledTimes(2)
  })

  it('sends a folder once when its form is submitted again while the save is on its way', async () => {
    prepareFolder.mockReturnValue(new Promise(() => {}))
    const sheet = await openSheet()
    await type(await edit(sheet, /^Default folder/), '/media/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    // Enter in the field submits the form, whatever its button.
    fireEvent.submit(within(sheet).getByRole('textbox', { name: 'Folder' }).closest('form')!)
    await act(async () => {})

    expect(prepareFolder).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('says qBittorrent’s own failure in a toast when another folder is shown', async () => {
    const save = held()
    setCategoryFolder.mockReturnValueOnce(save.promise)
    const sheet = await openSheet()
    await type(await edit(sheet, /^Movies/), '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await edit(sheet, /^TV/)

    save.reject(new api.QbittorrentError('qBittorrent responded 500', 500))
    expect(await screen.findByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    // Nothing gone: Back asks for nothing.
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(getFolders).toHaveBeenCalledTimes(1)
  })

  it('opens on the list again after it was closed on a folder', async () => {
    const sheet = await openSheet()
    await edit(sheet, /^Movies/)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', { name: 'Folders' }))

    expect(await screen.findByRole('dialog', { name: 'qBittorrent folders' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Folder' })).not.toBeInTheDocument()
  })

  it('names a subcategory’s default folder under its parent’s own', async () => {
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [MOVIES, { name: 'Movies/4K', savePath: '/media/4k' }] })
    const sheet = await openSheet()
    await edit(sheet, /^Movies\/4K/)
    expect(within(sheet).getByText('Without a folder of its own, the category keeps its torrents in /media/movies/4K.')).toBeInTheDocument()
  })

  it('sets a category’s folder, with the category as qBittorrent sent it', async () => {
    const sheet = await openSheet()
    const field = await edit(sheet, /^Movies/)
    expect(within(sheet).getByRole('heading', { name: 'Movies' })).toBeInTheDocument()
    expect(field).toHaveValue('/media/movies')

    await type(field, '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(prepareFolder).toHaveBeenCalledWith('/media/films')
    expect(setCategoryFolder).toHaveBeenCalledWith(MOVIES, '/media/films')
    expect(setDefaultSavePath).not.toHaveBeenCalled()
  })

  it('puts a category back in the default folder without making a folder, and says where that is', async () => {
    const sheet = await openSheet()
    await edit(sheet, /^Movies/)
    expect(within(sheet).getByText('Without a folder of its own, the category keeps its torrents in /downloads/Movies.')).toBeInTheDocument()

    await userEvent.click(within(sheet).getByRole('button', { name: 'Use the default' }))
    expect(setCategoryFolder).toHaveBeenCalledWith(MOVIES, '')
    expect(prepareFolder).not.toHaveBeenCalled()
  })

  it('offers the default only to a category with a folder of its own', async () => {
    const sheet = await openSheet()
    await edit(sheet, /^TV/)
    expect(within(sheet).getByRole('button', { name: 'Use the default' })).toBeDisabled()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await edit(sheet, /^Default folder/)
    expect(within(sheet).queryByRole('button', { name: 'Use the default' })).not.toBeInTheDocument()
  })

  it.each([
    [/^Default folder/, { relocateOnDefaultPathChange: true }, 'move the files'],
    [/^Default folder/, { relocateOnCategoryPathChange: true }, 'switch torrents'],
    [/^Movies/, { relocateOnCategoryPathChange: true }, 'move the files'],
    [/^Movies/, { relocateOnDefaultPathChange: true }, 'switch torrents'],
  ])('says what happens to the torrents in %s as qBittorrent’s settings say (%o)', async (row, settings, says) => {
    getFolders.mockResolvedValue({ ...FOLDERS, ...settings })
    const sheet = await openSheet()
    await edit(sheet, row)
    expect(within(sheet).getByText(new RegExp(`^qBittorrent will ${says}`))).toBeInTheDocument()
    expect(within(sheet).getByText('If the folder isn’t there, qBittorrent creates it.')).toBeInTheDocument()
  })
})

describe('FoldersSheet’s automatic management', () => {
  const OFF: Folders = { ...FOLDERS, autoTmm: false, categoryPaths: false }
  const PLAIN = 'For new downloads: those already added stay where they are.'
  const UNUSED = 'Categories’ folders aren’t used now: new downloads go to the default folder.'
  const autoTmmSwitch = (sheet: HTMLElement) => within(sheet).findByRole('switch', { name: 'Save to the category’s folder' })

  it('shows qBittorrent’s setting with what it changes', async () => {
    const sheet = await openSheet()
    const toggle = await autoTmmSwitch(sheet)
    expect(toggle).toBeChecked()
    expect(toggle).toHaveAccessibleDescription(PLAIN)
    // Its label shows beside it, not only to a screen reader.
    expect(within(sheet).getByText('Save to the category’s folder')).toBeInTheDocument()
  })

  it('says the categories’ folders aren’t used while it’s off, and the plain hint once it’s turned on', async () => {
    getFolders.mockResolvedValue(OFF)
    const sheet = await openSheet()
    const toggle = await autoTmmSwitch(sheet)
    expect(toggle).not.toBeChecked()
    expect(toggle).toHaveAccessibleDescription(UNUSED)

    await userEvent.click(toggle)
    expect(setAutoTmm).toHaveBeenCalledWith(true)
    expect(await autoTmmSwitch(sheet)).toBeChecked()
    expect(await autoTmmSwitch(sheet)).toHaveAccessibleDescription(PLAIN)
    // The list stays as it is: nothing is asked again, and nothing is said.
    expect(getFolders).toHaveBeenCalledTimes(1)
    await act(async () => {})
    expect(screen.queryByRole('status', { name: saying(/Try again/) })).not.toBeInTheDocument()
  })

  it('shows what qBittorrent says once the folders load again after a change', async () => {
    // Each load answers anew, as qBittorrent does.
    getFolders.mockImplementation(async () => ({ ...OFF }))
    const sheet = await openSheet()
    await userEvent.click(await autoTmmSwitch(sheet))
    expect(await autoTmmSwitch(sheet)).toBeChecked()

    // Turned off meanwhile elsewhere; a folder's save loads the list again.
    await type(await edit(sheet, /^Default folder/), '/media/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await autoTmmSwitch(sheet)).not.toBeChecked()
    expect(getFolders).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['without categories', { ...OFF, categories: [] }],
    ['while qBittorrent uses category folders in manual mode', { ...OFF, categoryPaths: true, categoryPathsInManualMode: true }],
  ])('gives the plain hint while it’s off %s', async (_, folders) => {
    getFolders.mockResolvedValue(folders)
    const sheet = await openSheet()
    expect(await autoTmmSwitch(sheet)).not.toBeChecked()
    expect(await autoTmmSwitch(sheet)).toHaveAccessibleDescription(PLAIN)
  })

  it('turns it off, saying the folders aren’t used then', async () => {
    const sheet = await openSheet()
    await userEvent.click(await autoTmmSwitch(sheet))
    expect(setAutoTmm).toHaveBeenCalledWith(false)
    expect(await autoTmmSwitch(sheet)).not.toBeChecked()
    expect(await autoTmmSwitch(sheet)).toHaveAccessibleDescription(UNUSED)
  })

  it('shows the value sent, and takes nothing more, while qBittorrent hasn’t answered, also when opened again', async () => {
    const answer = held<void>()
    setAutoTmm.mockReturnValue(answer.promise)
    render(<Leaving />, { wrapper: ToastProvider })
    let sheet = screen.getByRole('dialog', { name: 'qBittorrent folders' })
    await userEvent.click(await autoTmmSwitch(sheet))
    expect(await autoTmmSwitch(sheet)).not.toBeChecked()
    expect(await autoTmmSwitch(sheet)).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Leave' }))
    await userEvent.click(screen.getByRole('button', { name: 'Come back' }))
    sheet = screen.getByRole('dialog', { name: 'qBittorrent folders' })
    expect(await autoTmmSwitch(sheet)).not.toBeChecked()
    expect(await autoTmmSwitch(sheet)).toBeDisabled()
    expect(setAutoTmm).toHaveBeenCalledTimes(1)

    await act(async () => answer.resolve())
    expect(await autoTmmSwitch(sheet)).toBeEnabled()
    expect(await autoTmmSwitch(sheet)).not.toBeChecked()
  })

  it('shows nothing from before when opened again after a change settled while it was closed, until qBittorrent answers', async () => {
    getFolders.mockResolvedValueOnce({ ...FOLDERS })
    const save = held<void>()
    setAutoTmm.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await userEvent.click(await autoTmmSwitch(sheet))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await act(async () => save.resolve())

    const answer = held<Folders>()
    getFolders.mockReturnValue(answer.promise)
    await userEvent.click(screen.getByRole('button', { name: 'Folders' }))
    expect(within(sheet).queryByRole('switch')).not.toBeInTheDocument()
    expect(within(sheet).getByRole('status', { name: 'Loading folders' })).toBeInTheDocument()

    await act(async () => answer.resolve(OFF))
    expect(await autoTmmSwitch(sheet)).not.toBeChecked()
  })

  it('asks for the folders again when a change settles while they load', async () => {
    const save = held<void>()
    setAutoTmm.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await userEvent.click(await autoTmmSwitch(sheet))
    // A folder's save loads the list again; the change settles while it loads, from before it maybe.
    const reload = held<Folders>()
    getFolders.mockReturnValueOnce(reload.promise)
    getFolders.mockResolvedValue(OFF)
    await type(await edit(sheet, /^Default folder/), '/media/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await act(async () => save.resolve())
    await act(async () => reload.resolve({ ...FOLDERS }))
    expect(getFolders).toHaveBeenCalledTimes(3)
    expect(await autoTmmSwitch(sheet)).not.toBeChecked()
  })

  it('puts back what qBittorrent has when it didn’t take the change, and says so', async () => {
    setAutoTmm.mockRejectedValue(new api.QbittorrentError('qBittorrent responded 500', 500))
    const sheet = await openSheet()
    await userEvent.click(await autoTmmSwitch(sheet))
    expect(await screen.findByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    expect(await autoTmmSwitch(sheet)).toBeChecked()
    expect(await autoTmmSwitch(sheet)).toBeEnabled()
  })
})

describe('FoldersSheet’s incomplete downloads', () => {
  const APART: Folders = { ...FOLDERS, downloadPath: true, incompleteFolder: '/downloads/temp' }
  const HINT =
    'On, a media server sees only finished files: each moves once complete, copied if it goes to another disk. Off, files are written where they stay.'
  const apartSwitch = (sheet: HTMLElement) => within(sheet).findByRole('switch', { name: 'Keep incomplete downloads apart' })
  const row = (sheet: HTMLElement) => within(sheet).queryByRole('button', { name: /^Incomplete downloads/ })

  it('shows qBittorrent’s setting with what each way gives, and no folder for them while it’s off', async () => {
    const sheet = await openSheet()
    const toggle = await apartSwitch(sheet)
    expect(toggle).not.toBeChecked()
    expect(toggle).toHaveAccessibleDescription(HINT)
    expect(within(sheet).getByText('Keep incomplete downloads apart')).toBeInTheDocument()
    expect(row(sheet)).not.toBeInTheDocument()
  })

  it('lists their folder after the default one while it’s on', async () => {
    getFolders.mockResolvedValue(APART)
    const sheet = await openSheet()
    expect(await apartSwitch(sheet)).toBeChecked()
    const rows = within(sheet).getAllByRole('button', { name: /^(Default folder|Incomplete downloads)/ })
    expect(rows.map((one) => one.textContent)).toEqual(['Default folder/downloads', 'Incomplete downloads/downloads/temp'])
  })

  it.each([
    [false, FOLDERS, true],
    [true, APART, false],
  ])('turned %s, sends it, lists their folder as it goes and asks nothing again', async (_, folders, on) => {
    getFolders.mockResolvedValue(folders)
    const sheet = await openSheet()
    await userEvent.click(await apartSwitch(sheet))
    expect(setIncompleteApart).toHaveBeenCalledWith(on)
    expect(await apartSwitch(sheet)).toHaveAttribute('aria-checked', String(on))
    expect(row(sheet) !== null).toBe(on)
    expect(getFolders).toHaveBeenCalledTimes(1)
    // Automatic management's switch is its own.
    expect(setAutoTmm).not.toHaveBeenCalled()
  })

  it('holds the value sent while qBittorrent hasn’t answered, then puts back what it has when it didn’t take it, and says so', async () => {
    const answer = held<void>()
    setIncompleteApart.mockReturnValue(answer.promise)
    const sheet = await openSheet()
    await userEvent.click(await apartSwitch(sheet))
    expect(await apartSwitch(sheet)).toBeChecked()
    expect(await apartSwitch(sheet)).toBeDisabled()
    expect(within(sheet).getByRole('switch', { name: 'Save to the category’s folder' })).toBeEnabled()
    await act(async () => answer.reject(new api.QbittorrentError('qBittorrent responded 500', 500)))
    expect(await screen.findByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    expect(await apartSwitch(sheet)).not.toBeChecked()
    expect(await apartSwitch(sheet)).toBeEnabled()
    expect(row(sheet)).not.toBeInTheDocument()
  })

  it('has qBittorrent create their folder, then saves it, under its own title', async () => {
    getFolders.mockResolvedValue(APART)
    const sheet = await openSheet()
    const field = await edit(sheet, /^Incomplete downloads/)
    expect(screen.getByRole('dialog', { name: 'Incomplete downloads' })).toBe(sheet)
    expect(field).toHaveValue('/downloads/temp')
    // What a new folder does as the default save path's setting says: switched to manual mode,
    // not only the torrents in this folder (qBittorrent's `SessionImpl::setDownloadPath`).
    expect(
      within(sheet).getByText('qBittorrent will switch torrents under automatic management to manual mode, finished ones too, as its settings say, and their files stay where they are.'),
    ).toBeInTheDocument()
    // Only finished files for a media server that doesn't look into it.
    expect(within(sheet).getByText('A media server mustn’t look into this folder: keep it out of its libraries.')).toBeInTheDocument()

    getFolders.mockResolvedValue({ ...APART, incompleteFolder: '/media/incomplete' })
    await type(field, '/media/incomplete')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(prepareFolder).toHaveBeenCalledWith('/media/incomplete')
    expect(setIncompleteFolder).toHaveBeenCalledWith('/media/incomplete')
    expect(prepareFolder.mock.invocationCallOrder[0]).toBeLessThan(setIncompleteFolder.mock.invocationCallOrder[0])
    expect(setDefaultSavePath).not.toHaveBeenCalled()
    expect(await screen.findByRole('status', { name: saying('Folder saved') })).toBeInTheDocument()
    expect(await within(sheet).findByRole('button', { name: 'Incomplete downloads/media/incomplete' })).toBeInTheDocument()
  })

  it('says a new folder moves the files of the incomplete torrents in this one, where qBittorrent’s settings say so', async () => {
    getFolders.mockResolvedValue({ ...APART, relocateOnDefaultPathChange: true })
    const sheet = await openSheet()
    await edit(sheet, /^Incomplete downloads/)
    expect(within(sheet).getByText(/^qBittorrent will move the files of torrents under automatic management that are in this folder/)).toBeInTheDocument()
    expect(within(sheet).queryByText(/finished ones too/)).not.toBeInTheDocument()
  })

  it('keeps their folder busy with what’s sent when it’s opened again, apart from the default one', async () => {
    getFolders.mockResolvedValue(APART)
    setIncompleteFolder.mockReturnValue(new Promise(() => {}))
    const sheet = await openSheet()
    await type(await edit(sheet, /^Incomplete downloads/), '/media/incomplete')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(await edit(sheet, /^Default folder/)).toHaveValue('/downloads')
    expect(within(sheet).getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-busy', 'true')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(await edit(sheet, /^Incomplete downloads/)).toHaveValue('/media/incomplete')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toHaveAttribute('aria-busy', 'true')
  })
})

describe('FoldersSheet’s categories', () => {
  const ANIME = { name: 'Anime', savePath: '/media/anime' }
  const HD = { name: 'Movies/HD', savePath: '' }

  async function newCategory(sheet: HTMLElement) {
    await userEvent.click(await within(sheet).findByRole('button', { name: 'New category' }))
    return {
      name: within(sheet).getByRole('textbox', { name: 'Name' }),
      folder: within(sheet).getByRole('textbox', { name: 'Folder' }),
      create: within(sheet).getByRole('button', { name: 'Create' }),
    }
  }

  async function deleteMovies(sheet: HTMLElement) {
    await userEvent.click(await within(sheet).findByRole('button', { name: /^Movies\/media/ }))
    // Asked only on Delete category.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Delete category' }))
    return screen.getByRole('alertdialog', { name: 'Delete category?' })
  }

  it('creates a category in a folder it has qBittorrent make first, and shows the list as it is now', async () => {
    const changed = vi.fn()
    const sheet = await openSheet(changed)
    const form = await newCategory(sheet)
    expect(within(sheet).getByRole('heading', { name: 'New category' })).toBeInTheDocument()
    await userEvent.type(form.name, ' Anime ')
    await userEvent.type(form.folder, '/media/anime ')
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [...FOLDERS.categories, ANIME] })
    await userEvent.click(form.create)
    expect(prepareFolder).toHaveBeenCalledWith('/media/anime')
    expect(createCategory).toHaveBeenCalledWith('Anime', '/media/anime')
    expect(prepareFolder.mock.invocationCallOrder[0]).toBeLessThan(createCategory.mock.invocationCallOrder[0])
    expect(await within(sheet).findByRole('button', { name: 'Anime/media/anime' })).toBeInTheDocument()
    expect(await screen.findByRole('status', { name: saying('Category created') })).toBeInTheDocument()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('creates a category without a folder of its own, making none, and says where its torrents go then', async () => {
    const sheet = await openSheet()
    const form = await newCategory(sheet)
    await userEvent.type(form.name, 'Anime')
    const note = 'Without a folder of its own, the category keeps its torrents in /downloads/Anime.'
    expect(within(sheet).getByText(note)).toBeInTheDocument()
    await userEvent.type(form.folder, '/media/anime')
    expect(within(sheet).queryByText(note)).not.toBeInTheDocument()
    await userEvent.clear(form.folder)
    await userEvent.click(form.create)
    expect(createCategory).toHaveBeenCalledWith('Anime', '')
    expect(prepareFolder).not.toHaveBeenCalled()
  })

  it('creates nothing without a name, or with a folder that isn’t a full path', async () => {
    const sheet = await openSheet()
    const form = await newCategory(sheet)
    expect(form.create).toBeDisabled()
    expect(within(sheet).queryByText(/^Without a folder of its own/)).not.toBeInTheDocument()
    await userEvent.type(form.name, '  ')
    expect(form.create).toBeDisabled()
    await userEvent.type(form.name, 'Anime')
    expect(form.create).toBeEnabled()
    await userEvent.type(form.folder, 'anime')
    expect(form.create).toBeDisabled()
  })

  it('says a name qBittorrent refused at the field, with no toast, until the name changes', async () => {
    createCategory.mockRejectedValue(new api.QbittorrentError('qBittorrent responded 409', 409))
    const sheet = await openSheet()
    const form = await newCategory(sheet)
    await userEvent.type(form.name, 'a//b')
    await userEvent.click(form.create)
    const refused = 'qBittorrent didn’t take this name: there’s a category with it already, or it has characters qBittorrent doesn’t allow.'
    expect(await within(sheet).findByText(refused)).toBeInTheDocument()
    expect(form.name).toHaveAccessibleDescription(refused)
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying(/./) })).not.toBeInTheDocument()
    await userEvent.type(form.name, '2')
    expect(within(sheet).queryByText(refused)).not.toBeInTheDocument()
    await userEvent.click(form.create)
    expect(await within(sheet).findByText(refused)).toBeInTheDocument()
    await userEvent.type(form.folder, '/media')
    expect(within(sheet).queryByText(refused)).not.toBeInTheDocument()
    await userEvent.clear(form.folder)
    await userEvent.click(form.create)
    expect(await within(sheet).findByText(refused)).toBeInTheDocument()
    // Sent again as it is, the failure goes while it's on its way.
    createCategory.mockReturnValue(new Promise(() => {}))
    await userEvent.click(form.create)
    expect(within(sheet).queryByText(refused)).not.toBeInTheDocument()
  })

  it('keeps the page where it is when the new category is sent with Enter, and sends it once', async () => {
    createCategory.mockReturnValue(new Promise(() => {}))
    const sheet = await openSheet()
    const form = await newCategory(sheet)
    await userEvent.type(form.name, 'Anime')
    const submit = createEvent.submit(form.name.closest('form')!)
    fireEvent(form.name.closest('form')!, submit)
    expect(submit.defaultPrevented).toBe(true)
    fireEvent.submit(form.name.closest('form')!)
    await act(async () => {})
    expect(createCategory).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('offers no categories for movies and series while qBittorrent has some', async () => {
    const sheet = await openSheet()
    await within(sheet).findByRole('button', { name: 'New category' })
    expect(within(sheet).queryByRole('button', { name: 'Categories for movies and series' })).not.toBeInTheDocument()
  })

  it('offers the categories for movies and series while qBittorrent has none, and creates them in one step', async () => {
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [] })
    createCategory.mockResolvedValue()
    const changed = vi.fn()
    const sheet = await openSheet(changed)
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Categories for movies and series' }))
    expect(within(sheet).getByRole('heading', { name: 'Categories for movies and series' })).toBeInTheDocument()
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [{ name: 'Movies', savePath: '' }, { name: 'Series', savePath: '' }] })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }))
    expect(createCategory.mock.calls).toEqual([
      ['Movies', ''],
      ['Series', ''],
    ])
    expect(await screen.findByRole('status', { name: saying('Categories created') })).toBeInTheDocument()
    expect(await within(sheet).findByRole('button', { name: /^Series/ })).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: 'Categories for movies and series' })).not.toBeInTheDocument()
    expect(changed).toHaveBeenCalledTimes(1)
    // The list is as qBittorrent has it now: another folder and back asks nothing again.
    await edit(sheet, /^Default folder/)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(getFolders).toHaveBeenCalledTimes(2)
  })

  it('keeps the categories for movies and series with the failure when qBittorrent created neither', async () => {
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [] })
    prepareFolder.mockRejectedValue(new api.QbittorrentError('qBittorrent responded 409', 409))
    const sheet = await openSheet()
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Categories for movies and series' }))
    await userEvent.type(within(within(sheet).getByRole('group', { name: 'For movies' })).getByRole('textbox', { name: 'Folder' }), '/root/movies')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }))
    expect(await within(sheet).findByRole('alert', { name: saying('qBittorrent couldn’t create that folder.') })).toBeInTheDocument()
    expect(createCategory).not.toHaveBeenCalled()
    expect(screen.queryByRole('status', { name: saying(/./) })).not.toBeInTheDocument()
    // Gone with a move in the sheet.
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Categories for movies and series' }))
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
    // And while sent again.
    await userEvent.type(within(within(sheet).getByRole('group', { name: 'For movies' })).getByRole('textbox', { name: 'Folder' }), '/root/movies')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }))
    expect(await within(sheet).findByRole('alert')).toBeInTheDocument()
    prepareFolder.mockReturnValue(new Promise(() => {}))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }))
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says the categories for movies and series not created in a toast when the list is shown, and asks for nothing more', async () => {
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [] })
    const save = held()
    createCategory.mockReturnValue(save.promise)
    const changed = vi.fn()
    const sheet = await openSheet(changed)
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Categories for movies and series' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await act(async () => save.reject(new api.QbittorrentError('qBittorrent responded 500', 500)))
    expect(await screen.findByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    expect(getFolders).toHaveBeenCalledTimes(1)
    expect(changed).not.toHaveBeenCalled()
  })

  it('sends the categories for movies and series once, keeping the page, when Create is pressed twice', async () => {
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [] })
    createCategory.mockReturnValue(new Promise(() => {}))
    const sheet = await openSheet()
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Categories for movies and series' }))
    const form = within(sheet).getByRole('button', { name: 'Create' }).closest('form')!
    const submit = createEvent.submit(form)
    fireEvent(form, submit)
    expect(submit.defaultPrevented).toBe(true)
    fireEvent.submit(form)
    await act(async () => {})
    expect(createCategory).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('status', { name: saying(/./) })).not.toBeInTheDocument()
    expect(within(sheet).getByRole('heading', { name: 'For movies' })).toBeInTheDocument()
    expect(within(sheet).getByRole('heading', { name: 'For series' })).toBeInTheDocument()
  })

  it('says the categories for movies and series in a toast once the list is shown again', async () => {
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [] })
    const save = held()
    createCategory.mockReturnValueOnce(save.promise).mockResolvedValue()
    const sheet = await openSheet()
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Categories for movies and series' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }))
    expect(within(within(sheet).getByRole('group', { name: 'For movies' })).getByRole('textbox', { name: 'Name' })).toHaveAttribute('readonly')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await act(async () => save.resolve())
    expect(await screen.findByRole('status', { name: saying('Categories created') })).toBeInTheDocument()
    expect(getFolders).toHaveBeenCalledTimes(2)
  })

  it('says a name the list has already at the field before anything is sent', async () => {
    const sheet = await openSheet()
    const form = await newCategory(sheet)
    await userEvent.type(form.name, 'TV')
    expect(form.name).toHaveAccessibleDescription('There’s a category “TV” already.')
    expect(form.create).toBeDisabled()
    await userEvent.type(form.name, ' Shows')
    expect(form.name).not.toHaveAccessibleDescription()
    expect(form.create).toBeEnabled()
    // qBittorrent tells names apart by case (4.6.0 and 5.3.1 both keep `TV` and `tv`).
    await userEvent.clear(form.name)
    await userEvent.type(form.name, 'tv')
    expect(form.name).not.toHaveAccessibleDescription()
    expect(form.create).toBeEnabled()
  })

  it('says in the sheet when qBittorrent can’t make the folder, and creates no category', async () => {
    prepareFolder.mockRejectedValue(new api.QbittorrentError('qBittorrent responded 409', 409))
    const sheet = await openSheet()
    const form = await newCategory(sheet)
    await userEvent.type(form.name, 'Anime')
    await userEvent.type(form.folder, '/root/anime')
    await userEvent.click(form.create)
    expect(await within(sheet).findByRole('alert', { name: saying('qBittorrent couldn’t create that folder.') })).toBeInTheDocument()
    expect(form.name).not.toHaveAccessibleDescription()
    expect(createCategory).not.toHaveBeenCalled()
  })

  it('holds the new category while it’s sent, also when opened again, and sends it once', async () => {
    const save = held()
    createCategory.mockReturnValue(save.promise)
    const sheet = await openSheet()
    const form = await newCategory(sheet)
    await userEvent.type(form.name, 'Anime')
    await userEvent.click(form.create)
    expect(form.name).toHaveAttribute('readonly')
    expect(form.folder).toHaveAttribute('readonly')
    expect(within(sheet).getByRole('button', { name: 'Create' })).toBeDisabled()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    const again = await newCategory(sheet)
    expect(again.name).toHaveValue('Anime')
    expect(again.create).toBeDisabled()
    await act(async () => save.resolve())
    expect(await within(sheet).findByRole('button', { name: 'New category' })).toBeInTheDocument()
    expect(createCategory).toHaveBeenCalledTimes(1)
  })

  it('shows a category created while the list is shown there, and tells Settings', async () => {
    const save = held()
    createCategory.mockReturnValue(save.promise)
    const changed = vi.fn()
    const sheet = await openSheet(changed)
    const form = await newCategory(sheet)
    await userEvent.type(form.name, 'Anime')
    await userEvent.click(form.create)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [...FOLDERS.categories, ANIME] })
    await act(async () => save.resolve())
    expect(await within(sheet).findByRole('button', { name: 'Anime/media/anime' })).toBeInTheDocument()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('shows a category deleted while another folder is shown in the list once back', async () => {
    const save = held()
    removeCategories.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await userEvent.click(within(await deleteMovies(sheet)).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Delete category' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await edit(sheet, /^Default folder/)
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [TV] })
    await act(async () => save.resolve())
    expect(within(sheet).getByRole('textbox', { name: 'Folder' })).toBeInTheDocument()
    // Asked for only once back.
    expect(getFolders).toHaveBeenCalledTimes(1)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(getFolders).toHaveBeenCalledTimes(2)
    expect(await within(sheet).findByRole('button', { name: /^TV/ })).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: /^Movies/ })).not.toBeInTheDocument()
  })

  it.each([
    ['a folder qBittorrent can’t make, naming it', 'prepare', new api.QbittorrentError('qBittorrent responded 409', 409), 'qBittorrent couldn’t create /root/anime.'],
    ['qBittorrent’s own failure', 'create', new api.QbittorrentError('qBittorrent responded 500', 500), 'Couldn’t reach qBittorrent. Try again.'],
    ['a refused name, naming it', 'create', new api.QbittorrentError('qBittorrent responded 409', 409), 'qBittorrent didn’t take the name Anime for a category.'],
  ])('says %s in a toast when the list is shown, and asks for nothing more', async (_, step, error, says) => {
    const save = held()
    ;(step === 'prepare' ? prepareFolder : createCategory).mockReturnValue(save.promise)
    const changed = vi.fn()
    const sheet = await openSheet(changed)
    const form = await newCategory(sheet)
    await userEvent.type(form.name, 'Anime')
    await userEvent.type(form.folder, '/root/anime')
    await userEvent.click(form.create)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await act(async () => save.reject(error))
    expect(await screen.findByRole('status', { name: saying(says) })).toBeInTheDocument()
    expect(getFolders).toHaveBeenCalledTimes(1)
    expect(changed).not.toHaveBeenCalled()
  })

  it('asks for the list once after a category is created there, not again after another folder', async () => {
    const sheet = await openSheet()
    const form = await newCategory(sheet)
    await userEvent.type(form.name, 'Anime')
    await userEvent.click(form.create)
    await within(sheet).findByRole('button', { name: 'New category' })
    await edit(sheet, /^Default folder/)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(getFolders).toHaveBeenCalledTimes(2)
  })

  it('asks for the list once when opened again after a category was created while it was closed', async () => {
    const save = held()
    createCategory.mockReturnValue(save.promise)
    const changed = vi.fn()
    const sheet = await openSheet(changed)
    const form = await newCategory(sheet)
    await userEvent.type(form.name, 'Anime')
    await userEvent.click(form.create)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await act(async () => save.resolve())
    expect(changed).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Folders' }))
    const again = screen.getByRole('dialog', { name: 'qBittorrent folders' })
    await edit(again, /^Default folder/)
    await userEvent.click(within(again).getByRole('button', { name: 'Back' }))
    expect(getFolders).toHaveBeenCalledTimes(2)
  })

  it('says a refused name in a toast, naming it, once Settings has gone with the sheet open', async () => {
    const save = held()
    createCategory.mockReturnValue(save.promise)
    render(<Leaving />, { wrapper: ToastProvider })
    const form = await newCategory(screen.getByRole('dialog', { name: 'qBittorrent folders' }))
    await userEvent.type(form.name, 'a//b')
    await userEvent.click(form.create)
    await userEvent.click(screen.getByRole('button', { name: 'Leave', hidden: true }))
    save.reject(new api.QbittorrentError('qBittorrent responded 409', 409))
    expect(await findToastOnPage('qBittorrent didn’t take the name a//b for a category.')).toBeInTheDocument()
  })

  it('asks before deleting a category, naming its subcategories, and deletes nothing on Cancel', async () => {
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [MOVIES, HD, TV] })
    const sheet = await openSheet()
    const dialog = await deleteMovies(sheet)
    expect(dialog).toHaveTextContent(
      '“Movies” will be removed from qBittorrent. Its torrents stay, without a category, and those saved to the category’s folder move with their files to the default folder.',
    )
    expect(dialog).toHaveTextContent('Its subcategories go with it: Movies/HD.')
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(removeCategories).not.toHaveBeenCalled()
  })

  it('leaves a category named under it alone while qBittorrent’s subcategories are off, and names none', async () => {
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [MOVIES, HD, TV], subcategoryTree: false })
    const sheet = await openSheet()
    const dialog = await deleteMovies(sheet)
    expect(dialog).not.toHaveTextContent('Its subcategories')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(removeCategories).toHaveBeenCalledWith(['Movies'])
  })

  it('deletes a category with its subcategories, puts back the defaults that named one, and shows the list as it is now', async () => {
    const changed = vi.fn()
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [MOVIES, HD, TV] })
    const sheet = await openSheet(changed)
    const dialog = await deleteMovies(sheet)
    getFolders.mockResolvedValue({ ...FOLDERS, categories: [TV] })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(removeCategories).toHaveBeenCalledWith(['Movies', 'Movies/HD'])
    expect(forgetCategoryDefaults).toHaveBeenCalledWith(['Movies', 'Movies/HD'])
    expect(await screen.findByRole('status', { name: saying('Category deleted') })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying(/^Saved in this browser/) })).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: /^Movies/ })).not.toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: /^TV/ })).toBeInTheDocument()
    expect(changed).toHaveBeenCalledTimes(1)
    await edit(sheet, /^TV/)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    expect(getFolders).toHaveBeenCalledTimes(2)
  })

  it('says the defaults stayed in this browser when qBittorrent had no room to put them back', async () => {
    forgetCategoryDefaults.mockResolvedValue('store-full')
    const sheet = await openSheet()
    await userEvent.click(within(await deleteMovies(sheet)).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('status', { name: saying(/^Saved in this browser, not in qBittorrent/) })).toBeInTheDocument()
  })

  it('keeps the confirmation open with the failure when qBittorrent didn’t delete it, and puts back no default', async () => {
    removeCategories.mockRejectedValue(new api.QbittorrentError('qBittorrent responded 500', 500))
    const sheet = await openSheet()
    const dialog = await deleteMovies(sheet)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await within(dialog).findByRole('alert', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    expect(forgetCategoryDefaults).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled()
    expect(screen.queryByRole('status', { name: saying(/./) })).not.toBeInTheDocument()
    // Asked again, it says nothing of the last one.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Delete category' }))
    expect(within(screen.getByRole('alertdialog')).queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(await within(screen.getByRole('alertdialog')).findByRole('alert')).toBeInTheDocument()
    removeCategories.mockReturnValue(new Promise(() => {}))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(within(screen.getByRole('alertdialog')).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says a delete that failed while the list is shown in a toast, and asks for nothing more', async () => {
    const save = held()
    removeCategories.mockReturnValue(save.promise)
    const changed = vi.fn()
    const sheet = await openSheet(changed)
    await userEvent.click(within(await deleteMovies(sheet)).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
    await act(async () => save.reject(new api.QbittorrentError('qBittorrent responded 500', 500)))
    expect(await screen.findByRole('status', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(getFolders).toHaveBeenCalledTimes(1)
    expect(changed).not.toHaveBeenCalled()
  })

  it('brings the confirmation back with the failure when it was closed while the delete was on its way', async () => {
    const save = held()
    removeCategories.mockReturnValue(save.promise)
    const sheet = await openSheet()
    const dialog = await deleteMovies(sheet)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Delete category' })).toHaveAttribute('aria-busy', 'true')
    await act(async () => save.reject(new api.QbittorrentError('qBittorrent responded 500', 500)))
    const again = await screen.findByRole('alertdialog', { name: 'Delete category?' })
    expect(within(again).getByRole('alert', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
  })

  it('holds the category while it’s deleted', async () => {
    const save = held()
    removeCategories.mockReturnValue(save.promise)
    const sheet = await openSheet()
    const dialog = await deleteMovies(sheet)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled()
    expect(within(sheet).getByRole('button', { name: 'Save', hidden: true })).toBeDisabled()
    expect(within(sheet).getByRole('button', { name: 'Save', hidden: true })).not.toHaveAttribute('aria-busy')
    expect(within(sheet).getByRole('textbox', { name: 'Folder', hidden: true })).toHaveAttribute('readonly')
    await act(async () => save.resolve())
    expect(removeCategories).toHaveBeenCalledTimes(1)
  })

  it('offers no delete for the default folder', async () => {
    const sheet = await openSheet()
    await edit(sheet, /^Default folder/)
    expect(within(sheet).queryByRole('button', { name: 'Delete category' })).not.toBeInTheDocument()
  })
})

namesTheFailedLink('qBittorrent folders, when a category isn’t deleted', {
  service: 'qbittorrent',
  show: async (error) => {
    removeCategories.mockRejectedValue(error)
    const dialog = await (async () => {
      const sheet = await openSheet()
      await userEvent.click(await within(sheet).findByRole('button', { name: /^Movies\/media/ }))
      await userEvent.click(within(sheet).getByRole('button', { name: 'Delete category' }))
      return screen.getByRole('alertdialog', { name: 'Delete category?' })
    })()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    return within(dialog).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})

namesTheFailedLink('qBittorrent folders, when a new category isn’t created', {
  service: 'qbittorrent',
  show: async (error) => {
    createCategory.mockRejectedValue(error)
    const sheet = await openSheet()
    await userEvent.click(await within(sheet).findByRole('button', { name: 'New category' }))
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Name' }), 'Anime')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }))
    return within(sheet).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})

namesTheFailedLink('qBittorrent folders, when they can’t be loaded', {
  service: 'qbittorrent',
  show: async (error) => {
    getFolders.mockRejectedValue(error)
    const sheet = await openSheet()
    return within(sheet).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'qBittorrent didn’t send its folders' },
})

namesTheFailedLink('qBittorrent folders, when the default folder’s save fails', {
  service: 'qbittorrent',
  show: async (error) => {
    setDefaultSavePath.mockRejectedValue(error)
    const sheet = await openSheet()
    await type(await edit(sheet, /^Default folder/), '/media/downloads')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    return within(sheet).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})

namesTheFailedLink('qBittorrent folders, when a category’s save fails', {
  service: 'qbittorrent',
  show: async (error) => {
    setCategoryFolder.mockRejectedValue(error)
    const sheet = await openSheet()
    await type(await edit(sheet, /^Movies/), '/media/films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    return within(sheet).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})

namesTheFailedLink('qBittorrent folders, when keeping incomplete downloads apart isn’t saved', {
  service: 'qbittorrent',
  show: async (error) => {
    setIncompleteApart.mockRejectedValue(error)
    const sheet = await openSheet()
    await userEvent.click(await within(sheet).findByRole('switch', { name: 'Keep incomplete downloads apart' }))
    return screen.findByRole('status', { name: saying(/Try again/) })
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})

namesTheFailedLink('qBittorrent folders, when automatic management’s save fails', {
  service: 'qbittorrent',
  show: async (error) => {
    setAutoTmm.mockRejectedValue(error)
    const sheet = await openSheet()
    await userEvent.click(await within(sheet).findByRole('switch', { name: 'Save to the category’s folder' }))
    return screen.findByRole('status', { name: saying(/Try again/) })
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})
