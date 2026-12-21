import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import type { GlobalSpeedLimits } from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import { namesTheFailedLink } from '../test/failedLinks'
import { held } from '../test/held'
import { findToastOnPage, saying } from '../test/render'
import { SpeedQueueSheet } from './SpeedQueueSheet'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  getGlobalSpeedLimits: vi.fn(),
  setGlobalSpeedLimits: vi.fn(),
}))

const getLimits = vi.mocked(api.getGlobalSpeedLimits)
const setLimits = vi.mocked(api.setGlobalSpeedLimits)

/** qBittorrent's own defaults: no limits, and 10 KiB/s each way for the alternative ones. */
const DEFAULTS: GlobalSpeedLimits = { download: 0, upload: 0, altDownload: 10_240, altUpload: 10_240 }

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

function field(sheet: HTMLElement, group: 'Speed limits' | 'Alternative speed limits', direction: 'Download, MB/s' | 'Upload, MB/s') {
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
    getLimits.mockResolvedValue({ download: 4_999_168, upload: 0, altDownload: 1_499_136, altUpload: 10_240 })
    await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
    const sheet = screen.getByRole('dialog', { name: 'Speed and queue' })

    // 5 MB/s as qBittorrent keeps it, in whole KiB/s, reads 5 again.
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    expect(field(sheet, 'Speed limits', 'Download, MB/s')).toHaveValue('5')
    expect(field(sheet, 'Speed limits', 'Upload, MB/s')).toHaveValue('')
    expect(field(sheet, 'Alternative speed limits', 'Download, MB/s')).toHaveValue('1.5')
    expect(field(sheet, 'Alternative speed limits', 'Upload, MB/s')).toHaveValue('0.01')
    expect(within(sheet).getByRole('group', { name: 'Speed limits' })).toHaveAccessibleDescription('Empty: no limit')
    expect(within(sheet).getByRole('group', { name: 'Alternative speed limits' })).toHaveAccessibleDescription(
      'In force instead of the limits above while the alternative speed limits are on',
    )
    expect(getLimits).toHaveBeenCalledOnce()
  })

  it('says it’s loading until the limits come', async () => {
    getLimits.mockReturnValue(held<GlobalSpeedLimits>().promise)
    const sheet = await openSheet()
    expect(within(sheet).getByRole('status', { name: 'Loading the speed limits' })).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
  })

  it('sends only the limits changed, an emptied one as none, then closes and says so', async () => {
    getLimits.mockResolvedValue({ ...DEFAULTS, upload: 1_000_000 })
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '2,5')
    await type(field(sheet, 'Speed limits', 'Upload, MB/s'), '')
    await type(field(sheet, 'Alternative speed limits', 'Upload, MB/s'), '1')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(setLimits).toHaveBeenCalledWith({ download: 2_500_000, upload: 0, altUpload: 1_000_000 })
    expect(Object.keys(setLimits.mock.calls[0][0])).toEqual(['download', 'upload', 'altUpload'])
    expect(await screen.findByRole('status', { name: saying('Speed limits saved') })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Speed and queue' })).not.toBeInTheDocument()
  })

  it('closes without sending anything when nothing changed', async () => {
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '1')
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(setLimits).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Speed and queue' })).not.toBeInTheDocument()
  })

  it('says why a field is wrong under its group and doesn’t save, but leaves a lone separator, the start of a decimal, alone', async () => {
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    const alt = within(sheet).getByRole('group', { name: 'Alternative speed limits' })
    await type(field(sheet, 'Alternative speed limits', 'Upload, MB/s'), ',')
    expect(field(sheet, 'Alternative speed limits', 'Upload, MB/s')).toBeValid()
    expect(alt).toHaveAccessibleDescription('In force instead of the limits above while the alternative speed limits are on')

    await type(field(sheet, 'Alternative speed limits', 'Upload, MB/s'), '5000')
    expect(field(sheet, 'Alternative speed limits', 'Upload, MB/s')).toBeInvalid()
    expect(alt).toHaveAccessibleDescription('Enter a number from 0.001 to 2147, or leave it empty for no limit')
    // The other group says its own hint still.
    expect(within(sheet).getByRole('group', { name: 'Speed limits' })).toHaveAccessibleDescription('Empty: no limit')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.type(field(sheet, 'Alternative speed limits', 'Upload, MB/s'), '{Enter}')
    expect(setLimits).not.toHaveBeenCalled()
  })

  it('keeps the fields read-only while the save is on its way, and Save busy', async () => {
    setLimits.mockReturnValue(held().promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(field(sheet, 'Speed limits', 'Download, MB/s')).toHaveAttribute('readonly')
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('shows what’s being sent when opened again while a save is on its way, and sends nothing more', async () => {
    const save = held()
    setLimits.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))

    await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
    const again = screen.getByRole('dialog', { name: 'Speed and queue' })
    await within(again).findByRole('group', { name: 'Speed limits' })
    expect(field(again, 'Speed limits', 'Download, MB/s')).toHaveValue('3')
    expect(within(again).getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(setLimits).toHaveBeenCalledOnce()
  })

  it('keeps a failure in the sheet, then sends a field it sent again even once put back as it was', async () => {
    setLimits.mockRejectedValueOnce(new Error('500'))
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('Couldn’t save the speed limits.')
    expect(screen.queryByRole('status', { name: saying('Couldn’t save qBittorrent’s speed limits. Open them again to check.') })).not.toBeInTheDocument()

    // qBittorrent may have taken it: the field goes out again, as none.
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(setLimits).toHaveBeenLastCalledWith({ download: 0 })
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says a failure in a toast once the sheet has closed, without naming a service', async () => {
    const save = held()
    setLimits.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    save.reject(new Error('500'))
    expect(await findToastOnPage('Couldn’t save qBittorrent’s speed limits. Open them again to check.')).toBeInTheDocument()
  })

  it('says a save that went through in a toast once the sheet has closed', async () => {
    const save = held()
    setLimits.mockReturnValue(save.promise)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    save.resolve()
    expect(await findToastOnPage('Speed limits saved')).toBeInTheDocument()
  })

  it('loads anew when opened again, showing nothing from before until qBittorrent answers', async () => {
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '9')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    const load = held<GlobalSpeedLimits>()
    getLimits.mockReturnValue(load.promise)
    await userEvent.click(screen.getByRole('button', { name: 'Speed' }))
    const again = screen.getByRole('dialog', { name: 'Speed and queue' })
    expect(within(again).queryByRole('group', { name: 'Speed limits' })).not.toBeInTheDocument()
    await act(async () => load.resolve({ ...DEFAULTS, download: 2_000_000 }))
    await within(again).findByRole('group', { name: 'Speed limits' })
    expect(field(again, 'Speed limits', 'Download, MB/s')).toHaveValue('2')
    expect(getLimits).toHaveBeenCalledTimes(2)
  })

  it('says when qBittorrent didn’t send its limits, and asks again on Try again', async () => {
    getLimits.mockRejectedValueOnce(new Error('500'))
    const sheet = await openSheet()
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Try again' }))
    expect(await within(sheet).findByRole('group', { name: 'Speed limits' })).toBeInTheDocument()
    expect(getLimits).toHaveBeenCalledTimes(2)
  })
})

namesTheFailedLink('qBittorrent’s speed limits, when they can’t be loaded', {
  service: 'qbittorrent',
  show: async (error) => {
    getLimits.mockRejectedValue(error)
    const sheet = await openSheet()
    return within(sheet).findByRole('alert')
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'qBittorrent didn’t send its speed limits' },
})

namesTheFailedLink('qBittorrent’s speed limits, when their save fails', {
  service: 'qbittorrent',
  show: async (error) => {
    setLimits.mockRejectedValue(error)
    const sheet = await openSheet()
    await within(sheet).findByRole('group', { name: 'Speed limits' })
    await type(field(sheet, 'Speed limits', 'Download, MB/s'), '3')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    return within(sheet).findByRole('alert')
  },
  says: { kinopeer: 'Check that Kinopeer is running', service: 'Check the connection to qBittorrent' },
})
