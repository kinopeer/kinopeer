import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { SpeedAndQueue } from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import { namesTheFailedLink } from '../test/failedLinks'
import { held } from '../test/held'
import { findToastOnPage, saying } from '../test/render'
import { SpeedQueueSheet } from './SpeedQueueSheet'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  getSpeedAndQueue: vi.fn(),
  setSpeedAndQueue: vi.fn(),
}))

const getLimits = vi.mocked(api.getSpeedAndQueue)
const setLimits = vi.mocked(api.setSpeedAndQueue)

const FAILED_CLOSED = 'Couldn’t save qBittorrent’s speed and queue settings. Open them again to check.'
const SAVED = 'Speed and queue saved'

/**
 * qBittorrent's own defaults: no limits, and 10 KiB/s each way for the alternative ones; the queue
 * on with 3 downloads, 3 seeding and 5 in all, and seeding without end, stopped at a limit.
 */
const DEFAULTS: SpeedAndQueue = {
  download: 0,
  upload: 0,
  altDownload: 10_240,
  altUpload: 10_240,
  queueing: true,
  activeDownloads: 3,
  activeUploads: 3,
  activeTorrents: 5,
  ratioLimit: -1,
  seedingLimit: -1,
  limitAction: 'stop',
}

/** Settings' row and the sheet it opens. */
function Harness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Speed
      </button>
      <SpeedQueueSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}

async function openSheet() {
  render(<Harness />, { wrapper: ToastProvider })
  await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
  return screen.getByRole('dialog', { name: 'Speed and queue' })
}

function field(sheet: HTMLElement, group: 'Regular' | 'Alternative', direction: 'Download, MB/s' | 'Upload, MB/s') {
  return within(within(sheet).getByRole('group', { name: group })).getByRole('textbox', { name: direction })
}

async function type(input: HTMLElement, text: string) {
  await userEvent.clear(input)
  if (text) await userEvent.type(input, text)
}

beforeEach(() => {
  vi.resetAllMocks()
  // A new answer each time, as qBittorrent's are.
  getLimits.mockImplementation(async () => ({ ...DEFAULTS }))
  setLimits.mockResolvedValue()
})

describe('SpeedQueueSheet', () => {
  it('asks qBittorrent for its limits only when it opens, and shows each in MB/s, empty for none', async () => {
    render(<Harness />, { wrapper: ToastProvider })
    expect(getLimits).not.toHaveBeenCalled()
    getLimits.mockResolvedValue({ ...DEFAULTS, download: 4_999_168, upload: 0, altDownload: 1_499_136, altUpload: 10_240 })
    await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
    const sheet = screen.getByRole('dialog', { name: 'Speed and queue' })

    // 5 MB/s as qBittorrent keeps it, in whole KiB/s, reads 5 again.
    await within(sheet).findByRole('group', { name: 'Regular' })
    expect(field(sheet, 'Regular', 'Download, MB/s')).toHaveValue('5')
    expect(field(sheet, 'Regular', 'Upload, MB/s')).toHaveValue('')
    expect(field(sheet, 'Alternative', 'Download, MB/s')).toHaveValue('1.5')
    expect(field(sheet, 'Alternative', 'Upload, MB/s')).toHaveValue('0.01')
    expect(within(sheet).getByRole('group', { name: 'Regular' })).toHaveAccessibleDescription('Empty: no limit')
    expect(within(sheet).getByRole('group', { name: 'Alternative' })).toHaveAccessibleDescription(
      'In force instead of the regular ones while the alternative speed limits are on (the turtle)',
    )
    expect(getLimits).toHaveBeenCalledOnce()
  })

  it('says it’s loading until the limits come', async () => {
    getLimits.mockReturnValue(held<SpeedAndQueue>().promise)
    const sheet = await openSheet()
    expect(within(sheet).getByRole('status', { name: 'Loading the speed and queue' })).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
  })

  it('sends only the limits changed, an emptied one as none, then closes and says so', async () => {
    getLimits.mockResolvedValue({ ...DEFAULTS, upload: 1_000_000 })
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '2,5')
    await type(field(sheet, 'Regular', 'Upload, MB/s'), '')
    await type(field(sheet, 'Alternative', 'Upload, MB/s'), '1')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(setLimits).toHaveBeenCalledWith({ download: 2_500_000, upload: 0, altUpload: 1_000_000 })
    expect(Object.keys(setLimits.mock.calls[0][0])).toEqual(['download', 'upload', 'altUpload'])
    expect(await findToastOnPage(SAVED)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Speed and queue' })).not.toBeInTheDocument()
  })

  it('closes without sending anything when nothing changed', async () => {
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '1')
    await type(field(sheet, 'Regular', 'Download, MB/s'), '')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(setLimits).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Speed and queue' })).not.toBeInTheDocument()
  })

  it('says why a field is wrong under its group and doesn’t save, but leaves a lone separator, the start of a decimal, alone', async () => {
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    const alt = within(sheet).getByRole('group', { name: 'Alternative' })
    await type(field(sheet, 'Alternative', 'Upload, MB/s'), ',')
    expect(field(sheet, 'Alternative', 'Upload, MB/s')).toBeValid()
    expect(alt).toHaveAccessibleDescription('In force instead of the regular ones while the alternative speed limits are on (the turtle)')

    await type(field(sheet, 'Alternative', 'Upload, MB/s'), '5000')
    expect(field(sheet, 'Alternative', 'Upload, MB/s')).toBeInvalid()
    expect(alt).toHaveAccessibleDescription('Enter a number from 0.001 to 2147, or leave it empty for no limit')
    // The other group says its own hint still.
    expect(within(sheet).getByRole('group', { name: 'Regular' })).toHaveAccessibleDescription('Empty: no limit')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.type(field(sheet, 'Alternative', 'Upload, MB/s'), '{Enter}')
    expect(setLimits).not.toHaveBeenCalled()

    // A group's download field says it the same way.
    await type(field(sheet, 'Regular', 'Download, MB/s'), '5000')
    expect(within(sheet).getByRole('group', { name: 'Regular' })).toHaveAccessibleDescription('Enter a number from 0.001 to 2147, or leave it empty for no limit')
  })

  it('keeps the fields read-only while the save is on its way, and Save busy', async () => {
    setLimits.mockReturnValue(held().promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(field(sheet, 'Regular', 'Download, MB/s')).toHaveAttribute('readonly')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(within(sheet).getByRole('button', { name: 'Save' })).toHaveAttribute('aria-busy', 'true')
  })

  it('shows what’s being sent when opened again while a save is on its way, and sends nothing more', async () => {
    const save = held()
    setLimits.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))

    await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
    const again = screen.getByRole('dialog', { name: 'Speed and queue' })
    await within(again).findByRole('group', { name: 'Regular' })
    expect(field(again, 'Regular', 'Download, MB/s')).toHaveValue('3')
    expect(within(again).getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(setLimits).toHaveBeenCalledOnce()
  })

  it('keeps a save that fails while the sheet opened again loads, and shows it once the limits come', async () => {
    const save = held()
    setLimits.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))

    const load = held<SpeedAndQueue>()
    getLimits.mockReturnValue(load.promise)
    await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
    const again = screen.getByRole('dialog', { name: 'Speed and queue' })
    await act(async () => save.reject(new Error('500')))
    await act(async () => load.resolve({ ...DEFAULTS }))
    expect(await within(again).findByRole('alert', { name: saying(/^Couldn’t save the speed and queue settings\./) })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying(FAILED_CLOSED) })).not.toBeInTheDocument()
  })

  it('says a failed save in the sheet opened again while it was on its way, beside the load’s failure', async () => {
    const save = held()
    setLimits.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))

    getLimits.mockRejectedValue(new Error('500'))
    await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
    const again = screen.getByRole('dialog', { name: 'Speed and queue' })
    expect(await within(again).findByRole('alert', { name: saying(/^qBittorrent didn’t send its speed and queue settings/) })).toBeInTheDocument()
    await act(async () => save.reject(new Error('500')))
    expect(await within(again).findByRole('alert', { name: saying(/^Couldn’t save the speed and queue settings\./) })).toBeInTheDocument()
    expect(within(again).getByRole('alert', { name: saying(/^qBittorrent didn’t send its speed and queue settings/) })).toBeInTheDocument()
  })

  it('keeps a failure in the sheet, then sends a field it sent again even once put back as it was', async () => {
    setLimits.mockRejectedValueOnce(new Error('500'))
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await within(sheet).findByRole('alert', { name: saying(/^Couldn’t save the speed and queue settings\./) })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying('Couldn’t save qBittorrent’s speed limits. Open them again to check.') })).not.toBeInTheDocument()

    // qBittorrent may have taken it: the field goes out again, as none.
    await type(field(sheet, 'Regular', 'Download, MB/s'), '')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(setLimits).toHaveBeenLastCalledWith({ download: 0 })
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says a failure in a toast once the sheet has closed, without naming a service', async () => {
    const save = held()
    setLimits.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    save.reject(new Error('500'))
    expect(await findToastOnPage(FAILED_CLOSED)).toBeInTheDocument()
  })

  it('says a save that went through in a toast once the sheet has closed', async () => {
    const save = held()
    setLimits.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    save.resolve()
    expect(await findToastOnPage(SAVED)).toBeInTheDocument()
  })

  it('loads anew when opened again, showing nothing from before until qBittorrent answers', async () => {
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '9')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    const load = held<SpeedAndQueue>()
    getLimits.mockReturnValue(load.promise)
    await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
    const again = screen.getByRole('dialog', { name: 'Speed and queue' })
    expect(within(again).queryByRole('group', { name: 'Regular' })).not.toBeInTheDocument()
    await act(async () => load.resolve({ ...DEFAULTS, download: 2_000_000 }))
    await within(again).findByRole('group', { name: 'Regular' })
    expect(field(again, 'Regular', 'Download, MB/s')).toHaveValue('2')
    expect(getLimits).toHaveBeenCalledTimes(2)
  })

  it('says when qBittorrent didn’t send its limits, and asks again on Try again', async () => {
    getLimits.mockRejectedValueOnce(new Error('500'))
    const sheet = await openSheet()
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Try again' }))
    expect(await within(sheet).findByRole('group', { name: 'Regular' })).toBeInTheDocument()
    expect(getLimits).toHaveBeenCalledTimes(2)
  })

  // Enter in a field doesn't submit while Save is off, so the form is submitted as a whole here.
  it('keeps the page where it is on submit, and sends nothing while a field is wrong or a save is on its way', async () => {
    const save = held()
    setLimits.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    const form = field(sheet, 'Regular', 'Download, MB/s').closest('form')!
    await type(field(sheet, 'Regular', 'Download, MB/s'), '5000')
    expect(fireEvent.submit(form)).toBe(false)
    expect(setLimits).not.toHaveBeenCalled()
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await act(async () => {
      fireEvent.submit(form)
    })
    await act(async () => {
      fireEvent.submit(form)
    })
    expect(setLimits).toHaveBeenCalledOnce()
  })

  it('drops a failure once the save is sent again', async () => {
    setLimits.mockRejectedValueOnce(new Error('500'))
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await within(sheet).findByRole('alert')).toBeInTheDocument()
    setLimits.mockReturnValue(held().promise)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    // Gone while the save is on its way, not only once it went through.
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows no failure from before when opened again', async () => {
    setLimits.mockRejectedValueOnce(new Error('500'))
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await within(sheet).findByRole('alert')).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
    const again = screen.getByRole('dialog', { name: 'Speed and queue' })
    await within(again).findByRole('group', { name: 'Regular' })
    expect(within(again).queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('SpeedQueueSheet’s queue and seeding', () => {
  const QUEUE_HINT = 'Torrents past these wait in the queue. Active in all caps the other two. Empty: no limit.'
  const STOP_HINT = 'Empty: seeds without end. At either limit qBittorrent stops the torrent, and its files stay.'
  const queue = (sheet: HTMLElement) => within(sheet).getByRole('group', { name: 'Queue' })
  const seeding = (sheet: HTMLElement) => within(sheet).getByRole('group', { name: 'Stop seeding' })
  const count = (sheet: HTMLElement, name: 'Downloading' | 'Seeding' | 'Active in all') => within(queue(sheet)).getByRole('textbox', { name })
  const limit = (sheet: HTMLElement, name: 'Ratio' | 'Seeding time, h') => within(seeding(sheet)).getByRole('textbox', { name })
  const queueSwitch = (sheet: HTMLElement) => within(sheet).getByRole('switch', { name: 'Limit how many run at once' })
  const save = (sheet: HTMLElement) => userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

  it('shows the queue and the seeding limits as qBittorrent has them, each with what it does', async () => {
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Queue' })
    expect(queueSwitch(sheet)).toBeChecked()
    expect(count(sheet, 'Downloading')).toHaveValue('3')
    expect(count(sheet, 'Seeding')).toHaveValue('3')
    expect(count(sheet, 'Active in all')).toHaveValue('5')
    expect(queue(sheet)).toHaveAccessibleDescription(QUEUE_HINT)
    expect(limit(sheet, 'Ratio')).toHaveValue('')
    expect(limit(sheet, 'Seeding time, h')).toHaveValue('')
    expect(seeding(sheet)).toHaveAccessibleDescription(STOP_HINT)
  })

  it('sends only the counts and limits changed, an emptied one as none, the time in minutes', async () => {
    getLimits.mockResolvedValue({ ...DEFAULTS, ratioLimit: 2, seedingLimit: 90 })
    const sheet = await openSheet()
    // 90 minutes, in hours.
    expect(await within(sheet).findByRole('textbox', { name: 'Seeding time, h' })).toHaveValue('1.5')
    expect(limit(sheet, 'Ratio')).toHaveValue('2')
    await type(count(sheet, 'Downloading'), '6')
    await type(count(sheet, 'Seeding'), '')
    await type(limit(sheet, 'Ratio'), '')
    await type(limit(sheet, 'Seeding time, h'), '24')
    await save(sheet)
    expect(setLimits).toHaveBeenCalledExactlyOnceWith({ activeDownloads: 6, activeUploads: -1, ratioLimit: -1, seedingLimit: 1440 })
  })

  it('turns the queue off, its counts gone with it, and sends that alone', async () => {
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Queue' })
    await userEvent.click(queueSwitch(sheet))
    expect(within(queue(sheet)).queryByRole('textbox')).not.toBeInTheDocument()
    expect(queue(sheet)).toHaveAccessibleDescription('Off, every torrent starts at once.')
    await save(sheet)
    expect(setLimits).toHaveBeenCalledExactlyOnceWith({ queueing: false })
  })

  it('turns the queue on where qBittorrent has it off', async () => {
    getLimits.mockResolvedValue({ ...DEFAULTS, queueing: false })
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Queue' })
    expect(queueSwitch(sheet)).not.toBeChecked()
    await userEvent.click(queueSwitch(sheet))
    expect(count(sheet, 'Active in all')).toHaveValue('5')
    await save(sheet)
    expect(setLimits).toHaveBeenCalledExactlyOnceWith({ queueing: true })
  })

  it('says why a count or a limit is wrong under its group and doesn’t save', async () => {
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Queue' })
    await type(count(sheet, 'Active in all'), '2.5')
    expect(queue(sheet)).toHaveAccessibleDescription('Enter a whole number up to 9999, or leave it empty for no limit.')
    expect(seeding(sheet)).toHaveAccessibleDescription(STOP_HINT)
    await type(count(sheet, 'Active in all'), '5')
    await type(limit(sheet, 'Ratio'), '0')
    expect(seeding(sheet)).toHaveAccessibleDescription('Enter a ratio above 0 up to 9998 and hours up to 8760, or leave them empty.')
    expect(queue(sheet)).toHaveAccessibleDescription(QUEUE_HINT)
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()
    // A wrong count of a queue turned off isn't sent, nor said.
    await type(limit(sheet, 'Ratio'), '')
    await type(count(sheet, 'Downloading'), 'x')
    await userEvent.click(queueSwitch(sheet))
    expect(queue(sheet)).toHaveAccessibleDescription('Off, every torrent starts at once.')
    await save(sheet)
    expect(setLimits).toHaveBeenCalledExactlyOnceWith({ queueing: false })
  })

  it.each([
    ['removeFiles', 'At either limit qBittorrent removes the torrent and its files, as set in qBittorrent.', 'c-warn'],
    ['remove', 'At either limit qBittorrent removes the torrent, its files staying, as set in qBittorrent.', 'c-warn'],
    ['superSeed', 'At either limit qBittorrent switches the torrent to super seeding, as set in qBittorrent.', 'c3'],
    ['unknown', 'At either limit qBittorrent does what’s set in it.', 'c3'],
  ] as const)('shows another action at the limit, %s, as qBittorrent has it', async (limitAction, hint, color) => {
    getLimits.mockResolvedValue({ ...DEFAULTS, limitAction })
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Stop seeding' })
    expect(seeding(sheet)).toHaveAccessibleDescription(hint)
    expect(within(seeding(sheet)).getByText(hint)).toHaveClass(color)
  })

  it.each(['superSeed', 'unknown'] as const)('sets a limit where qBittorrent’s action at it, %s, removes nothing, and never sends the action', async (limitAction) => {
    getLimits.mockResolvedValue({ ...DEFAULTS, limitAction })
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Stop seeding' })
    await type(limit(sheet, 'Ratio'), '2')
    await save(sheet)
    expect(setLimits).toHaveBeenCalledExactlyOnceWith({ ratioLimit: 2 })
  })

  it.each([
    ['removeFiles', 'Ratio', '2'],
    ['remove', 'Seeding time, h', '24'],
  ] as const)('refuses a new limit while qBittorrent’s action at it, %s, removes torrents, and says to change it there first', async (limitAction, name, text) => {
    getLimits.mockResolvedValue({ ...DEFAULTS, limitAction, ratioLimit: 5 })
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Stop seeding' })
    await type(limit(sheet, name), text)
    const refusal = 'qBittorrent removes torrents at a limit, as set in it: change that in qBittorrent first, or leave the limits as they are or empty.'
    expect(seeding(sheet)).toHaveAccessibleDescription(refusal)
    expect(within(seeding(sheet)).getByText(refusal)).toHaveClass('c-err')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.submit(limit(sheet, name).closest('form')!)
    expect(setLimits).not.toHaveBeenCalled()
  })

  it('still empties a limit, and saves the other groups with the limits untouched, while qBittorrent’s action removes torrents', async () => {
    getLimits.mockResolvedValue({ ...DEFAULTS, limitAction: 'removeFiles', ratioLimit: 5, seedingLimit: 60 })
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Stop seeding' })
    await type(count(sheet, 'Downloading'), '4')
    await type(limit(sheet, 'Ratio'), '')
    await save(sheet)
    expect(setLimits).toHaveBeenCalledExactlyOnceWith({ activeDownloads: 4, ratioLimit: -1 })
  })

  it('shows the queue as it’s being sent when opened again while the save is on its way', async () => {
    setLimits.mockReturnValue(held().promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Queue' })
    await userEvent.click(queueSwitch(sheet))
    await save(sheet)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
    const again = screen.getByRole('dialog', { name: 'Speed and queue' })
    await within(again).findByRole('group', { name: 'Queue' })
    expect(queueSwitch(again)).not.toBeChecked()
    expect(queueSwitch(again)).toBeDisabled()
  })

  it('keeps the switch still while the save is on its way, and sends the queue again after a failure once put back', async () => {
    const answer = held<void>()
    setLimits.mockReturnValueOnce(answer.promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Queue' })
    await userEvent.click(queueSwitch(sheet))
    await save(sheet)
    expect(queueSwitch(sheet)).toBeDisabled()
    await act(async () => answer.reject(new Error('500')))
    expect(queueSwitch(sheet)).toBeEnabled()
    // Back as qBittorrent had it, but it may have taken the change.
    await userEvent.click(queueSwitch(sheet))
    await save(sheet)
    expect(setLimits).toHaveBeenLastCalledWith({ queueing: true })
  })
})

namesTheFailedLink('qBittorrent’s speed limits, when they can’t be loaded', {
  service: 'qbittorrent',
  show: async (error) => {
    getLimits.mockRejectedValue(error)
    const sheet = await openSheet()
    return within(sheet).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'qBittorrent didn’t send its speed and queue settings' },
})

namesTheFailedLink('qBittorrent’s speed limits, when their save fails', {
  service: 'qbittorrent',
  show: async (error) => {
    setLimits.mockRejectedValue(error)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Regular' })
    await type(field(sheet, 'Regular', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    return within(sheet).findByRole('alert')
  },
  says: { kinopeer: 'Check that Kinopeer is running', service: 'Check the connection to qBittorrent' },
})
