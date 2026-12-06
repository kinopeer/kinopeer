import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { TelemetryStatus } from '../api/settings'
import { takeTelemetry, telemetryEpoch } from '../api/settings/telemetryState'
import type { ShownEvent } from '../logic/usageCapture'
import { renderWithRouter } from '../test/render'
import { HeartbeatUnavailableError } from '../api/settings/shownHeartbeat'
import { loadShownHeartbeat } from '../telemetry/shownHeartbeat'
import { captureUsage, forgetShownUsage, startUsageStatistics } from '../telemetry/usage'
import { MainDataContext, type MainDataStore } from '../torrents/useMainData'
import { TelemetrySentSheet } from './TelemetrySentSheet'

vi.mock('../telemetry/shownHeartbeat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../telemetry/shownHeartbeat')>()),
  loadShownHeartbeat: vi.fn(),
}))

const INSTALL_ID = '6f1c1c0e-2b1a-4c55-9a43-0d3a3f0b9e11'
const ON: TelemetryStatus = { errors: { on: true, source: null }, usage: { on: true, source: null }, installId: INSTALL_ID, noticed: true, dismissed: true }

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
  const view = renderWithRouter(<TelemetrySentSheet open={open} onClose={onClose} />)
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
    expect(screen.queryByText('Usage statistics aren’t being sent now, so none of this goes out.')).not.toBeInTheDocument()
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
    expect(screen.getByText('Usage statistics aren’t being sent now, so none of this goes out.')).toBeInTheDocument()
    await screen.findByText('None sent since Kinopeer started: one goes like this')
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
