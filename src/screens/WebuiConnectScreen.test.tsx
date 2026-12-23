import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as webui from '../api/qbittorrent/webui'
import * as settings from '../api/settings'
import { QbittorrentError, unreachable } from '../api/qbittorrent'
import { ToastProvider } from '../components/Toast'
import { namesTheFailedLink } from '../test/failedLinks'
import { saying } from '../test/render'
import { timeoutReason } from '../logic/withTimeout'
import { WebuiConnectScreen } from './WebuiConnectScreen'
import { PRIVACY_URL } from '../lib/links'

vi.mock('../api/qbittorrent/webui', () => ({ logIn: vi.fn() }))
vi.mock('../api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof settings>()),
  dismissTelemetry: vi.fn(),
}))

const logIn = vi.mocked(webui.logIn)

beforeEach(() => {
  vi.stubGlobal('__WEBUI__', true)
  logIn.mockReset()
  vi.mocked(settings.dismissTelemetry).mockResolvedValue()
})

async function fillAndSubmit(username = 'admin', password = 'secret') {
  await userEvent.type(screen.getByRole('textbox', { name: 'Username' }), username)
  await userEvent.type(screen.getByLabelText('Password'), password)
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('WebuiConnectScreen', () => {
  it('tells a new install that Kinopeer sends telemetry, with a link to what’s sent', () => {
    render(<WebuiConnectScreen onRetry={() => {}} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    expect(screen.getByText(/^Kinopeer sends error reports and usage statistics/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /What’s sent and where/ })).toHaveAttribute('href', PRIVACY_URL)
  })

  it("asks for qBittorrent's login in fields a password manager fills, and nothing about an address or Kinopeer's server", () => {
    render(<WebuiConnectScreen onRetry={() => {}} onSignedIn={() => {}} />, { wrapper: ToastProvider })

    expect(screen.getByRole('heading', { name: 'Sign in to qBittorrent' })).toBeInTheDocument()
    expect(screen.getByText('Kinopeer runs in qBittorrent’s Web UI: sign in with its username and password.')).toBeInTheDocument()
    const username = screen.getByRole('textbox', { name: 'Username' })
    expect(username).toHaveAttribute('autocomplete', 'username')
    expect(username).toBeRequired()
    expect(username).toHaveAttribute('spellcheck', 'false')
    const password = screen.getByLabelText('Password')
    expect(password).toHaveAttribute('type', 'password')
    expect(password).toHaveAttribute('autocomplete', 'current-password')
    expect(password).toBeRequired()
    expect(password.closest('form')).toBe(username.closest('form'))
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /find/i })).not.toBeInTheDocument()
    // No error before a login is sent.
    expect(username).not.toHaveAttribute('aria-invalid')
    expect(password).not.toHaveAttribute('aria-invalid')
    expect(password).not.toHaveAccessibleDescription()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('signs in and checks the session again, which brings the app', async () => {
    logIn.mockResolvedValue('ok')
    const onRetry = vi.fn()
    const onSignedIn = vi.fn()
    render(<WebuiConnectScreen onRetry={onRetry} onSignedIn={onSignedIn} />, { wrapper: ToastProvider })
    await fillAndSubmit('admin', 'secret')

    expect(logIn).toHaveBeenCalledWith('admin', 'secret')
    // App checks the session again from here, and may offer to set a permanent password (#800).
    expect(onSignedIn).toHaveBeenCalledExactlyOnceWith('admin', 'secret')
    expect(onRetry).not.toHaveBeenCalled()
  })

  it('has the install told about telemetry, so Downloads needs no line about it, once signed in under its line, not on a wrong login', async () => {
    logIn.mockResolvedValueOnce('invalid').mockResolvedValueOnce('ok')
    render(<WebuiConnectScreen onRetry={vi.fn()} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    await fillAndSubmit()
    expect(settings.dismissTelemetry).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(settings.dismissTelemetry).toHaveBeenCalledOnce()
  })

  it('keeps the page where it is as the form is sent, rather than letting the browser submit it', () => {
    logIn.mockReturnValue(new Promise(() => {}))
    render(<WebuiConnectScreen onRetry={() => {}} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    // fireEvent answers false when the handler prevented the browser's own submit.
    expect(fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')!)).toBe(false)
  })

  it('shows a wrong login on the password field, and clears it as the login changes', async () => {
    logIn.mockResolvedValue('invalid')
    const onRetry = vi.fn()
    const onSignedIn = vi.fn()
    render(<WebuiConnectScreen onRetry={onRetry} onSignedIn={onSignedIn} />, { wrapper: ToastProvider })
    await fillAndSubmit()

    const password = screen.getByLabelText('Password')
    await waitFor(() => expect(password).toHaveAccessibleDescription('Wrong username or password'))
    expect(password).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('textbox', { name: 'Username' })).toHaveAttribute('aria-invalid', 'true')
    expect(onRetry).not.toHaveBeenCalled()
    expect(onSignedIn).not.toHaveBeenCalled()
    // The button works again for the next try.
    expect(screen.getByRole('button', { name: 'Sign in' })).not.toHaveAttribute('aria-busy', 'true')

    await userEvent.type(password, 'x')
    expect(password).not.toHaveAccessibleDescription()
    expect(password).not.toHaveAttribute('aria-invalid')

    // The username clears it too.
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(password).toHaveAccessibleDescription('Wrong username or password'))
    await userEvent.type(screen.getByRole('textbox', { name: 'Username' }), 'x')
    expect(password).not.toHaveAccessibleDescription()
  })

  it('says after a refused login that the temporary password changes with each start and where it is, while the next one is typed (#830)', async () => {
    const hint = saying('qBittorrent makes up a new temporary password each time it starts, until you set a permanent one. It’s in qBittorrent’s log.')
    logIn.mockResolvedValueOnce('invalid').mockResolvedValueOnce('banned')
    render(<WebuiConnectScreen onRetry={() => {}} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    expect(screen.queryByRole('status', { name: hint })).not.toBeInTheDocument()
    await fillAndSubmit()
    expect(await screen.findByRole('status', { name: hint })).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Password'), 'x')
    expect(screen.getByRole('status', { name: hint })).toBeInTheDocument()

    // A ban isn't about which password it was.
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert', { name: saying(/Too many failed attempts/) })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: hint })).not.toBeInTheDocument()
  })

  it('takes the word about the temporary password back when qBittorrent doesn’t answer the next login (#830)', async () => {
    logIn.mockResolvedValueOnce('invalid').mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<WebuiConnectScreen onRetry={() => {}} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    await fillAndSubmit()
    expect(await screen.findByRole('status', { name: saying(/temporary password/) })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert', { name: saying('qBittorrent isn’t answering') })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying(/temporary password/) })).not.toBeInTheDocument()
  })

  it('explains a ban', async () => {
    logIn.mockResolvedValue('banned')
    render(<WebuiConnectScreen onRetry={() => {}} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    await fillAndSubmit()
    const ban = saying('Too many failed attempts. qBittorrent has blocked this address for a while.')
    expect(await screen.findByRole('alert', { name: ban })).toBeInTheDocument()
    // Typing doesn't lift a ban: only a login does.
    await userEvent.type(screen.getByLabelText('Password'), 'x')
    expect(screen.getByRole('alert', { name: ban })).toBeInTheDocument()
  })

  it('takes the last failure back while the next login is on its way', async () => {
    logIn.mockResolvedValueOnce('banned').mockReturnValueOnce(new Promise(() => {}))
    render(<WebuiConnectScreen onRetry={() => {}} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    await fillAndSubmit()
    expect(await screen.findByRole('alert', { name: saying(/Too many failed attempts/) })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.queryByRole('alert', { name: saying(/Too many failed attempts/) })).not.toBeInTheDocument()
  })

  it('says qBittorrent didn’t answer when nothing did or the login’s time ran out, and that it refused otherwise', async () => {
    logIn
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      // The login's time limit aborts it, with its reason, as fetch rejects.
      .mockRejectedValueOnce(timeoutReason())
      .mockRejectedValueOnce(new QbittorrentError('qBittorrent responded 500', 500))
    render(<WebuiConnectScreen onRetry={() => {}} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    await fillAndSubmit()
    const noAnswer = await screen.findByRole('alert', { name: saying('qBittorrent isn’t answering') })
    expect(noAnswer).toHaveTextContent('Check that qBittorrent is running and its Web UI is on.')

    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(logIn).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('alert', { name: saying('qBittorrent isn’t answering') })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert', { name: saying('qBittorrent didn’t sign you in. Try again.') })).toBeInTheDocument()
    expect(screen.queryByRole('alert', { name: saying('qBittorrent isn’t answering') })).not.toBeInTheDocument()
  })

  it('sends one login at a time', async () => {
    let answer: (result: webui.LogInResult) => void = () => {}
    logIn.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    render(<WebuiConnectScreen onRetry={() => {}} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    await fillAndSubmit()
    await userEvent.type(screen.getByLabelText('Password'), '{Enter}')
    expect(logIn).toHaveBeenCalledOnce()
    answer('invalid')
    await waitFor(() => expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('Wrong username or password'))
  })

  it('shows who didn’t answer the session check, or a qBittorrent too old, in place of the form', async () => {
    const onRetry = vi.fn()
    const { rerender } = render(<WebuiConnectScreen unreachable="qbittorrent" onRetry={onRetry} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    expect(screen.getByRole('heading', { name: 'qBittorrent isn’t answering' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledOnce()

    rerender(<WebuiConnectScreen unsupported="5.1.4" onRetry={onRetry} onSignedIn={() => {}} />)
    expect(screen.getByRole('heading', { name: 'qBittorrent 5.1.4 is too old' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})

namesTheFailedLink('The WebUI build’s connect screen, when the session check fails', {
  service: 'qbittorrent',
  builds: ['webui'],
  // As the session reads the check's failure (useQbitSession).
  show: async (error) => {
    render(<WebuiConnectScreen unreachable={unreachable(error)} onRetry={() => {}} onSignedIn={() => {}} />, { wrapper: ToastProvider })
    return screen.getByRole('main')
  },
  says: { kinopeer: 'Kinopeer isn’t answering', service: 'qBittorrent isn’t answering' },
})
