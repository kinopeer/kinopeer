import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProxySignInError, SignInRequiredError } from '../api/fetchKinopeer'
import * as serverSettings from '../api/settings'
import type { LiveActivityStatus, ServerSettings } from '../api/settings'
import { ToastProvider } from '../components/Toast'
import i18n from '../i18n'
import { captureUsage } from '../telemetry/usage'
import { held } from '../test/held'
import { findToastOnPage, saying } from '../test/render'
import { LiveActivityForm } from './LiveActivityForm'

vi.mock('../api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof serverSettings>()),
  saveLiveActivity: vi.fn(),
  testLiveActivity: vi.fn(),
  forgetLiveActivity: vi.fn(),
}))

vi.mock('../telemetry/usage', () => ({ captureUsage: vi.fn() }))

const DEVICE = 'IOABCDEFGH234567'
const TOKEN = 'Ab3Df6Gh9Jk2Mn5'
const NONE: LiveActivityStatus = { device: null, refused: null }
const CONNECTED: LiveActivityStatus = { device: DEVICE, refused: null }
const settings = (liveActivity: LiveActivityStatus): ServerSettings => ({
  tmdb: { configured: true, source: 'env', fallback: 'env' },
  prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
  qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
  downloads: null,
  liveActivity,
  notifications: liveActivity.device !== null,
})
const FAILED = 'Couldn’t save. Try again.'
const INVALID = 'Notify! doesn’t know this device ID and token. Copy them from the Notify! app again.'
const BAD_FORMAT = 'These aren’t a device ID and token from Notify!. Copy them from the app again.'
const TOKEN_REJECTED = 'Notify! doesn’t know this device ID and token any more. Copy them from the Notify! app and save them again.'
const DEVICE_REFUSED =
  'The iPhone can’t show Live Activities now. Open Notify! on it, and check that Live Activities are on for Notify! in the iPhone’s settings.'
const UNREACHABLE = 'Notify! isn’t answering. Kinopeer’s server needs to reach push.getnotifyapp.com.'
const STORAGE = 'The Kinopeer server couldn’t save the change. Check that its data folder is writable.'
const KINOPEER = 'Kinopeer isn’t answering'
const TEST_SHOWN = 'The test shows on the iPhone’s Lock Screen for a minute'
const TEST_FAILED = 'Couldn’t show the test. Try again.'
const pending = () => new Promise<never>(() => {})
const error = (status: number, code?: serverSettings.SettingsErrorBody['error'], retryAfterMs?: number) =>
  new serverSettings.SettingsError(status, code, undefined, { retryAfterMs })

function renderForm(liveActivity: LiveActivityStatus) {
  const props = { onTurnedOff: vi.fn(), onRefused: vi.fn() }
  const view = render(<LiveActivityForm liveActivity={liveActivity} {...props} />, { wrapper: ToastProvider })
  return { ...props, rerender: (next: LiveActivityStatus) => view.rerender(<LiveActivityForm liveActivity={next} {...props} />) }
}

async function typeDevice() {
  await userEvent.type(screen.getByLabelText('Device ID'), ` ${DEVICE} `)
  await userEvent.type(screen.getByLabelText('Token'), `${TOKEN}  `)
}

beforeEach(async () => {
  vi.resetAllMocks()
  await i18n.changeLanguage('en')
})

describe('LiveActivityForm: the device', () => {
  it('says where the ID and token come from and where the titles go, then saves them trimmed in the interface’s language', async () => {
    vi.mocked(serverSettings.saveLiveActivity).mockResolvedValue(settings(CONNECTED))
    renderForm(NONE)
    expect(screen.getByText(/Install the free Notify! app on the iPhone \(iOS 18\.5 or later\)/)).toBeInTheDocument()
    expect(screen.getByText('The downloads’ titles go to Notify!’s servers, which show them on the iPhone.')).toBeInTheDocument()
    await i18n.changeLanguage('ru')
    await userEvent.type(screen.getByLabelText('ID устройства'), ` ${DEVICE} `)
    await userEvent.type(screen.getByLabelText('Токен'), `${TOKEN}  `)
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    expect(serverSettings.saveLiveActivity).toHaveBeenCalledWith(DEVICE, TOKEN, 'ru')
    expect(await screen.findByLabelText('ID устройства')).toHaveValue('')
    expect(screen.getByLabelText('Токен')).toHaveValue('')
  })

  it.each([
    [error(422, 'invalid-key'), INVALID, 'Device ID'],
    [error(400, 'bad-request'), BAD_FORMAT, 'Token'],
  ])('marks the token when the server refuses the pair (%s), until the %s is edited', async (failure, message, edited) => {
    vi.mocked(serverSettings.saveLiveActivity).mockRejectedValue(failure)
    renderForm(NONE)
    await typeDevice()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const field = screen.getByLabelText('Token')
    await vi.waitFor(() => expect(field).toHaveAccessibleDescription(message))
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByRole('alert', { name: saying(message) })).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(edited), 'x')
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
  })

  it.each([
    [error(502, 'unreachable'), UNREACHABLE],
    [error(500, 'storage'), STORAGE],
    // A proxy's page in front of the server, or no answer at all.
    [error(502), KINOPEER],
    [new TypeError('Failed to fetch'), KINOPEER],
    [new ProxySignInError(), KINOPEER],
    // Kinopeer answered, its login asking for a sign-in: not that it didn't answer.
    [new SignInRequiredError('sign-in'), FAILED],
    [error(409, 'not-configured'), FAILED],
  ])('says why it couldn’t save: %s', async (failure, message) => {
    vi.mocked(serverSettings.saveLiveActivity).mockRejectedValue(failure)
    renderForm(NONE)
    await typeDevice()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert', { name: saying(message) })).toBeInTheDocument()
    // Typing in either field doesn't take away what didn't concern the fields.
    await userEvent.type(screen.getByLabelText('Device ID'), 'x')
    await userEvent.type(screen.getByLabelText('Token'), 'x')
    expect(screen.getByRole('alert', { name: saying(message) })).toBeInTheDocument()
  })

  it('clears a failure when the save is sent again', async () => {
    vi.mocked(serverSettings.saveLiveActivity).mockRejectedValueOnce(error(502, 'unreachable')).mockReturnValueOnce(pending())
    renderForm(NONE)
    await typeDevice()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert', { name: saying(UNREACHABLE) })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.queryByRole('alert', { name: saying(UNREACHABLE) })).not.toBeInTheDocument()
  })

  it('takes the ID and token without spell checking or autocorrect, and submits without leaving the page', () => {
    renderForm(NONE)
    for (const label of ['Device ID', 'Token']) {
      expect(screen.getByLabelText(label)).toHaveAttribute('spellcheck', 'false')
      expect(screen.getByLabelText(label)).toHaveAttribute('autocorrect', 'off')
      expect(screen.getByLabelText(label)).toHaveAttribute('autocomplete', 'off')
    }
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(fireEvent.submit(screen.getByLabelText('Token').closest('form')!)).toBe(false)
  })

  it('shows the save in progress, holds Cancel, and sends it once however often it’s pressed', async () => {
    vi.mocked(serverSettings.saveLiveActivity).mockReturnValue(pending())
    renderForm(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Use another device' }))
    await typeDevice()
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-busy')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(serverSettings.saveLiveActivity).toHaveBeenCalledTimes(1)
  })

  it('goes back to the device once another is saved', async () => {
    vi.mocked(serverSettings.saveLiveActivity).mockResolvedValue(settings({ device: 'IOZZZZZZZZ234567', refused: null }))
    const { rerender } = renderForm(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Use another device' }))
    await typeDevice()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    rerender({ device: 'IOZZZZZZZZ234567', refused: null })
    expect(await screen.findByRole('button', { name: 'Show a test Live Activity' })).toBeInTheDocument()
    expect(screen.getByText(/on device IOZZZZZZZZ234567/)).toBeInTheDocument()
  })
})

describe('LiveActivityForm: set up', () => {
  it('says what shows where, and shows a test in the interface’s language', async () => {
    vi.mocked(serverSettings.testLiveActivity).mockResolvedValue(settings(CONNECTED))
    renderForm(CONNECTED)
    expect(
      screen.getByText(`While they run, downloads with “Notify when finished” on show as Live Activities on device ${DEVICE}.`),
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    expect(serverSettings.testLiveActivity).toHaveBeenCalledWith('en')
    expect(await screen.findByRole('status', { name: saying(TEST_SHOWN) })).toBeInTheDocument()
  })

  // As the refusal the server keeps shows: a refused token is an error, a device that can't show them now a warning.
  it.each([
    ['token-rejected', 'token', TOKEN_REJECTED, 'alert'],
    ['device-rejected', 'device', DEVICE_REFUSED, 'status'],
  ] as const)('says a test refused for %s and hands what was refused on', async (code, refused, message, role) => {
    vi.mocked(serverSettings.testLiveActivity).mockRejectedValue(error(422, code))
    const { onRefused } = renderForm(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    expect(await screen.findByRole(role, { name: saying(message) })).toBeInTheDocument()
    expect(onRefused).toHaveBeenCalledWith(refused, DEVICE)
  })

  it.each([
    [error(429, 'rate-limited', 150_000), 'Apple holds back new Live Activities on this iPhone for now. Try again in 3 minutes.'],
    [error(502, 'unreachable'), UNREACHABLE],
    // The server's own refusals of the ID and token concern only a save.
    [error(422, 'invalid-key'), TEST_FAILED],
    [error(400, 'bad-request'), TEST_FAILED],
    // The device turned off from another device meanwhile.
    [error(409, 'not-configured'), TEST_FAILED],
  ])('says why a test failed, handing nothing on: %s', async (failure, message) => {
    vi.mocked(serverSettings.testLiveActivity).mockRejectedValue(failure)
    const { onRefused } = renderForm(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    expect(await screen.findByRole('alert', { name: saying(message) })).toBeInTheDocument()
    expect(onRefused).not.toHaveBeenCalled()
  })

  // As the card marks them: a refused token is an error, a device that can't show them now a warning.
  it.each([
    ['token', TOKEN_REJECTED, 'alert', DEVICE_REFUSED],
    ['device', DEVICE_REFUSED, 'status', TOKEN_REJECTED],
  ] as const)('shows the %s Notify! refused before, and not the other, until a test says something else', async (refused, message, role, other) => {
    vi.mocked(serverSettings.testLiveActivity).mockRejectedValue(error(502, 'unreachable'))
    renderForm({ device: DEVICE, refused })
    expect(screen.getByRole(role, { name: saying(message) })).toBeInTheDocument()
    expect(screen.queryByText(other)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    expect(await screen.findByRole('alert', { name: saying(UNREACHABLE) })).toBeInTheDocument()
    expect(screen.queryByRole(role, { name: saying(message) })).not.toBeInTheDocument()
  })

  it('goes to another device and back with Cancel, leaving a failure behind', async () => {
    vi.mocked(serverSettings.testLiveActivity).mockRejectedValue(error(502, 'unreachable'))
    renderForm(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    expect(await screen.findByRole('alert', { name: saying(UNREACHABLE) })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Use another device' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Device ID')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Show a test Live Activity' })).toBeInTheDocument()
  })

  it('offers no Cancel once the device was turned off elsewhere while another was being typed', async () => {
    const { rerender } = renderForm(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Use another device' }))
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    // Another browser turned it off, which this page learned from another request's answer.
    rerender(NONE)
    expect(screen.getByLabelText('Device ID')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  it('says turning off failed as turning off, not a save', async () => {
    vi.mocked(serverSettings.forgetLiveActivity).mockRejectedValue(error(500))
    renderForm(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(await screen.findByRole('alert', { name: saying(KINOPEER) })).toBeInTheDocument()
    vi.mocked(serverSettings.forgetLiveActivity).mockRejectedValue(error(409, 'not-configured'))
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(await screen.findByRole('alert', { name: saying('Couldn’t turn Live Activities off. Try again.') })).toBeInTheDocument()
  })

  it('turns Live Activities off', async () => {
    vi.mocked(serverSettings.forgetLiveActivity).mockResolvedValue(settings(NONE))
    const { onTurnedOff } = renderForm(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await vi.waitFor(() => expect(onTurnedOff).toHaveBeenCalledWith(settings(NONE)))
  })

  it.each([
    ['Show a test Live Activity', 'testLiveActivity', 'Turn off'],
    ['Turn off', 'forgetLiveActivity', 'Show a test Live Activity'],
  ] as const)('sends one request at a time: %s holds the rest', async (pressed, request, other) => {
    vi.mocked(serverSettings[request]).mockReturnValue(pending())
    renderForm(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: pressed }))
    await userEvent.click(screen.getByRole('button', { name: pressed }))
    expect(screen.getByRole('button', { name: pressed })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: pressed })).toBeEnabled()
    expect(screen.getByRole('button', { name: other })).toBeDisabled()
    expect(screen.getByRole('button', { name: other })).not.toHaveAttribute('aria-busy')
    expect(screen.getByRole('button', { name: 'Use another device' })).toBeDisabled()
    expect(serverSettings[request]).toHaveBeenCalledTimes(1)
  })
})

/** The sheet's form under a Close that takes it away and an Open that brings it back, as Settings' sheet does. */
function renderClosable(liveActivity: LiveActivityStatus) {
  const props = { onTurnedOff: vi.fn(), onRefused: vi.fn() }
  function Sheet() {
    const [open, setOpen] = useState(true)
    return (
      <>
        <button type="button" onClick={() => setOpen(!open)}>
          {open ? 'Close' : 'Open'}
        </button>
        {open && <LiveActivityForm liveActivity={liveActivity} {...props} />}
      </>
    )
  }
  render(<Sheet />, { wrapper: ToastProvider })
  return { ...props, toggle: () => userEvent.click(screen.getByRole('button', { name: /^(Close|Open)$/ })) }
}

describe('LiveActivityForm: a request that settles after the sheet closed', () => {
  it('says the saved device in a toast', async () => {
    const save = held<ServerSettings>()
    vi.mocked(serverSettings.saveLiveActivity).mockReturnValue(save.promise)
    const { toggle } = renderClosable(NONE)
    await typeDevice()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await toggle()
    await act(async () => save.resolve(settings(CONNECTED)))
    expect(await findToastOnPage('Device saved for Live Activities')).toBeInTheDocument()
  })

  it('says a test shown in a toast', async () => {
    const test = held<ServerSettings>()
    vi.mocked(serverSettings.testLiveActivity).mockReturnValue(test.promise)
    const { toggle } = renderClosable(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    await toggle()
    await act(async () => test.resolve(settings(CONNECTED)))
    expect(await findToastOnPage(TEST_SHOWN)).toBeInTheDocument()
  })

  it('names the test in the toast for a test that failed', async () => {
    const test = held<ServerSettings>()
    vi.mocked(serverSettings.testLiveActivity).mockReturnValue(test.promise)
    const { toggle } = renderClosable(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    await toggle()
    await act(async () => test.reject(error(409, 'not-configured')))
    expect(await findToastOnPage('Couldn’t show the test Live Activity. Try again.')).toBeInTheDocument()
  })

  it('hands turning off on, which says it itself', async () => {
    const off = held<ServerSettings>()
    vi.mocked(serverSettings.forgetLiveActivity).mockReturnValue(off.promise)
    const { onTurnedOff, toggle } = renderClosable(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await toggle()
    await act(async () => off.resolve(settings(NONE)))
    expect(onTurnedOff).toHaveBeenCalledWith(settings(NONE))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('hands a refused device on and says it in a toast', async () => {
    const test = held<ServerSettings>()
    vi.mocked(serverSettings.testLiveActivity).mockReturnValue(test.promise)
    const { onRefused, toggle } = renderClosable(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    await toggle()
    await act(async () => test.reject(error(422, 'device-rejected')))
    expect(onRefused).toHaveBeenCalledWith('device', DEVICE)
    expect(await findToastOnPage(DEVICE_REFUSED)).toBeInTheDocument()
  })

  it.each([
    [new TypeError('Failed to fetch'), KINOPEER],
    [error(409, 'not-configured'), 'Couldn’t save Live Activity. Try again.'],
    [error(422, 'invalid-key'), INVALID],
  ])('says a failed save in a toast, naming Live Activity where the sheet wouldn’t: %s', async (failure, message) => {
    const save = held<ServerSettings>()
    vi.mocked(serverSettings.saveLiveActivity).mockReturnValue(save.promise)
    const { toggle } = renderClosable(NONE)
    await typeDevice()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await toggle()
    await act(async () => save.reject(failure))
    expect(await findToastOnPage(message)).toBeInTheDocument()
  })

  it('shows a test from the sheet closed as busy in the one opened again, which then takes its outcome and sends nothing more', async () => {
    const test = held<ServerSettings>()
    vi.mocked(serverSettings.testLiveActivity).mockReturnValue(test.promise)
    const { toggle } = renderClosable(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    await toggle()
    await toggle()
    expect(screen.getByRole('button', { name: 'Show a test Live Activity' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    expect(serverSettings.testLiveActivity).toHaveBeenCalledTimes(1)
    await act(async () => test.reject(error(502, 'unreachable')))
    expect(await screen.findByRole('alert', { name: saying(UNREACHABLE) })).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('opens again at the form of another device on its way, which takes its refusal', async () => {
    const save = held<ServerSettings>()
    vi.mocked(serverSettings.saveLiveActivity).mockReturnValue(save.promise)
    const { toggle } = renderClosable(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Use another device' }))
    await typeDevice()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await toggle()
    await toggle()
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await act(async () => save.reject(error(422, 'invalid-key')))
    expect(screen.getByLabelText('Token')).toHaveAccessibleDescription(INVALID)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('opens again at the first device on its way with nothing to cancel to', async () => {
    vi.mocked(serverSettings.saveLiveActivity).mockReturnValue(pending())
    const { toggle } = renderClosable(NONE)
    await typeDevice()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await toggle()
    await toggle()
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  it('opens again at the device when a test is on its way', async () => {
    vi.mocked(serverSettings.testLiveActivity).mockReturnValue(pending())
    const { toggle } = renderClosable(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    await toggle()
    await toggle()
    expect(screen.queryByLabelText('Device ID')).not.toBeInTheDocument()
  })
})

describe('LiveActivityForm in usage statistics', () => {
  const setUp = () => vi.mocked(captureUsage).mock.calls.filter(([event]) => event === 'notifications_set_up').map(([, properties]) => properties)

  it('counts Live Activities set up once a device is saved, not a save the server refused or a test', async () => {
    vi.mocked(serverSettings.saveLiveActivity).mockRejectedValueOnce(error(502, 'unreachable')).mockResolvedValueOnce(settings(CONNECTED))
    vi.mocked(serverSettings.testLiveActivity).mockResolvedValue(settings(CONNECTED))
    const { rerender } = renderForm(NONE)
    await typeDevice()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(UNREACHABLE)
    expect(setUp()).toStrictEqual([])

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByLabelText('Device ID')).toHaveValue('')
    expect(setUp()).toStrictEqual([{ channel: 'live_activities' }])
    rerender(CONNECTED)
    await userEvent.click(screen.getByRole('button', { name: 'Show a test Live Activity' }))
    await screen.findByRole('status', { name: saying(TEST_SHOWN) })
    expect(setUp()).toStrictEqual([{ channel: 'live_activities' }])
  })
})
