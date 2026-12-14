import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from 'vitest'
import { type TelemetryStatus } from '../api/settings'
import { takeTelemetry, telemetryEpoch } from '../api/settings/telemetryState'
import { PRIVACY_URL } from '../lib/links'
import { Route, Routes, useLocation } from 'react-router'
import { renderWithRouter } from '../test/render'
import { TelemetryNotice } from './TelemetryNotice'

let fetchMock: Mock<typeof fetch>

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  // The sheet shown tells the install (`noticeTelemetry`); the server answers no test but those that say so.
  fetchMock.mockReturnValue(new Promise(() => {}))
  vi.stubGlobal('fetch', fetchMock)
})

/** `dismissed` dismissed the sheet (and so told the install); `noticed` only told it, as the sheet shown does. */
const status = (on: { errors: boolean; usage: boolean }, mark: 'none' | 'noticed' | 'dismissed'): TelemetryStatus => ({
  errors: { on: on.errors, source: null },
  usage: { on: on.usage, source: 'saved' },
  installId: null,
  noticed: mark !== 'none',
  dismissed: mark === 'dismissed',
})

const calls = (path: string) => fetchMock.mock.calls.filter(([url]) => url === path)

/** The switches as an answer of the settings says them, taken as `getServerSettings` takes one. */
const said = (telemetry: TelemetryStatus) => act(() => takeTelemetry(telemetry, telemetryEpoch()))

/** Where a link took the app, with its state. */
function SentTo() {
  const location = useLocation()
  return <output aria-label="Sent to">{`${location.pathname} ${JSON.stringify(location.state)}`}</output>
}

const NOTE = /Kinopeer sends error reports and usage statistics/
const gotIt = () => screen.queryByRole('button', { name: 'Got it' })

describe('TelemetryNotice', () => {
  it('says nothing until the settings say whether it was dismissed, then tells what’s sent in a sheet, with a link to where', () => {
    renderWithRouter(<TelemetryNotice />)
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
    said(status({ errors: true, usage: true }, 'none'))
    expect(within(screen.getByRole('dialog', { name: 'Privacy' })).getByText(NOTE)).toBeInTheDocument()
    expect(gotIt()).toHaveFocus()
    expect(screen.getByRole('link', { name: /What’s sent and where/ })).toHaveAttribute('href', PRIVACY_URL)
    expect(screen.getByRole('link', { name: 'Privacy settings' })).toHaveAttribute('href', '/settings')
    // It comes with Downloads as it opens, not as news to announce over what the screen reader reads.
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('takes the switches’ link to Settings at its Privacy section', async () => {
    renderWithRouter(
      <Routes>
        <Route path="/" element={<TelemetryNotice />} />
        <Route path="/settings" element={<SentTo />} />
      </Routes>,
    )
    said(status({ errors: true, usage: true }, 'noticed'))
    await userEvent.click(screen.getByRole('link', { name: 'Privacy settings' }))
    expect(screen.getByRole('status', { name: 'Sent to' })).toHaveTextContent('/settings {"privacy":true}')
    // Leaving Downloads for the switches closes it, so it doesn't open again on the way back.
    expect(calls('/api/settings/telemetry/dismissed')).toEqual([['/api/settings/telemetry/dismissed', expect.objectContaining({ method: 'PUT' })]])
  })

  it('counts its close button as Got it', async () => {
    renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, 'noticed'))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(calls('/api/settings/telemetry/dismissed')).toHaveLength(1)
  })

  it('slides out on a phone as Got it closes it, then goes', async () => {
    let finish = () => {}
    const slide = { finished: new Promise<void>((resolve) => (finish = resolve)), cancel: vi.fn() }
    Object.defineProperty(HTMLDialogElement.prototype, 'animate', { value: () => slide, configurable: true })
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'animate')
    })
    renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, 'noticed'))
    await userEvent.click(gotIt()!)
    expect(screen.getByText(NOTE)).toBeInTheDocument()
    finish()
    await vi.waitFor(() => expect(screen.queryByText(NOTE)).not.toBeInTheDocument())
  })

  it('counts Escape as Got it', () => {
    renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, 'noticed'))
    // jsdom has no showModal, so no Escape of its own: the cancel event the browser sends for it.
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(calls('/api/settings/telemetry/dismissed')).toHaveLength(1)
  })

  it('stays open when the link to what’s sent opens it in a new tab', async () => {
    renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, 'noticed'))
    const link = screen.getByRole('link', { name: /What’s sent and where/ })
    // jsdom doesn't open the tab; a click that does nothing else is all the sheet sees.
    link.addEventListener('click', (event) => event.preventDefault())
    await userEvent.click(link)
    expect(screen.getByRole('dialog', { name: 'Privacy' })).toBeInTheDocument()
    expect(calls('/api/settings/telemetry/dismissed')).toHaveLength(0)
  })

  it('isn’t shown once dismissed, nor while both switches are off, but is with either on, told or not', () => {
    renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, 'dismissed'))
    expect(gotIt()).not.toBeInTheDocument()
    // Told by the sheet shown on an earlier visit, but not dismissed: it shows on each visit until closed.
    said(status({ errors: true, usage: true }, 'noticed'))
    expect(gotIt()).toBeInTheDocument()
    said(status({ errors: false, usage: false }, 'none'))
    expect(gotIt()).not.toBeInTheDocument()
    said(status({ errors: false, usage: true }, 'none'))
    expect(gotIt()).toBeInTheDocument()
    said(status({ errors: true, usage: false }, 'none'))
    expect(gotIt()).toBeInTheDocument()
  })

  it('tells the install as it shows, so the senders may start, once a visit', () => {
    const { unmount } = renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, 'none'))
    expect(calls('/api/settings/telemetry/noticed')).toEqual([['/api/settings/telemetry/noticed', expect.objectContaining({ method: 'PUT' })]])
    // Downloads opened again, or its other layout, before the settings say it: asked once.
    unmount()
    renderWithRouter(<TelemetryNotice />)
    expect(screen.getByText(NOTE)).toBeInTheDocument()
    expect(calls('/api/settings/telemetry/noticed')).toHaveLength(1)
  })

  it('doesn’t tell the install while it isn’t shown', () => {
    renderWithRouter(<TelemetryNotice />)
    said(status({ errors: false, usage: false }, 'none'))
    expect(fetchMock).not.toHaveBeenCalled()
    // Shown now, so its effect has run: this test's status asks nothing of the server either way.
    said(status({ errors: true, usage: true }, 'noticed'))
    expect(gotIt()).toBeInTheDocument()
  })

  it('tells the install as it shows, then has the server keep it dismissed on Got it, in one visit', async () => {
    renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, 'none'))
    // Its notice still on its way, as right after Downloads opens.
    expect(calls('/api/settings/telemetry/noticed')).toHaveLength(1)
    await userEvent.click(gotIt()!)
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
    expect(calls('/api/settings/telemetry/dismissed')).toEqual([['/api/settings/telemetry/dismissed', expect.objectContaining({ method: 'PUT' })]])
  })

  it('goes at once on Got it, and has the server keep it dismissed', async () => {
    renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, 'noticed'))
    await userEvent.click(gotIt()!)
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
    expect(calls('/api/settings/telemetry/dismissed')).toEqual([['/api/settings/telemetry/dismissed', expect.objectContaining({ method: 'PUT' })]])
  })

  it('stays gone for this visit when the server didn’t keep it, saying nothing', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { unmount } = renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, 'noticed'))
    await userEvent.click(gotIt()!)
    await act(async () => {})
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    // Downloads opened again, or its other layout: still gone.
    unmount()
    renderWithRouter(<TelemetryNotice />)
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
  })
})
