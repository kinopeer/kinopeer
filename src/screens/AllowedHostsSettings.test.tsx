import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from 'vitest'
import { SERVER_SETTINGS_KEY, type AllowedHostsStatus, type ServerSettings } from '../api/settings'
import { sharedRequests } from '../logic/sharedRequests'
import { SERVER_SETTINGS } from '../test/fixtures'
import { held } from '../test/held'
import { findToastOnPage, renderWithRouter, saying } from '../test/render'
import { AllowedHostsSettings } from './AllowedHostsSettings'

let fetchMock: Mock<typeof fetch>

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

const NONE: AllowedHostsStatus = { any: false, env: [], saved: [], refused: [] }

/** The server's answer to a change: its settings with these allowed addresses. */
const answer = (allowedHosts: AllowedHostsStatus) => Response.json({ ...SERVER_SETTINGS, allowedHosts } satisfies ServerSettings)

/** What the change sent, as the server reads it. */
const sent = (call = 0) => {
  const [url, init] = fetchMock.mock.calls[call]
  return { url, method: init?.method, body: JSON.parse(String(init?.body)) as unknown }
}

const list = () => within(screen.getByRole('list', { name: 'Allowed addresses' }))
const refused = () => within(screen.getByRole('list', { name: 'Addresses Kinopeer didn’t open at' }))

describe('AllowedHostsSettings', () => {
  it('lists the environment’s entries, which it can’t change, and the saved ones, which it can remove', () => {
    renderWithRouter(<AllowedHostsSettings hosts={{ ...NONE, env: ['kino.example.com'], saved: ['.tail1234.ts.net'] }} />)

    const fromEnv = list().getByText('kino.example.com').closest('li') as HTMLElement
    expect(within(fromEnv).getByText('Set on the Kinopeer server')).toBeInTheDocument()
    expect(within(fromEnv).queryByRole('button')).not.toBeInTheDocument()
    expect(list().getByRole('button', { name: 'Remove .tail1234.ts.net' })).toBeInTheDocument()
    expect(list().getByRole('button', { name: /Add address/ })).toHaveTextContent('A Tailscale name or a proxy’s domain')
    expect(screen.getByText(/An address starting with a dot allows every name under it/)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Addresses Kinopeer didn’t open at' })).not.toBeInTheDocument()
  })

  it('offers each name refused lately, saying when, with a warning to allow only one of your own', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    vi.setSystemTime(10 * 60_000)
    renderWithRouter(<AllowedHostsSettings hosts={{ ...NONE, refused: [{ name: 'machine.tail1234.ts.net', at: 5 * 60_000 }] }} />)

    const row = refused().getByText('machine.tail1234.ts.net').closest('li') as HTMLElement
    expect(within(row).getByText('Didn’t open 5 min ago')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Allow machine.tail1234.ts.net' })).toBeInTheDocument()
    expect(screen.getByText(/Allow only one you opened it at yourself/)).toBeInTheDocument()
  })

  it('allows a refused name with one tap, keeping the answer as the page’s settings', async () => {
    fetchMock.mockResolvedValueOnce(answer({ ...NONE, saved: ['machine.tail1234.ts.net'] }))
    renderWithRouter(<AllowedHostsSettings hosts={{ ...NONE, refused: [{ name: 'machine.tail1234.ts.net', at: Date.now() }] }} />)

    await userEvent.click(refused().getByRole('button', { name: 'Allow machine.tail1234.ts.net' }))

    expect(sent()).toEqual({ url: '/api/settings/allowed-hosts', method: 'PATCH', body: { add: 'machine.tail1234.ts.net' } })
    expect(await findToastOnPage('Address allowed')).toBeInTheDocument()
    expect(sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.allowedHosts?.saved).toEqual(['machine.tail1234.ts.net'])
  })

  it('removes a saved entry', async () => {
    fetchMock.mockResolvedValueOnce(answer(NONE))
    renderWithRouter(<AllowedHostsSettings hosts={{ ...NONE, saved: ['.tail1234.ts.net'] }} />)

    await userEvent.click(list().getByRole('button', { name: 'Remove .tail1234.ts.net' }))

    expect(sent().body).toEqual({ remove: '.tail1234.ts.net' })
    expect(await findToastOnPage('Address removed')).toBeInTheDocument()
  })

  it('says how to remove the address the page is open at, which the server keeps', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'in-use' }, { status: 409 }))
    renderWithRouter(<AllowedHostsSettings hosts={{ ...NONE, saved: ['.tail1234.ts.net'] }} />)

    await userEvent.click(list().getByRole('button', { name: 'Remove .tail1234.ts.net' }))

    expect(await findToastOnPage('Kinopeer is open at this address. Open it at your server’s IP address to remove it.')).toBeInTheDocument()
  })

  it('sends one change at a time, holding the other rows while it’s on its way', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    renderWithRouter(<AllowedHostsSettings hosts={{ ...NONE, saved: ['kino.example.com'], refused: [{ name: 'machine.tail1234.ts.net', at: Date.now() }] }} />)

    await userEvent.click(list().getByRole('button', { name: 'Remove kino.example.com' }))

    expect(list().getByRole('button', { name: 'Remove kino.example.com' })).toBeDisabled()
    expect(refused().getByRole('button', { name: 'Allow machine.tail1234.ts.net' })).toBeDisabled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows an Allow on its way on its own button, which a second tap doesn’t send again, and frees the rows once it settles', async () => {
    const request = held<Response>()
    fetchMock.mockReturnValueOnce(request.promise)
    renderWithRouter(<AllowedHostsSettings hosts={{ ...NONE, saved: ['kino.example.com'], refused: [{ name: 'machine.tail1234.ts.net', at: Date.now() }, { name: 'other.example.com', at: Date.now() }] }} />)
    const allow = refused().getByRole('button', { name: 'Allow machine.tail1234.ts.net' })

    await userEvent.click(allow)
    await userEvent.click(allow)

    expect(allow).toHaveAttribute('aria-busy', 'true')
    expect(allow).toBeEnabled()
    expect(refused().getByRole('button', { name: 'Allow other.example.com' })).not.toHaveAttribute('aria-busy')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    request.resolve(answer({ ...NONE, saved: ['machine.tail1234.ts.net'] }))
    expect(await findToastOnPage('Address allowed')).toBeInTheDocument()
    expect(allow).not.toHaveAttribute('aria-busy')
    expect(refused().getByRole('button', { name: 'Allow other.example.com' })).toBeEnabled()
    expect(list().getByRole('button', { name: 'Remove kino.example.com' })).toBeEnabled()
  })

  it('closes the sheet with its close button, sending nothing', async () => {
    renderWithRouter(<AllowedHostsSettings hosts={NONE} />)

    await userEvent.click(list().getByRole('button', { name: /Add address/ }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Add address' })).getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog', { name: 'Add address' })).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('takes the address as typed, with no spelling help, sending it once while on its way, and lets it be sent again after a refusal', async () => {
    const second = held<Response>()
    fetchMock.mockReturnValueOnce(Promise.resolve(Response.json({ error: 'too-broad' }, { status: 422 }))).mockReturnValueOnce(second.promise)
    renderWithRouter(<AllowedHostsSettings hosts={NONE} />)

    await userEvent.click(list().getByRole('button', { name: /Add address/ }))
    const sheet = within(screen.getByRole('dialog', { name: 'Add address' }))
    const field = sheet.getByLabelText('Address')
    expect(field).toHaveAttribute('spellcheck', 'false')
    expect(field).toHaveAttribute('autocorrect', 'off')
    expect(field).toHaveAccessibleDescription(/Such as machine\.tail1234\.ts\.net, or \.tail1234\.ts\.net for every name under it/)
    await userEvent.type(field, '.lan')
    const button = sheet.getByRole('button', { name: 'Allow' })
    await userEvent.click(button)
    expect(await sheet.findByText('Anyone can get a name under a domain this short. Allow one name, such as kino.example.com, or a domain of three parts, such as .tail1234.ts.net.')).toBeInTheDocument()
    expect(button).not.toHaveAttribute('aria-busy')

    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(sheet.queryByText('Anyone can get a name under a domain this short. Allow one name, such as kino.example.com, or a domain of three parts, such as .tail1234.ts.net.')).not.toBeInTheDocument()
    await userEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    second.resolve(answer(NONE))
    expect(await findToastOnPage('Address allowed')).toBeInTheDocument()
  })

  /** Opens the add sheet, types `entry` and sends it, returning the sheet. */
  const sendFromSheet = async (entry: string) => {
    await userEvent.click(list().getByRole('button', { name: /Add address/ }))
    const sheet = within(screen.getByRole('dialog', { name: 'Add address' }))
    await userEvent.type(sheet.getByLabelText('Address'), entry)
    await userEvent.click(sheet.getByRole('button', { name: 'Allow' }))
    return sheet
  }
  const closeSheet = () => userEvent.click(within(screen.getByRole('dialog', { name: 'Add address' })).getByRole('button', { name: 'Close' }))

  it.each([
    ['a refusal', '.lan', Response.json({ error: 'too-broad' }, { status: 422 }), 'Anyone can get a name under a domain this short. Allow one name, such as kino.example.com, or a domain of three parts, such as .tail1234.ts.net.'],
    ['a success', 'kino.example.com', answer({ ...NONE, saved: ['kino.example.com'] }), 'Address allowed'],
  ])('says %s that lands after the sheet closed in a toast', async (_case, entry, response, text) => {
    const request = held<Response>()
    fetchMock.mockReturnValueOnce(request.promise)
    renderWithRouter(<AllowedHostsSettings hosts={NONE} />)

    await sendFromSheet(entry)
    await closeSheet()
    request.resolve(response)

    expect(await findToastOnPage(text)).toBeInTheDocument()
  })

  it('shows an add on its way in the sheet opened again, sending nothing more, and closes it once the server takes it', async () => {
    const request = held<Response>()
    fetchMock.mockReturnValueOnce(request.promise)
    renderWithRouter(<AllowedHostsSettings hosts={NONE} />)

    await sendFromSheet('kino.example.com')
    await closeSheet()
    await userEvent.click(list().getByRole('button', { name: /Add address/ }))
    const sheet = within(screen.getByRole('dialog', { name: 'Add address' }))
    expect(sheet.getByLabelText('Address')).toHaveValue('kino.example.com')
    // What's on its way can't be edited.
    expect(sheet.getByLabelText('Address')).toHaveAttribute('readonly')
    const button = sheet.getByRole('button', { name: 'Allow' })
    expect(button).toHaveAttribute('aria-busy', 'true')
    await userEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    request.resolve(answer({ ...NONE, saved: ['kino.example.com'] }))
    expect(await findToastOnPage('Address allowed')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Add address' })).not.toBeInTheDocument()
  })

  it('says a refusal in the sheet opened again, with the address it sent', async () => {
    const request = held<Response>()
    fetchMock.mockReturnValueOnce(request.promise)
    renderWithRouter(<AllowedHostsSettings hosts={NONE} />)

    await sendFromSheet('.lan')
    await closeSheet()
    await userEvent.click(list().getByRole('button', { name: /Add address/ }))
    const sheet = within(screen.getByRole('dialog', { name: 'Add address' }))
    request.resolve(Response.json({ error: 'too-broad' }, { status: 422 }))

    // Under its field, and not in a toast, which the sheet would show too.
    const field = sheet.getByLabelText('Address')
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'))
    expect(field).toHaveAccessibleDescription(/Anyone can get a name under a domain this short/)
    expect(field).toHaveValue('.lan')
    expect(screen.queryByRole('status', { name: saying(/Anyone can get a name/) })).not.toBeInTheDocument()
  })

  it('adds an address typed in its sheet, which closes once the server takes it', async () => {
    fetchMock.mockResolvedValueOnce(answer({ ...NONE, saved: ['.tail1234.ts.net'] }))
    renderWithRouter(<AllowedHostsSettings hosts={NONE} />)

    await userEvent.click(list().getByRole('button', { name: /Add address/ }))
    const sheet = within(screen.getByRole('dialog', { name: 'Add address' }))
    await userEvent.type(sheet.getByLabelText('Address'), ' .tail1234.ts.net ')
    await userEvent.click(sheet.getByRole('button', { name: 'Allow' }))

    expect(sent().body).toEqual({ add: '.tail1234.ts.net' })
    expect(await findToastOnPage('Address allowed')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Add address' })).not.toBeInTheDocument()
  })

  it.each([
    [{ error: 'invalid-host' }, 400, 'That isn’t an address. Type a name without http:// or a path.'],
    [{ error: 'too-broad' }, 422, 'Anyone can get a name under a domain this short. Allow one name, such as kino.example.com, or a domain of three parts, such as .tail1234.ts.net.'],
    [{ error: 'always-allowed' }, 422, 'Kinopeer always opens at this address.'],
    [{ error: 'unreadable' }, 409, 'Kinopeer can’t read its settings file. Check settings.json in its data folder.'],
    [{ error: 'storage' }, 500, 'The Kinopeer server couldn’t save the change. Check that its data folder is writable.'],
    [{ error: 'not-found' }, 404, 'Couldn’t save. Try again.'],
  ])('says under the field why the server refused %j, until the address is changed', async (body, status, text) => {
    fetchMock.mockResolvedValueOnce(Response.json(body, { status }))
    renderWithRouter(<AllowedHostsSettings hosts={NONE} />)

    await userEvent.click(list().getByRole('button', { name: /Add address/ }))
    const sheet = within(screen.getByRole('dialog', { name: 'Add address' }))
    const field = sheet.getByLabelText('Address')
    await userEvent.type(field, 'x.example')
    await userEvent.click(sheet.getByRole('button', { name: 'Allow' }))

    expect(await sheet.findByText(text)).toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    await userEvent.type(field, 'y')
    expect(field).not.toHaveAttribute('aria-invalid')
  })

  it('says Kinopeer didn’t answer when the request never reached it', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderWithRouter(<AllowedHostsSettings hosts={{ ...NONE, saved: ['kino.example.com'] }} />)

    await userEvent.click(list().getByRole('button', { name: 'Remove kino.example.com' }))

    expect(await findToastOnPage('Couldn’t reach Kinopeer. Try again.')).toBeInTheDocument()
  })
})
