import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QbittorrentError } from '../api/qbittorrent/errors'
import * as webui from '../api/qbittorrent/webui'
import { ToastProvider } from '../components/Toast'
import { namesTheFailedLink } from '../test/failedLinks'
import { held } from '../test/held'
import { saying } from '../test/render'
import { WebuiSessionSheet } from './WebuiSessionSheet'

vi.mock('../api/qbittorrent/webui', async (importOriginal) => ({
  ...(await importOriginal<typeof webui>()),
  getWebuiSessionTimeout: vi.fn(),
  setWebuiSessionTimeout: vi.fn(),
}))

const getTimeout = vi.mocked(webui.getWebuiSessionTimeout)
const setTimeoutTo = vi.mocked(webui.setWebuiSessionTimeout)

/** Settings' row and the sheet it opens. */
function Harness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Session
      </button>
      <WebuiSessionSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}

async function openSheet() {
  render(<Harness />, { wrapper: ToastProvider })
  return reopen()
}

async function reopen() {
  await userEvent.click(screen.getByRole('button', { name: 'Session' }))
  return screen.getByRole('dialog', { name: 'Sign out when idle' })
}

/** A toast over the sheet, which stays open. */
const toast = (text: string | RegExp) => screen.findByRole('status', { name: saying(text) })

const choice = (sheet: HTMLElement, name: string) => within(sheet).getByRole('radio', { name })

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('__WEBUI__', true)
  getTimeout.mockResolvedValue(3600)
  setTimeoutTo.mockResolvedValue()
})

describe('WebuiSessionSheet', () => {
  it("shows qBittorrent's length among the choices, with who it's for", async () => {
    const sheet = await openSheet()
    await waitFor(() => expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'true'))
    for (const name of ['A day', 'A week', 'A month']) expect(choice(sheet, name)).toHaveAttribute('aria-checked', 'false')
    expect(within(sheet).getByText(/For every browser and program that signs in to this qBittorrent/)).toBeInTheDocument()
    expect(within(sheet).queryByText(/set elsewhere/)).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument()
  })

  it('shows only that it loads until qBittorrent answers', async () => {
    const answer = held<number>()
    getTimeout.mockReturnValue(answer.promise)
    const sheet = await openSheet()
    expect(within(sheet).getByRole('status', { name: 'Loading' })).toBeInTheDocument()
    expect(within(sheet).queryByRole('radio')).not.toBeInTheDocument()
    answer.resolve(3600)
    await waitFor(() => expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'true'))
    expect(within(sheet).queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument()
  })

  it('shows a length set elsewhere as it is, with no choice picked', async () => {
    getTimeout.mockResolvedValue(7200)
    const sheet = await openSheet()
    expect(await within(sheet).findByText('Now 2 hours, set elsewhere.')).toBeInTheDocument()
    for (const name of ['An hour', 'A day', 'A week', 'A month']) expect(choice(sheet, name)).toHaveAttribute('aria-checked', 'false')
  })

  it('says no limit for one qBittorrent never ends', async () => {
    getTimeout.mockResolvedValue(0)
    const sheet = await openSheet()
    expect(await within(sheet).findByText('Now with no limit, set elsewhere.')).toBeInTheDocument()
  })

  it('sends a choice at once, shows it while on its way and once taken, and sends nothing more meanwhile', async () => {
    const sending = held()
    setTimeoutTo.mockReturnValue(sending.promise)
    const sheet = await openSheet()
    await waitFor(() => expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'true'))
    await userEvent.click(choice(sheet, 'A week'))
    expect(setTimeoutTo).toHaveBeenCalledExactlyOnceWith(604_800)
    expect(choice(sheet, 'A week')).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(choice(sheet, 'A month'))
    expect(setTimeoutTo).toHaveBeenCalledOnce()
    sending.resolve()
    await waitFor(() => expect(choice(sheet, 'A week')).toHaveAttribute('aria-checked', 'true'))
    expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'false')
  })

  it('closes, and opened again shows only what qBittorrent answers then, not what was saved before', async () => {
    const sheet = await openSheet()
    await waitFor(() => expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'true'))
    await userEvent.click(choice(sheet, 'A day'))
    await waitFor(() => expect(choice(sheet, 'A day')).toHaveAttribute('aria-checked', 'true'))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sign out when idle' })).not.toBeInTheDocument())
    // Another device set it back meanwhile; nothing from before shows while it loads.
    const answer = held<number>()
    getTimeout.mockReturnValue(answer.promise)
    const again = await reopen()
    expect(within(again).queryByRole('radio')).not.toBeInTheDocument()
    answer.resolve(3600)
    await waitFor(() => expect(choice(again, 'An hour')).toHaveAttribute('aria-checked', 'true'))
    expect(choice(again, 'A day')).toHaveAttribute('aria-checked', 'false')
  })

  it('takes nothing from a save that settles while it is closed', async () => {
    const sending = held()
    setTimeoutTo.mockReturnValue(sending.promise)
    const sheet = await openSheet()
    await waitFor(() => expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'true'))
    await userEvent.click(choice(sheet, 'A week'))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sign out when idle' })).not.toBeInTheDocument())
    await act(async () => sending.resolve())
    // Another device set a day meanwhile, after this save.
    getTimeout.mockResolvedValue(86_400)
    const again = await reopen()
    await waitFor(() => expect(choice(again, 'A day')).toHaveAttribute('aria-checked', 'true'))
    expect(choice(again, 'A week')).toHaveAttribute('aria-checked', 'false')
  })

  it('shows a save sent before Settings was left once it lands, over an older answer', async () => {
    const sending = held()
    setTimeoutTo.mockReturnValue(sending.promise)
    const sheet = await openSheet()
    await waitFor(() => expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'true'))
    await userEvent.click(choice(sheet, 'A week'))
    // Settings left while it's on its way, and opened again: qBittorrent answers before it lands.
    cleanup()
    const again = await openSheet()
    await waitFor(() => expect(getTimeout).toHaveBeenCalledTimes(2))
    expect(choice(again, 'A week')).toHaveAttribute('aria-checked', 'true')
    await act(async () => sending.resolve())
    expect(choice(again, 'A week')).toHaveAttribute('aria-checked', 'true')
    expect(choice(again, 'An hour')).toHaveAttribute('aria-checked', 'false')
  })

  it('keeps what qBittorrent has when a save fails, and says it in a toast', async () => {
    setTimeoutTo.mockRejectedValue(new TypeError('Failed to fetch'))
    const sheet = await openSheet()
    await waitFor(() => expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'true'))
    await userEvent.click(choice(sheet, 'A month'))
    expect(await toast('Couldn’t reach qBittorrent. Try again.')).toBeInTheDocument()
    expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'true')
  })

  it("says qBittorrent's answer failed when it has no length, rather than show nothing", async () => {
    getTimeout.mockRejectedValueOnce(new QbittorrentError('qBittorrent sent no web_ui_session_timeout', 200))
    const sheet = await openSheet()
    expect(await within(sheet).findByRole('alert', { name: saying('Couldn’t reach qBittorrent. Try again.') })).toBeInTheDocument()
  })

  it('asks qBittorrent again from the failure', async () => {
    getTimeout.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const sheet = await openSheet()
    const alert = await within(sheet).findByRole('alert', { name: saying('Couldn’t reach qBittorrent. Try again.') })
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'true'))
    expect(getTimeout).toHaveBeenCalledTimes(2)
  })
})

namesTheFailedLink('qBittorrent’s session length, when it can’t be loaded', {
  service: 'qbittorrent',
  builds: ['webui'],
  show: async (error) => {
    getTimeout.mockRejectedValue(error)
    const sheet = await openSheet()
    return within(sheet).findByRole('alert')
  },
  says: { service: 'Couldn’t reach qBittorrent' },
})

namesTheFailedLink('qBittorrent’s session length, when its save fails', {
  service: 'qbittorrent',
  builds: ['webui'],
  show: async (error) => {
    setTimeoutTo.mockRejectedValue(error)
    const sheet = await openSheet()
    await waitFor(() => expect(choice(sheet, 'An hour')).toHaveAttribute('aria-checked', 'true'))
    await userEvent.click(choice(sheet, 'A week'))
    return toast(/Couldn’t reach/)
  },
  says: { service: 'Couldn’t reach qBittorrent' },
})
