import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as settings from '../api/settings'
import { getWebuiUsername } from '../api/qbittorrent/webui'
import { QbittorrentError, UnauthorizedError } from '../api/qbittorrent/errors'
import { SettingsError, type ServerSettings } from '../api/settings'
import { ToastProvider } from '../components/Toast'
import { SERVER_SETTINGS } from '../test/fixtures'
import { findToastOnPage, saying } from '../test/render'
import { QbittorrentPasswordScreen } from './QbittorrentPasswordScreen'

vi.mock('../api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof settings>()),
  setQbittorrentPassword: vi.fn(),
}))

vi.mock('../api/qbittorrent/webui', () => ({ getWebuiUsername: vi.fn() }))

const setQbittorrentPassword = vi.mocked(settings.setQbittorrentPassword)

beforeEach(() => {
  vi.mocked(getWebuiUsername).mockReset()
  setQbittorrentPassword.mockResolvedValue()
})

function renderScreen() {
  const onDone = vi.fn()
  const onSessionEnded = vi.fn()
  const signIn = vi.fn(async (): Promise<ServerSettings> => SERVER_SETTINGS)
  render(<QbittorrentPasswordScreen username="admin" password="tmpPass1" signIn={signIn} onDone={onDone} onSessionEnded={onSessionEnded} />, {
    wrapper: ToastProvider,
  })
  return { onDone, onSessionEnded, signIn }
}

async function setPassword() {
  await userEvent.type(screen.getByLabelText('New password'), 'battery staple')
  await userEvent.type(screen.getByLabelText('Repeat the password'), 'battery staple')
  await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
}

describe('QbittorrentPasswordScreen', () => {
  it('says when the password is needed, and goes on at It’s permanent already without setting one', async () => {
    const { onDone } = renderScreen()
    expect(screen.getByRole('heading', { name: 'Set qBittorrent’s password' })).toBeInTheDocument()
    expect(screen.getByText(/temporary password from qBittorrent’s log/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'It’s permanent already' }))
    expect(onDone).toHaveBeenCalledOnce()
    expect(setQbittorrentPassword).not.toHaveBeenCalled()
  })

  it('says the password is set and goes on', async () => {
    const { onDone } = renderScreen()
    // The password just signed in with is the current one, sent without asking.
    expect(screen.queryByLabelText('Current qBittorrent password')).not.toBeInTheDocument()
    await setPassword()
    expect(setQbittorrentPassword).toHaveBeenCalledExactlyOnceWith('tmpPass1', 'battery staple')
    expect(await findToastOnPage('qBittorrent’s password is set. Kinopeer signs in with it from now on.')).toBeInTheDocument()
    expect(onDone).toHaveBeenCalledOnce()
  })

  /** Signs in on the form that takes the step's place, once it says why. */
  async function signInAgain(why: RegExp) {
    expect(await screen.findByRole('heading', { name: 'Connect qBittorrent' })).toBeInTheDocument()
    expect(screen.getByRole('alert', { name: saying(why) })).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Username' }), 'admin')
    await userEvent.type(screen.getByLabelText('Password'), 'battery staple')
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
  }

  it('asks for qBittorrent’s login again when Kinopeer couldn’t keep the password set, and goes on once it’s saved', async () => {
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(500, 'not-kept'))
    const { onDone, signIn } = renderScreen()
    await setPassword()
    expect(onDone).not.toHaveBeenCalled()
    await signInAgain(/qBittorrent took the new password, but Kinopeer couldn’t keep it/)
    expect(signIn).toHaveBeenCalledWith('admin', 'battery staple')
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('asks for qBittorrent’s login again when qBittorrent refused it, and offers the password again once it’s saved, since none was set (#830)', async () => {
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(409, 'login-rejected'))
    const { onDone, signIn } = renderScreen()
    await setPassword()
    await signInAgain(/qBittorrent didn’t accept the login Kinopeer has/)
    expect(signIn).toHaveBeenCalledWith('admin', 'battery staple')
    expect(await screen.findByRole('heading', { name: 'Set qBittorrent’s password' })).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  describe('in the WebUI build', () => {
    beforeEach(() => vi.stubGlobal('__WEBUI__', true))

    it('says the password set is the one this person signs in with, and goes on', async () => {
      const { onDone } = renderScreen()
      await setPassword()
      expect(await findToastOnPage('Password changed. Sign in to qBittorrent with it from now on.')).toBeInTheDocument()
      expect(onDone).toHaveBeenCalledOnce()
    })

    it('files the password under qBittorrent’s own username when no login was typed here (#830)', async () => {
      vi.mocked(getWebuiUsername).mockResolvedValue('kino')
      const { container } = render(<QbittorrentPasswordScreen signIn={vi.fn()} onDone={() => {}} onSessionEnded={() => {}} />, { wrapper: ToastProvider })
      await vi.waitFor(() => expect(container.querySelector('input[autocomplete="username"]')).toHaveValue('kino'))
      // The session is qBittorrent's: no current password to ask for.
      expect(screen.queryByLabelText('Current qBittorrent password')).not.toBeInTheDocument()
    })

    it('asks qBittorrent for no username after a login typed here', () => {
      renderScreen()
      expect(getWebuiUsername).not.toHaveBeenCalled()
      expect(document.querySelector('input[autocomplete="username"]')).toHaveValue('admin')
    })

    it('hands the app qBittorrent’s session that ended while the step showed, saying nothing went wrong with the password', async () => {
      setQbittorrentPassword.mockRejectedValueOnce(new UnauthorizedError())
      const { onDone, onSessionEnded } = renderScreen()
      await setPassword()
      await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledOnce())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(onDone).not.toHaveBeenCalled()
    })

    it('says another refusal of qBittorrent’s on the step, with the session left as it is', async () => {
      setQbittorrentPassword.mockRejectedValueOnce(new QbittorrentError('qBittorrent responded 500', 500))
      const { onDone, onSessionEnded } = renderScreen()
      await setPassword()
      expect(await screen.findByRole('alert', { name: saying('qBittorrent didn’t take the new password. Try again.') })).toBeInTheDocument()
      expect(onSessionEnded).not.toHaveBeenCalled()
      expect(onDone).not.toHaveBeenCalled()
    })
  })
})
