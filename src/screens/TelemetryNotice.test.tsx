import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { type TelemetryStatus } from '../api/settings'
import { takeTelemetry, telemetryEpoch } from '../api/settings/telemetryState'
import { PRIVACY_URL } from '../lib/links'
import { Route, Routes, useLocation } from 'react-router'
import { renderWithRouter } from '../test/render'
import { TelemetryNotice } from './TelemetryNotice'

let fetchMock: Mock<typeof fetch>

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

const status = (on: { errors: boolean; usage: boolean }, noticed: boolean): TelemetryStatus => ({
  errors: { on: on.errors, source: null },
  usage: { on: on.usage, source: 'saved' },
  installId: null,
  noticed,
})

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
  it('says nothing until the settings say whether it was dismissed, then tells what’s sent, with a link to where', () => {
    renderWithRouter(<TelemetryNotice />)
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
    said(status({ errors: true, usage: true }, false))
    expect(screen.getByText(NOTE)).toBeInTheDocument()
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
    said(status({ errors: true, usage: true }, false))
    await userEvent.click(screen.getByRole('link', { name: 'Privacy settings' }))
    expect(screen.getByRole('status', { name: 'Sent to' })).toHaveTextContent('/settings {"privacy":true}')
  })

  it('isn’t shown once dismissed, nor while both switches are off, but is with either on', () => {
    renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, true))
    expect(gotIt()).not.toBeInTheDocument()
    said(status({ errors: false, usage: false }, false))
    expect(gotIt()).not.toBeInTheDocument()
    said(status({ errors: false, usage: true }, false))
    expect(gotIt()).toBeInTheDocument()
    said(status({ errors: true, usage: false }, false))
    expect(gotIt()).toBeInTheDocument()
  })

  it('goes at once on Got it, and has the server keep it dismissed', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, false))
    await userEvent.click(gotIt()!)
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/settings/telemetry/noticed', expect.objectContaining({ method: 'PUT' }))
  })

  it('stays gone for this visit when the server didn’t keep it, saying nothing', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    // The settings asked after it, which still say it wasn't kept.
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    const { unmount } = renderWithRouter(<TelemetryNotice />)
    said(status({ errors: true, usage: true }, false))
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
