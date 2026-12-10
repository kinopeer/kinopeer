import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { SERVER_SETTINGS_KEY, type ServerSettings, type UpdateStatus } from '../api/settings'
import { sharedRequests } from '../logic/sharedRequests'
import { SERVER_SETTINGS as SETTINGS, UPDATE_CHECK_OFF } from '../test/fixtures'
import { findToastOnPage, renderWithRouter } from '../test/render'
import { UpdateCheckSetting } from './UpdateCheckSetting'

let fetchMock: Mock<typeof fetch>

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

const ON: UpdateStatus = { check: { on: true, source: null }, install: 'docker', available: '1.5.0' }
const OFF = UPDATE_CHECK_OFF
const SAVED_ON: UpdateStatus = { ...UPDATE_CHECK_OFF, check: { on: true, source: 'saved' } }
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
    await act(async () => respond(Response.json({ ...SETTINGS, updates: OFF })))
    expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates).toEqual(OFF)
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
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(Response.json({ ...SETTINGS, updates: OFF }))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    await vi.waitFor(() => expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates).toEqual(OFF))
    expect(fetchMock.mock.calls[1][0]).toBe('/api/settings')
  })

  it('keeps nothing the settings asked again say once a later tap was sent', async () => {
    let answerSettings: (response: Response) => void = () => {}
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockReturnValueOnce(new Promise((resolve) => (answerSettings = resolve)))
      .mockResolvedValueOnce(Response.json({ ...SETTINGS, updates: SAVED_ON }))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await userEvent.click(checkSwitch())
    await vi.waitFor(() => expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates).toEqual(SAVED_ON))
    await act(async () => answerSettings(Response.json({ ...SETTINGS, updates: OFF })))
    expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates).toEqual(SAVED_ON)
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

  // The earlier save's answer is older than the server's state the later one left, yet still becomes
  // the page's settings as it comes: the settings asked again put the server's state back.
  it('asks the settings again when an earlier save settles after the last one did', async () => {
    const answers: ((response: Response) => void)[] = []
    fetchMock.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    await userEvent.click(checkSwitch())
    await act(async () => answers[1](Response.json({ ...SETTINGS, updates: SAVED_ON })))
    await act(async () => answers[0](Response.json({ ...SETTINGS, updates: OFF })))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(fetchMock.mock.calls[2][0]).toBe('/api/settings')
    await act(async () => answers[2](Response.json({ ...SETTINGS, updates: SAVED_ON })))
    expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates).toEqual(SAVED_ON)
  })

  it('asks the settings again when an earlier save fails after the last one settled', async () => {
    const answers: ((response: Response) => void)[] = []
    fetchMock.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    await userEvent.click(checkSwitch())
    await act(async () => answers[1](Response.json({ ...SETTINGS, updates: SAVED_ON })))
    await act(async () => answers[0](Response.json({ error: 'failed' }, { status: 502 })))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(fetchMock.mock.calls[2][0]).toBe('/api/settings')
  })

  it('asks nothing again when an earlier save settles while a later tap’s is on its way', async () => {
    const answers: ((response: Response) => void)[] = []
    fetchMock.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    await userEvent.click(checkSwitch())
    await act(async () => answers[1](Response.json({ ...SETTINGS, updates: SAVED_ON })))
    await userEvent.click(checkSwitch())
    await act(async () => answers[0](Response.json({ ...SETTINGS, updates: OFF })))
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/settings/updates', '/api/settings/updates', '/api/settings/updates'])
  })

  it('asks nothing again when an earlier save fails while a later tap’s is on its way', async () => {
    const answers: ((response: Response) => void)[] = []
    fetchMock.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    renderWithRouter(<UpdateCheckSetting updates={ON} />)
    await userEvent.click(checkSwitch())
    await userEvent.click(checkSwitch())
    await act(async () => answers[0](Response.json({ error: 'failed' }, { status: 502 })))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/settings/updates', '/api/settings/updates'])
  })

  it('says under its (i) that in the WebUI build the first browser to open Kinopeer asks GitHub, and what a browser tells it (#716)', async () => {
    vi.stubGlobal('__WEBUI__', true)
    renderWithRouter(<UpdateCheckSetting updates={{ ...ON, install: 'webui' }} />)
    await userEvent.click(screen.getByRole('button', { name: 'What checking for new versions sends' }))
    // The page's origin goes with a request to another origin, as PRIVACY.md says.
    expect(screen.getByText(/the first browser to open Kinopeer asks GitHub.*the address you open qBittorrent at, and what a browser tells any site/)).toBeVisible()
    expect(screen.queryByText(/Kinopeer’s server asks GitHub/)).not.toBeInTheDocument()
  })

  // How a switch set on the server shows is PrivacySwitch's (TelemetrySettings.test.tsx); here, the
  // server's value reaching the switch, and the variable it names.
  it('shows it as the server sets it, naming the variable', () => {
    renderWithRouter(<UpdateCheckSetting updates={{ ...ON, check: { on: false, source: 'env' } }} />)
    expect(checkSwitch()).not.toBeChecked()
    expect(checkSwitch()).toHaveAccessibleDescription('Set on the server (KINOPEER_UPDATE_CHECK), so it’s changed there.')
  })

  // Its own save's 409 (`env-update-check`), not PrivacySwitch's, which says only what the settings say.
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
