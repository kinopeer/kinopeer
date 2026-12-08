import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { SERVER_SETTINGS_KEY, type ServerSettings, type UpdateStatus } from '../api/settings'
import { sharedRequests } from '../logic/sharedRequests'
import { findToastOnPage, renderWithRouter } from '../test/render'
import { UpdateCheckSetting } from './UpdateCheckSetting'

let fetchMock: Mock<typeof fetch>

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

const ON: UpdateStatus = { check: { on: true, source: null }, install: 'docker', available: '1.5.0' }
const SETTINGS: ServerSettings = {
  tmdb: { configured: true, source: 'saved', fallback: null },
  prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
  qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
  downloads: null,
}
const checkSwitch = () => screen.getByRole('switch', { name: 'Check for new versions' })

describe('UpdateCheckSetting', () => {
  it('shows the switch as the settings say it, with what it sends under its (i)', async () => {
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    expect(checkSwitch()).toBeChecked()
    expect(checkSwitch()).toBeEnabled()
    expect(screen.queryByText(/Set on the server/)).not.toBeInTheDocument()
    const info = screen.getByRole('button', { name: 'What checking for new versions sends' })
    expect(screen.getByText(/GitHub sees your server’s IP address/)).not.toBeVisible()
    await userEvent.click(info)
    expect(screen.getByText(/GitHub sees your server’s IP address/)).toBeVisible()
  })

  it('turns it off at once, keeping the server’s answer as the page’s settings', async () => {
    let respond: (response: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (respond = resolve)))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    expect(checkSwitch()).not.toBeChecked()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/settings/updates')
    expect(init?.method).toBe('PATCH')
    expect(init?.body).toBe('{"check":false}')
    const off: UpdateStatus = { check: { on: false, source: 'saved' }, install: 'docker', available: null }
    await act(async () => respond(Response.json({ ...SETTINGS, updates: off })))
    expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates).toEqual(off)
  })

  it('puts the switch back and says so when the save fails', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'failed' }, { status: 502 }))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    expect(await findToastOnPage('Kinopeer didn’t save the setting. Try again.')).toBeInTheDocument()
    expect(checkSwitch()).toBeChecked()
  })

  // A save whose answer was lost may have reached the server: the settings asked again say which.
  it('asks the settings again after a save that failed, keeping their answer as the page’s', async () => {
    const off: UpdateStatus = { check: { on: false, source: 'saved' }, install: 'docker', available: null }
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(Response.json({ ...SETTINGS, updates: off }))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    await vi.waitFor(() => expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates).toEqual(off))
    expect(fetchMock.mock.calls[1][0]).toBe('/api/settings')
  })

  it('keeps nothing the settings asked again say once a later tap was sent', async () => {
    let answerSettings: (response: Response) => void = () => {}
    const later: UpdateStatus = { check: { on: true, source: 'saved' }, install: 'docker', available: null }
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockReturnValueOnce(new Promise((resolve) => (answerSettings = resolve)))
      .mockResolvedValueOnce(Response.json({ ...SETTINGS, updates: later }))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await userEvent.click(checkSwitch())
    await vi.waitFor(() => expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates).toEqual(later))
    await act(async () => answerSettings(Response.json({ ...SETTINGS, updates: { ...later, check: { on: false, source: 'saved' } } })))
    expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates).toEqual(later)
  })

  it('shows the last tap’s switch until its save settles, an earlier one settling meanwhile', async () => {
    const answers: ((response: Response) => void)[] = []
    fetchMock.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    await userEvent.click(checkSwitch())
    await userEvent.click(checkSwitch())
    expect(checkSwitch()).not.toBeChecked()
    // The second tap's save settling leaves the third's off showing, not the settings' on.
    await act(async () => answers[1](Response.json({ error: 'failed' }, { status: 502 })))
    expect(checkSwitch()).not.toBeChecked()
  })

  it('shows it set on the server, disabled, naming the variable', () => {
    renderWithRouter(<UpdateCheckSetting updates={{ ...ON, check: { on: false, source: 'env' } }} />)
    expect(checkSwitch()).toBeDisabled()
    expect(checkSwitch()).not.toBeChecked()
    expect(checkSwitch()).toHaveAccessibleDescription('Set on the server (KINOPEER_UPDATE_CHECK), so it’s changed there.')
  })

  it('says the environment set it meanwhile and asks the settings again, which show it so', async () => {
    const env: UpdateStatus = { check: { on: true, source: 'env' }, install: 'docker', available: null }
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'env-update-check' }, { status: 409 }))
    fetchMock.mockResolvedValueOnce(Response.json({ ...SETTINGS, updates: env }))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    expect(await findToastOnPage('Set on the server (KINOPEER_UPDATE_CHECK), so it’s changed there.')).toBeInTheDocument()
    await vi.waitFor(() => expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates).toEqual(env))
    expect(fetchMock.mock.calls[1][0]).toBe('/api/settings')
  })
})
