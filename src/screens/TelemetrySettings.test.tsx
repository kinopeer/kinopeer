import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import * as settingsApi from '../api/settings'
import { SettingsError, type ServerSettings, type TelemetryStatus } from '../api/settings'
import { telemetryConsent } from '../api/settings/telemetry'
import { takeTelemetry, telemetryEpoch } from '../api/settings/telemetryState'
import { PRIVACY_URL } from '../lib/links'
import { findToastOnPage, renderWithRouter } from '../test/render'
import { TelemetrySettings } from './TelemetrySettings'

vi.mock('../api/settings', async (importOriginal) => {
  const original = await importOriginal<typeof settingsApi>()
  // The real save, which holds the switch at once; a test makes it fail.
  return { ...original, saveTelemetry: vi.fn(original.saveTelemetry) }
})

let fetchMock: Mock<typeof fetch>

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

const ON: TelemetryStatus = { errors: { on: true, source: null }, usage: { on: true, source: null }, installId: 'c0ffee00-0000-4000-8000-000000000000', noticed: true, dismissed: true }

/** The server's settings, with only what this reads. */
const settingsWith = (telemetry: TelemetryStatus): ServerSettings => ({
  tmdb: { configured: true, source: 'shared', fallback: 'shared' },
  prowlarr: { configured: false, source: null, serverKey: false, address: { source: null } },
  qbittorrent: { configured: true, source: null, address: { source: 'env' } },
  downloads: null,
  telemetry,
})

/** The switches as an answer of the settings says them, taken as `getServerSettings` takes one. */
const said = (telemetry: TelemetryStatus) => act(() => takeTelemetry(telemetry, telemetryEpoch()))

const errorReports = () => screen.getByRole('switch', { name: 'Error reports' })
const usageStatistics = () => screen.getByRole('switch', { name: 'Usage statistics' })

describe('TelemetrySettings', () => {
  it('shows both switches off and disabled until the settings say them, then on by default', () => {
    renderWithRouter(<TelemetrySettings />)
    expect(errorReports()).toBeDisabled()
    expect(errorReports()).not.toBeChecked()
    expect(usageStatistics()).toBeDisabled()
    said(ON)
    expect(errorReports()).toBeEnabled()
    expect(errorReports()).toBeChecked()
    expect(usageStatistics()).toBeChecked()
  })

  it('turns a switch off at once, stopping the senders before the server answers, and sends only it', async () => {
    let respond: (response: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (respond = resolve)))
    renderWithRouter(<TelemetrySettings />)
    said(ON)
    await userEvent.click(usageStatistics())
    expect(usageStatistics()).not.toBeChecked()
    expect(telemetryConsent()).toEqual({ errors: false, usage: false, installId: ON.installId })
    expect(settingsApi.saveTelemetry).toHaveBeenCalledWith({ usage: false })
    respond(Response.json({ error: 'failed' }, { status: 502 }))
    expect(await findToastOnPage('Kinopeer didn’t save the setting. Try again.')).toBeInTheDocument()
    // The save failed: the switch is what the server says again.
    expect(usageStatistics()).toBeChecked()
  })

  it('says a server that can’t write its data folder as that, since trying again won’t help', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'storage' }, { status: 500 }))
    renderWithRouter(<TelemetrySettings />)
    said(ON)
    await userEvent.click(usageStatistics())
    expect(await findToastOnPage('The Kinopeer server couldn’t save the change. Check that its data folder is writable.')).toBeInTheDocument()
  })

  it('opens what each switch sends on a tap of its (i), and closes it again', async () => {
    renderWithRouter(<TelemetrySettings />)
    said(ON)
    const info = screen.getByRole('button', { name: 'What error reports send' })
    expect(info).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/When something breaks/)).not.toBeVisible()
    await userEvent.click(info)
    expect(info).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/When something breaks/)).toBeVisible()
    expect(screen.getByText(/When something breaks/)).toHaveAttribute('id', info.getAttribute('aria-controls'))
    expect(screen.queryByText(/counts its installs/)).not.toBeVisible()
    await userEvent.click(info)
    expect(screen.queryByText(/When something breaks/)).not.toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'What usage statistics send' }))
    expect(screen.getByText(/counts its installs/)).toBeVisible()
  })

  it('shows a switch the server’s environment sets as set there, which can’t be changed here', () => {
    renderWithRouter(<TelemetrySettings />)
    said({ errors: { on: false, source: 'env' }, usage: { on: true, source: 'saved' }, installId: null, noticed: true, dismissed: true })
    expect(errorReports()).toBeDisabled()
    expect(errorReports()).not.toBeChecked()
    expect(errorReports()).toHaveAccessibleDescription('Set on the server (KINOPEER_ERROR_REPORTS), so it’s changed there.')
    expect(usageStatistics()).toBeEnabled()
    expect(usageStatistics()).not.toHaveAccessibleDescription()
  })

  it('says a switch the environment set meanwhile is set on the server, naming its variable', async () => {
    vi.mocked(settingsApi.saveTelemetry).mockRejectedValueOnce(new SettingsError(409, 'env-telemetry'))
    renderWithRouter(<TelemetrySettings />)
    said(ON)
    await userEvent.click(usageStatistics())
    expect(await findToastOnPage('Set on the server (KINOPEER_USAGE_STATISTICS), so it’s changed there.')).toBeInTheDocument()
  })

  it('resets the install ID on a tap, its row showing the one kept, then the new one; and says it when it isn’t saved (#642)', async () => {
    renderWithRouter(<TelemetrySettings />)
    const reset = () => screen.getByRole('button', { name: /^Reset install ID/ })
    // From the first render, so nothing moves when the settings come.
    expect(reset()).toHaveAccessibleName(/Now: —$/)
    // Disabled until then, as the switches are: a reset may meet a server that can't read its settings.
    expect(reset()).toBeDisabled()
    said(ON)
    expect(reset()).toBeEnabled()
    expect(reset()).toHaveAccessibleName(/Now: c0ffee00-0000-4000-8000-000000000000$/)
    // The reset's answer and the settings asked after it, which the row then shows.
    fetchMock.mockImplementation(() => Promise.resolve(Response.json(settingsWith({ ...ON, installId: '0ddba11e-0000-4000-8000-000000000000' }))))
    await userEvent.click(reset())
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'DELETE' })
    await waitFor(() => expect(reset()).toHaveAccessibleName(/Now: 0ddba11e-0000-4000-8000-000000000000$/))

    fetchMock.mockResolvedValueOnce(Response.json({ error: 'storage' }, { status: 500 }))
    await userEvent.click(reset())
    expect(await findToastOnPage('The Kinopeer server couldn’t save the change. Check that its data folder is writable.')).toBeInTheDocument()
  })

  it('links to what’s sent and where, in a new tab', () => {
    renderWithRouter(<TelemetrySettings />)
    expect(screen.getByRole('link', { name: /What’s sent and where/ })).toHaveAttribute('href', PRIVACY_URL)
    expect(PRIVACY_URL).toBe('https://github.com/kinopeer/kinopeer/blob/main/PRIVACY.md')
  })

  it('opens the data sent on See the data sent, and closes it (#652)', async () => {
    // The heartbeat the sheet asks for as it opens.
    fetchMock.mockResolvedValue(Response.json({ event: { event: 'heartbeat', distinct_id: 'x', timestamp: new Date().toISOString(), properties: {} }, sentAt: new Date().toISOString() }))
    renderWithRouter(<TelemetrySettings />)
    expect(screen.queryByRole('dialog', { name: 'Data sent' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'See the data sent' }))
    const sheet = screen.getByRole('dialog', { name: 'Data sent' })
    expect(await within(sheet).findByText('Sent just now')).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Data sent' })).not.toBeInTheDocument()
  })

  it('says it sends nothing while the server can’t read its settings file, in place of the hint, and offers no reset of the install ID', () => {
    const { unmount } = renderWithRouter(<TelemetrySettings unreadable />)
    expect(screen.getByText(/^Kinopeer can’t read its settings file, so it sends nothing until it can\./)).toBeInTheDocument()
    expect(screen.queryByText(/^Neither tells what you search for/)).not.toBeInTheDocument()
    // Nor a reset, which would write over the file.
    expect(screen.queryByRole('button', { name: /^Reset install ID/ })).not.toBeInTheDocument()
    unmount()
    renderWithRouter(<TelemetrySettings />)
    expect(screen.getByText(/^Neither tells what you search for/)).toBeInTheDocument()
    expect(screen.queryByText(/can’t read its settings file/)).not.toBeInTheDocument()
  })

  describe('in the WebUI build', () => {
    beforeEach(() => vi.stubGlobal('__WEBUI__', true))

    it('names qBittorrent as what didn’t save it, and its full store when it had no room', async () => {
      renderWithRouter(<TelemetrySettings />)
      said(ON)
      vi.mocked(settingsApi.saveTelemetry).mockRejectedValueOnce(new SettingsError(409, 'store-full'))
      await userEvent.click(errorReports())
      expect(await findToastOnPage(/^The setting wasn’t saved\. qBittorrent’s store for web interfaces is full/)).toBeInTheDocument()
      vi.mocked(settingsApi.saveTelemetry).mockRejectedValueOnce(new Error('offline'))
      await userEvent.click(usageStatistics())
      expect(await findToastOnPage('qBittorrent didn’t save the setting. Try again.')).toBeInTheDocument()
    })
  })
})
