import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QbittorrentError } from '../api/qbittorrent'
import * as settings from '../api/settings'
import { SettingsError } from '../api/settings'
import { getSettings, resetSettings } from '../settings/settings'
import { namesTheFailedLink } from '../test/failedLinks'
import { saying } from '../test/render'
import { QbittorrentPasswordForm } from './QbittorrentPasswordForm'

vi.mock('../api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof settings>()),
  setQbittorrentPassword: vi.fn(),
}))

const setQbittorrentPassword = vi.mocked(settings.setQbittorrentPassword)

beforeEach(() => {
  localStorage.clear()
  resetSettings()
  setQbittorrentPassword.mockResolvedValue()
})

function renderForm(props: Partial<Parameters<typeof QbittorrentPasswordForm>[0]> = {}) {
  const onChanged = vi.fn()
  const onLoginNeeded = vi.fn()
  render(<QbittorrentPasswordForm onChanged={onChanged} onLoginNeeded={onLoginNeeded} {...props} />)
  return { onChanged, onLoginNeeded }
}

async function set(current: string, password: string, repeat = password) {
  if (current) await userEvent.type(screen.getByLabelText('Current qBittorrent password'), current)
  await userEvent.type(screen.getByLabelText('New password'), password)
  await userEvent.type(screen.getByLabelText('Repeat the password'), repeat)
  await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
}

describe('QbittorrentPasswordForm', () => {
  it('sets the password after the current one, saying it changes for whatever else signs in to qBittorrent', async () => {
    const { onChanged } = renderForm({ username: 'admin' })
    // Under the fields, as a hint: whatever else signs in to qBittorrent takes the new one.
    expect(screen.getByLabelText('Repeat the password')).toHaveAccessibleDescription(/changes in qBittorrent itself: its Web UI and other apps will sign in with the new one/)
    // Filed under the username by the browser's password manager, the new one as a new password.
    expect(document.querySelector('input[autocomplete="username"]')).toHaveValue('admin')
    expect(screen.getByLabelText('New password')).toHaveAttribute('autocomplete', 'new-password')
    expect(screen.getByLabelText('Current qBittorrent password')).toHaveAttribute('autocomplete', 'current-password')

    await set('tmpPass1', 'battery staple')
    expect(setQbittorrentPassword).toHaveBeenCalledExactlyOnceWith('tmpPass1', 'battery staple')
    expect(onChanged).toHaveBeenCalledOnce()
  })

  it('counts a password set anywhere as the answer to the offer of one, and a refused one not (#830)', async () => {
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(409, 'login-rejected'))
    const { onLoginNeeded, onChanged } = renderForm({ knownCurrent: 'tmpPass1' })
    await set('', 'battery staple')
    expect(onLoginNeeded).toHaveBeenCalledWith('login-rejected')
    expect(getSettings().passwordOfferAnswered).toBe(false)

    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
    expect(onChanged).toHaveBeenCalledOnce()
    expect(getSettings().passwordOfferAnswered).toBe(true)
  })

  it('asks for the current password, then qBittorrent’s 6 characters, then the same password twice, before sending anything', async () => {
    renderForm()
    const clear = async () => {
      for (const label of ['Current qBittorrent password', 'New password', 'Repeat the password']) await userEvent.clear(screen.getByLabelText(label))
    }
    await set('', 'battery staple')
    expect(screen.getByLabelText('Current qBittorrent password')).toHaveAccessibleDescription(/Enter your current password/)

    await clear()
    await set('tmpPass1', '12345')
    expect(screen.getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true')

    await clear()
    await set('tmpPass1', '123456', '123457')
    expect(screen.getByLabelText('Repeat the password')).toHaveAccessibleDescription('The passwords don’t match')
    expect(setQbittorrentPassword).not.toHaveBeenCalled()
  })

  it('says a wrong current password on its field, and how long to wait once the server locks it', async () => {
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(422, 'invalid-password'))
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(422, 'invalid-password', undefined, { retryAfterMs: 15 * 60_000 }))
    renderForm()
    await set('wrong1', 'battery staple')
    const current = screen.getByLabelText('Current qBittorrent password')
    expect(current).toHaveAccessibleDescription(/Wrong password/)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
    expect(await screen.findByRole('alert', { name: saying('Too many wrong passwords. Try again in 15 minutes.') })).toBeInTheDocument()
  })

  it('shows no error before a try, and takes a field’s back as that field is typed in', async () => {
    renderForm()
    for (const label of ['Current qBittorrent password', 'New password', 'Repeat the password'])
      expect(screen.getByLabelText(label)).not.toHaveAttribute('aria-invalid', 'true')

    const current = screen.getByLabelText('Current qBittorrent password')
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
    expect(current).toHaveAttribute('aria-invalid', 'true')
    await userEvent.type(current, 'w')
    expect(current).not.toHaveAttribute('aria-invalid', 'true')

    const password = screen.getByLabelText('New password')
    await userEvent.type(password, '12345')
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
    expect(password).toHaveAttribute('aria-invalid', 'true')
    await userEvent.type(password, '6')
    expect(password).not.toHaveAttribute('aria-invalid', 'true')

    const repeat = screen.getByLabelText('Repeat the password')
    await userEvent.type(repeat, '12345')
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
    expect(repeat).toHaveAttribute('aria-invalid', 'true')
    await userEvent.type(repeat, '6')
    expect(repeat).not.toHaveAttribute('aria-invalid', 'true')

    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(422, 'invalid-password', undefined, { retryAfterMs: 15 * 60_000 }))
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
    expect(await screen.findByRole('alert', { name: saying(/Try again in 15 minutes/) })).toBeInTheDocument()
    expect(current).toHaveAttribute('aria-invalid', 'true')
    // Another password typed: the refusal and its wait were for the one before.
    await userEvent.type(current, 'x')
    expect(current).not.toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    // A banner is about the server, not a field: typing keeps it.
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(502, 'not-taken'))
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
    await screen.findByRole('alert', { name: saying(/didn’t take the new password/) })
    await userEvent.type(password, '7')
    expect(screen.getByRole('alert', { name: saying(/didn’t take the new password/) })).toBeInTheDocument()
  })

  it('takes the field of the password signed in with back as it’s typed in, and says the wait where that refusal locked it', async () => {
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(422, 'invalid-password', undefined, { retryAfterMs: 15 * 60_000 }))
    renderForm({ knownCurrent: 'tmpPass1' })
    await set('', 'battery staple')
    const current = await screen.findByLabelText('Current qBittorrent password')
    expect(current).toHaveAccessibleDescription(/The password you signed in with no longer works/)
    expect(screen.getByRole('alert', { name: saying('Too many wrong passwords. Try again in 15 minutes.') })).toBeInTheDocument()
    await userEvent.type(current, 'n')
    expect(current).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('keeps the browser from sending the form itself, which would put the passwords in the address', () => {
    renderForm()
    const form = screen.getByRole('button', { name: 'Set password' }).closest('form')!
    // dispatchEvent answers false once the submit's default was prevented.
    expect(fireEvent.submit(form)).toBe(false)
  })

  it('sends once while a send is on its way, busy, without the last try’s banner', async () => {
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(502, 'not-taken'))
    renderForm()
    await set('tmpPass1', 'battery staple')
    await screen.findByRole('alert')

    let settle = () => {}
    setQbittorrentPassword.mockReturnValueOnce(new Promise<void>((resolve) => (settle = resolve)))
    const button = screen.getByRole('button', { name: 'Set password' })
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(button)
    expect(setQbittorrentPassword).toHaveBeenCalledTimes(2)
    settle()
  })

  it.each([
    [new SettingsError(429, 'throttled', undefined, { retryAfterMs: 60 * 60_000 }), 'Too many wrong passwords. Try again in 1 hour.'],
    [new SettingsError(409, 'no-saved-login'), /login set on its server now/],
    [new SettingsError(409, 'auth-off'), /own sign-in was turned off/],
    [new SettingsError(502, 'unreachable'), 'qBittorrent isn’t answering'],
    [new SettingsError(502, 'unreachable', 'refused'), /Nothing listens on this port: check that qBittorrent is running, the port, and that its Web UI is on/],
    [new SettingsError(502), 'Kinopeer isn’t answering'],
    [new TypeError('Failed to fetch'), 'Kinopeer isn’t answering'],
    [new SettingsError(502, 'not-taken'), 'qBittorrent didn’t take the new password. Try again.'],
    [new SettingsError(503, 'not-configured'), 'Couldn’t set the password. Try again.'],
  ])('says %s in a banner', async (error, text) => {
    setQbittorrentPassword.mockRejectedValueOnce(error)
    const { onChanged, onLoginNeeded } = renderForm()
    await set('tmpPass1', 'battery staple')
    expect(await screen.findByRole('alert', { name: saying(text) })).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
    expect(onLoginNeeded).not.toHaveBeenCalled()
    // The button works again for the next try.
    expect(screen.getByRole('button', { name: 'Set password' })).not.toHaveAttribute('aria-busy', 'true')
  })

  it('says qBittorrent’s own refusal of a short password on the field', async () => {
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(400, 'too-short'))
    renderForm()
    await set('tmpPass1', 'battery staple')
    expect(await screen.findByLabelText('New password')).toHaveAttribute('aria-invalid', 'true')
  })

  it.each(['not-kept', 'login-rejected'] as const)('hands the caller the login to ask for when the server answers %s', async (code) => {
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(code === 'not-kept' ? 500 : 409, code))
    const { onChanged, onLoginNeeded } = renderForm()
    await set('tmpPass1', 'battery staple')
    expect(onLoginNeeded).toHaveBeenCalledExactlyOnceWith(code)
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('sends only the new password in the WebUI build, where the browser’s session is qBittorrent’s', async () => {
    vi.stubGlobal('__WEBUI__', true)
    const { onChanged } = renderForm()
    expect(screen.queryByLabelText('Current qBittorrent password')).not.toBeInTheDocument()
    await set('', 'battery staple')
    expect(setQbittorrentPassword).toHaveBeenCalledExactlyOnceWith('', 'battery staple')
    expect(onChanged).toHaveBeenCalledOnce()
  })

  it('says qBittorrent didn’t answer in the WebUI build, where the page calls it itself', async () => {
    vi.stubGlobal('__WEBUI__', true)
    setQbittorrentPassword.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderForm()
    await set('', 'battery staple')
    expect(await screen.findByRole('alert', { name: saying('qBittorrent isn’t answering') })).toBeInTheDocument()
  })

  it('says qBittorrent didn’t take it when it refuses the WebUI build’s call', async () => {
    vi.stubGlobal('__WEBUI__', true)
    setQbittorrentPassword.mockRejectedValueOnce(new QbittorrentError('qBittorrent responded 500', 500))
    renderForm()
    await set('', 'battery staple')
    expect(await screen.findByRole('alert', { name: saying('qBittorrent didn’t take the new password. Try again.') })).toBeInTheDocument()
  })
})

describe('QbittorrentPasswordForm with the current password it was handed', () => {
  it('sends it without asking, and asks for it once the server refuses it', async () => {
    setQbittorrentPassword.mockRejectedValueOnce(new SettingsError(422, 'invalid-password')).mockResolvedValueOnce()
    const { onChanged } = renderForm({ knownCurrent: 'tmpPass1' })
    expect(screen.queryByLabelText('Current qBittorrent password')).not.toBeInTheDocument()
    await set('', 'battery staple')
    expect(setQbittorrentPassword).toHaveBeenLastCalledWith('tmpPass1', 'battery staple')

    // Another login was saved meanwhile: the field comes, empty, saying why it came.
    const field = await screen.findByLabelText('Current qBittorrent password')
    expect(field).toHaveValue('')
    expect(field).toHaveAccessibleDescription(/The password you signed in with no longer works/)
    expect(field).not.toHaveAccessibleDescription(/Wrong password/)
    await userEvent.type(field, 'other-pass')
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
    expect(setQbittorrentPassword).toHaveBeenLastCalledWith('other-pass', 'battery staple')
    expect(onChanged).toHaveBeenCalledOnce()
  })
})

namesTheFailedLink('Setting qBittorrent’s password', {
  service: 'qbittorrent',
  show: async (error) => {
    setQbittorrentPassword.mockRejectedValue(error)
    renderForm()
    await set(__WEBUI__ ? '' : 'tmpPass1', 'battery staple')
    return screen.findByRole('alert')
  },
  says: { kinopeer: 'Kinopeer isn’t answering', service: /qBittorrent (isn’t answering|didn’t take the new password)/ },
})
