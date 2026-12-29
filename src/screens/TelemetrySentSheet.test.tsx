import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ServerSettings, TelemetryStatus } from '../api/settings'
import { takeTelemetry, telemetryEpoch } from '../api/settings/telemetryState'
import type { ShownEvent } from '../logic/usageCapture'
import { renderWithRouter, saying } from '../test/render'
import { stubShowModal } from '../test/showModal'
import { HeartbeatUnavailableError } from '../api/settings/shownHeartbeat'
import { exampleErrorReport } from '../telemetry/errorReports'
import { loadShownHeartbeat } from '../telemetry/shownHeartbeat'
import { captureUsage, forgetShownUsage, startUsageStatistics } from '../telemetry/usage'
import { MainDataContext, type MainDataStore } from '../torrents/useMainData'
import { ToastProvider } from '../components/Toast'
import { TelemetrySentSheet } from './TelemetrySentSheet'

vi.mock('../telemetry/shownHeartbeat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../telemetry/shownHeartbeat')>()),
  loadShownHeartbeat: vi.fn(),
}))

vi.mock('../telemetry/errorReports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../telemetry/errorReports')>()),
  exampleErrorReport: vi.fn(),
}))

const INSTALL_ID = '6f1c1c0e-2b1a-4c55-9a43-0d3a3f0b9e11'
const ON: TelemetryStatus = { errors: { on: true, source: null }, usage: { on: true, source: null }, installId: INSTALL_ID, noticed: true, dismissed: true }

/** The server's settings, with only what a reset reads. */
const SETTINGS: Omit<ServerSettings, 'telemetry'> = {
  tmdb: { configured: true, source: 'shared', fallback: 'shared' },
  prowlarr: { configured: false, source: null, serverKey: false, address: { source: null } },
  qbittorrent: { configured: true, source: null, address: { source: 'env' } },
  downloads: null,
}

const heartbeat = (sent: boolean, timestamp = new Date().toISOString()): ShownEvent => ({
  ...(sent && { sentAt: new Date().toISOString() }),
  event: { event: 'heartbeat', distinct_id: INSTALL_ID, timestamp, properties: { install_method: 'docker', torrents: '1-10', version: '1.3.0', build: 'server', $process_person_profile: false } },
})

/** The page's usage statistics started and on; gives back a send of what waits. */
function startUsage() {
  const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
  onTestFinished(startUsageStatistics({ consent: { current: () => ({ usage: true, installId: INSTALL_ID }), follow: () => () => {} }, apiKey: 'phc_test', fetch: send }))
  return () => window.dispatchEvent(new Event('pagehide'))
}

function renderSheet(open = true) {
  const onClose = vi.fn()
  const view = render(<TelemetrySentSheet open={open} onClose={onClose} />, { wrapper: ToastProvider })
  return { ...view, onClose, reopen: (next: boolean) => view.rerender(<TelemetrySentSheet open={next} onClose={onClose} />) }
}

const section = (name: string) => screen.getByRole('region', { name })

// What one test's page sent isn't shown in the next's.
beforeEach(() => {
  forgetShownUsage()
})

describe('TelemetrySentSheet', () => {
  it('shows the latest heartbeat as it was sent, with when it went', async () => {
    const shown = heartbeat(true)
    vi.mocked(loadShownHeartbeat).mockResolvedValue(shown)
    renderSheet()
    const daily = section('Daily summary')
    expect(await within(daily).findByText('Sent just now')).toBeInTheDocument()
    const json = within(daily).getByText(/"install_method": "docker"/)
    expect(JSON.parse(json.textContent ?? '')).toEqual(shown.event)
  })

  // Without it "Exactly as it goes out" would promise too much: the country joins the events after they go (#931).
  it('says of the usage statistics that the country is added after, and not of the error report', async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    renderSheet()
    const added = /The country is added after it’s sent, from the IP address\./
    expect(within(section('Daily summary')).getByText(added)).toBeInTheDocument()
    expect(within(section('Usage events')).getByText(added)).toBeInTheDocument()
    expect(within(section('Error report')).queryByText(added)).not.toBeInTheDocument()
    await screen.findByText('Sent just now')
  })

  it("says a heartbeat not sent yet is how it would go", async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(false))
    renderSheet()
    expect(await within(section('Daily summary')).findByText('None sent since Kinopeer started: one goes like this')).toBeInTheDocument()
  })

  it('says the daily summary is on its way while it is, not that nothing is sent', async () => {
    vi.mocked(loadShownHeartbeat).mockReturnValue(new Promise(() => {}))
    renderSheet()
    const daily = section('Daily summary')
    expect(within(daily).getByRole('status', { name: 'Loading the daily summary' })).toBeInTheDocument()
    expect(within(daily).queryByText('This copy of Kinopeer sends no usage statistics.')).not.toBeInTheDocument()
  })

  it('says where the page sends nothing at all', async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(undefined)
    renderSheet()
    expect(await screen.findByText('This copy of Kinopeer sends no usage statistics.')).toBeInTheDocument()
  })

  it('says Kinopeer did not answer with the heartbeat, and asks again on Try again', async () => {
    vi.mocked(loadShownHeartbeat).mockRejectedValueOnce(new HeartbeatUnavailableError()).mockResolvedValueOnce(heartbeat(true))
    renderSheet()
    expect(await screen.findByText('Kinopeer didn’t answer with the daily summary. Try again.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Sent just now')).toBeInTheDocument()
  })

  it("shows the page's usage events, those waiting first, then those sent, the newest first, each as it goes", async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    const flush = startUsage()
    captureUsage('$pageview', { $pathname: '/' })
    flush()
    captureUsage('search_submitted', { type: 'movie', with_year: false })
    renderSheet()
    const [waiting, sent] = within(section('Usage events')).getAllByRole('listitem')
    expect(within(waiting).getByText('Waiting to be sent')).toBeInTheDocument()
    expect(within(sent).getByText('Sent just now')).toBeInTheDocument()
    const json = (item: HTMLElement) => JSON.parse(within(item).getByText(/"event":/).textContent ?? '') as unknown
    expect(json(waiting)).toMatchObject({ event: 'search_submitted', distinct_id: INSTALL_ID, properties: { type: 'movie', with_year: false } })
    expect(json(sent)).toMatchObject({ event: '$pageview', properties: { $pathname: '/' } })
    // The heartbeat's request settles too, so nothing updates after the test.
    await within(section('Daily summary')).findByText('Sent just now')
  })

  it('says when the page has sent no usage events, and nothing about usage statistics being off while on', async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    renderSheet()
    act(() => takeTelemetry(ON, telemetryEpoch()))
    expect(screen.queryByText('Usage statistics aren’t being sent now, so neither the daily summary nor the usage events go out.')).not.toBeInTheDocument()
    expect(within(section('Usage events')).getByText('Nothing sent from this page since it opened.')).toBeInTheDocument()
    await screen.findByText('Sent just now')
  })

  // Whatever keeps the senders from sending: the switch off, the install not yet told, or the settings not known.
  it.each<[string, TelemetryStatus | undefined]>([
    ['usage statistics are off', { ...ON, usage: { on: false, source: 'saved' } }],
    ['the install was not told about telemetry yet', { ...ON, noticed: false }],
    ['the settings are not known', undefined],
  ])('says none of it is sent while %s', async (_, status) => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(false))
    renderSheet()
    act(() => takeTelemetry(status, telemetryEpoch()))
    expect(screen.getByText('Usage statistics aren’t being sent now, so neither the daily summary nor the usage events go out.')).toBeInTheDocument()
    await screen.findByText('None sent since Kinopeer started: one goes like this')
  })

  it('shows the install ID with its reset, disabled until the settings say it; a reset shows the new one, and says it when it isn’t saved (#685)', async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    renderSheet()
    const reset = () => within(section('Install ID')).getByRole('button', { name: /^Reset install ID/ })
    expect(reset()).toHaveAccessibleName(/Now: —$/)
    expect(reset()).toBeDisabled()
    act(() => takeTelemetry(ON, telemetryEpoch()))
    expect(reset()).toBeEnabled()
    expect(reset()).toHaveAccessibleName(new RegExp(`Now: ${INSTALL_ID}$`))
    // The reset's answer and the settings asked after it, which the row then shows.
    const NEW_ID = '0ddba11e-0000-4000-8000-000000000000'
    fetchMock.mockImplementation(() => Promise.resolve(Response.json({ ...SETTINGS, telemetry: { ...ON, installId: NEW_ID } })))
    await userEvent.click(reset())
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'DELETE' })
    await waitFor(() => expect(reset()).toHaveAccessibleName(new RegExp(`Now: ${NEW_ID}$`)))

    fetchMock.mockResolvedValueOnce(Response.json({ error: 'storage' }, { status: 500 }))
    await userEvent.click(reset())
    // In the sheet, which stays open.
    expect(await within(screen.getByRole('dialog', { name: 'Data sent' })).findByRole('status', { name: saying('The Kinopeer server couldn’t save the change. Check that its data folder is writable.') })).toBeInTheDocument()
  })

  it('focuses Close as it opens, not the reset, so a stray Enter or Space resets nothing (#685)', () => {
    vi.mocked(loadShownHeartbeat).mockReturnValue(new Promise(() => {}))
    onTestFinished(stubShowModal())
    renderSheet()
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
  })

  it('asks for the daily summary again after a reset from the sheet, so one that would go shows the new ID', async () => {
    const NEW_ID = '0ddba11e-0000-4000-8000-000000000000'
    const wouldGo = (id: string): ShownEvent => ({ event: { ...heartbeat(false).event, distinct_id: id } })
    vi.mocked(loadShownHeartbeat).mockResolvedValueOnce(wouldGo(INSTALL_ID)).mockResolvedValueOnce(wouldGo(NEW_ID))
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ ...SETTINGS, telemetry: { ...ON, installId: NEW_ID } })))
    vi.stubGlobal('fetch', fetchMock)
    // Known before the sheet opens, as in Settings.
    takeTelemetry(ON, telemetryEpoch())
    renderSheet()
    const daily = section('Daily summary')
    expect(await within(daily).findByText(new RegExp(`"distinct_id": "${INSTALL_ID}"`))).toBeInTheDocument()
    await userEvent.click(within(section('Install ID')).getByRole('button', { name: /^Reset install ID/ }))
    expect(await within(daily).findByText(new RegExp(`"distinct_id": "${NEW_ID}"`))).toBeInTheDocument()
  })

  it('shows an example error report as the scrubber makes it, made with the install ID the reports go with', async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    const report = { event_id: 'e1', transaction: '/settings', user: { id: INSTALL_ID } }
    vi.mocked(exampleErrorReport).mockReturnValue(report)
    takeTelemetry(ON, telemetryEpoch())
    renderSheet()
    const errors = section('Error report')
    expect(within(errors).getByText('An example, not sent')).toBeInTheDocument()
    expect(JSON.parse(within(errors).getByText(/"event_id": "e1"/).textContent ?? '')).toEqual(report)
    expect(exampleErrorReport).toHaveBeenLastCalledWith(INSTALL_ID)
    expect(within(errors).queryByText('Error reports aren’t being sent now, so none goes out.')).not.toBeInTheDocument()
    await screen.findByText('Sent just now')
  })

  it.each<[string, TelemetryStatus | undefined]>([
    ['error reports are off', { ...ON, errors: { on: false, source: 'saved' } }],
    ['the install was not told about telemetry yet', { ...ON, noticed: false }],
    ['the settings are not known', undefined],
  ])('says no error report goes while %s, in its own section', async (_, status) => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    vi.mocked(exampleErrorReport).mockReturnValue({ event_id: 'e1' })
    takeTelemetry(status, telemetryEpoch())
    renderSheet()
    expect(within(section('Error report')).getByText('Error reports aren’t being sent now, so none goes out.')).toBeInTheDocument()
    expect(exampleErrorReport).toHaveBeenLastCalledWith(status ? INSTALL_ID : null)
    await screen.findByText(/Sent just now|None sent/)
  })

  it('says where the page sends no error reports at all', async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    vi.mocked(exampleErrorReport).mockReturnValue(undefined)
    renderSheet()
    expect(within(section('Error report')).getByText('This copy of Kinopeer sends no error reports.')).toBeInTheDocument()
    expect(within(section('Error report')).queryByText('An example, not sent')).not.toBeInTheDocument()
    await screen.findByText('Sent just now')
  })

  it('makes the example again after a reset from the sheet, with the new install ID, and afresh each time it opens', async () => {
    const NEW_ID = '0ddba11e-0000-4000-8000-000000000000'
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    vi.mocked(exampleErrorReport).mockImplementation((id) => ({ user: { id } }))
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ ...SETTINGS, telemetry: { ...ON, installId: NEW_ID } }))))
    takeTelemetry(ON, telemetryEpoch())
    const { reopen } = renderSheet()
    const errors = section('Error report')
    expect(within(errors).getByText(new RegExp(`"id": "${INSTALL_ID}"`))).toBeInTheDocument()
    await userEvent.click(within(section('Install ID')).getByRole('button', { name: /^Reset install ID/ }))
    expect(await within(errors).findByText(new RegExp(`"id": "${NEW_ID}"`))).toBeInTheDocument()
    const calls = vi.mocked(exampleErrorReport).mock.calls.length
    reopen(false)
    expect(exampleErrorReport).toHaveBeenCalledTimes(calls)
    reopen(true)
    expect(exampleErrorReport).toHaveBeenCalledTimes(calls + 1)
  })

  it('offers no install ID while the server can’t read its settings file, which a reset would write over', async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    renderWithRouter(<TelemetrySentSheet open unreadable onClose={() => {}} />)
    expect(screen.queryByRole('region', { name: 'Install ID' })).not.toBeInTheDocument()
    await screen.findByText('Sent just now')
  })

  it("has the heartbeat count the shared poll's torrents, or none before the poll answered", async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    const { unmount } = renderSheet()
    await screen.findByText('Sent just now')
    expect(vi.mocked(loadShownHeartbeat).mock.calls[0][0]?.torrents?.()).toBeUndefined()
    unmount()
    const store = { getSnapshot: () => ({ data: { torrents: { a: {}, b: {} } } }) } as unknown as MainDataStore
    renderWithRouter(
      <MainDataContext.Provider value={store}>
        <TelemetrySentSheet open onClose={() => {}} />
      </MainDataContext.Provider>,
    )
    await screen.findByText('Sent just now')
    expect(vi.mocked(loadShownHeartbeat).mock.calls[1][0]?.torrents?.()).toBe(2)
  })

  it('asks nothing until it opens, and takes what was sent afresh each time it opens', async () => {
    vi.mocked(loadShownHeartbeat).mockResolvedValue(heartbeat(true))
    const flush = startUsage()
    const { reopen } = renderSheet(false)
    expect(loadShownHeartbeat).not.toHaveBeenCalled()
    reopen(true)
    await screen.findAllByText('Sent just now')
    expect(screen.getByText('Nothing sent from this page since it opened.')).toBeInTheDocument()
    reopen(false)
    captureUsage('$pageview', { $pathname: '/settings' })
    flush()
    reopen(true)
    await waitFor(() => expect(loadShownHeartbeat).toHaveBeenCalledTimes(2))
    expect(within(section('Usage events')).getAllByRole('listitem')).toHaveLength(1)
  })
})
