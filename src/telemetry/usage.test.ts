import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { holdTelemetry, takeTelemetry, telemetryEpoch } from '../api/settings/telemetryState'
import type { TelemetryStatus } from '../api/settings/types'
import { captureUsage, FLUSH_EVERY_MS, followUsageAllowed, forgetShownUsage, previewUsage, relayBatchUrl, SHOWN_EVENTS, shownUsage, startUsageStatistics, usageAllowed, type UsageConsentSource } from './usage'

type Consent = ReturnType<UsageConsentSource['current']>

const INSTALL_ID = '6f1c1c0e-2b1a-4c55-9a43-0d3a3f0b9e11'

/** `unknown`: the switch not known yet (a default parameter would take `undefined` for its default). */
function setup(initial: Consent | 'unknown' = { usage: true, installId: INSTALL_ID }, apiKey = 'phc_test', silent = false) {
  let consent: Consent = initial === 'unknown' ? undefined : initial
  const listeners = new Set<() => void>()
  const source: UsageConsentSource = {
    current: vi.fn(() => consent),
    follow: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
  const stop = startUsageStatistics({ consent: source, apiKey, fetch: send, silent })
  onTestFinished(stop)
  const setConsent = (next: Consent) => {
    consent = next
    for (const listener of listeners) listener()
  }
  const batches = () => send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).batch as { event: string; distinct_id: string; properties: Record<string, unknown> }[])
  return { send, stop, setConsent, batches, listeners, source }
}

function hide() {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  onTestFinished(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

// What one test's page sent isn't shown in the next's.
beforeEach(() => {
  forgetShownUsage()
})

describe('relayBatchUrl', () => {
  it("is the relay's batch path on Kinopeer's own origin in the server's build", () => {
    expect(relayBatchUrl(false)).toBe('/relay/posthog/batch/')
  })

  it('is the relay worker in the WebUI build, which has no server of its own', () => {
    expect(relayBatchUrl(true)).toBe('https://relay.kinopeer.com/relay/posthog/batch/')
  })
})

describe('startUsageStatistics', () => {
  it('sends nothing as an event is captured, so opening a screen asks nothing', () => {
    const { send } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    expect(send).not.toHaveBeenCalled()
  })

  it("sends what waits through the relay as one batch, kept alive, once the page is hidden", () => {
    const { send, batches } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    captureUsage('$pageview', { $pathname: '/search' })
    hide()
    expect(send).toHaveBeenCalledTimes(1)
    const [url, init] = send.mock.calls[0]
    expect(url).toBe('/relay/posthog/batch/')
    expect(init?.keepalive).toBe(true)
    // Not followed to a proxy's sign-in; `fetchKinopeer`'s reload isn't for a background send.
    expect(init?.redirect).toBe('manual')
    expect(batches()[0].map((event) => [event.event, event.distinct_id, event.properties.$pathname, event.properties.build])).toEqual([
      ['$pageview', INSTALL_ID, '/', 'server'],
      ['$pageview', INSTALL_ID, '/search', 'server'],
    ])
  })

  it('sends the WebUI build\'s batch to the relay worker, kept alive and with no preflight, so it outlives a closed tab', () => {
    vi.stubGlobal('__WEBUI__', true)
    const { send, batches } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    window.dispatchEvent(new Event('pagehide'))
    const [url, init] = send.mock.calls[0]
    expect(url).toBe('https://relay.kinopeer.com/relay/posthog/batch/')
    expect(init?.keepalive).toBe(true)
    // A POST whose only header is a plain-text content type is a CORS simple request.
    expect([...new Headers(init?.headers).entries()]).toEqual([['content-type', 'text/plain;charset=UTF-8']])
    expect(batches()[0].map((event) => event.properties.build)).toEqual(['webui'])
  })

  it('sends what waits as the page closes', () => {
    const { send } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    window.dispatchEvent(new Event('pagehide'))
    expect(send).toHaveBeenCalledTimes(1)
  })

  it(`sends what waits every ${FLUSH_EVERY_MS / 60_000} minutes while the page stays open`, async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const { send } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    await vi.advanceTimersByTimeAsync(FLUSH_EVERY_MS - 1)
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends nothing as the page becomes visible again', () => {
    const { send } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing as the consent changes while usage statistics stay on', () => {
    const { send, setConsent } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    setConsent({ usage: true, installId: INSTALL_ID })
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing without a project key', () => {
    const { send } = setup({ usage: true, installId: INSTALL_ID }, '')
    captureUsage('$pageview', { $pathname: '/' })
    hide()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing on the interval once stopped', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const { send, stop } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    stop()
    await vi.advanceTimersByTimeAsync(FLUSH_EVERY_MS)
    expect(send).not.toHaveBeenCalled()
  })

  it("sends nothing from a build that isn't official (#838)", () => {
    const { send } = setup({ usage: true, installId: INSTALL_ID }, 'phc_test', true)
    captureUsage('$pageview', { $pathname: '/' })
    hide()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing once stopped, and follows the switch no more', () => {
    const { send, stop, listeners } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    stop()
    captureUsage('$pageview', { $pathname: '/search' })
    hide()
    window.dispatchEvent(new Event('pagehide'))
    expect(send).not.toHaveBeenCalled()
    expect(listeners.size).toBe(0)
  })

  it('keeps sending after a stop of an earlier start', () => {
    const first = setup()
    // Queued by the earlier start, which its stop leaves unsent: it no longer follows the page.
    captureUsage('$pageview', { $pathname: '/search' })
    const second = setup()
    first.stop()
    captureUsage('$pageview', { $pathname: '/' })
    hide()
    expect(second.batches().flat().map((event) => event.properties.$pathname)).toEqual(['/'])
    expect(first.send).not.toHaveBeenCalled()
  })

  it('queues nothing once stopped: a capture then asks nothing, not even the switch', () => {
    const { stop, source } = setup()
    stop()
    vi.mocked(source.current).mockClear()
    captureUsage('$pageview', { $pathname: '/' })
    expect(source.current).not.toHaveBeenCalled()
  })

  describe("with the settings' telemetry consent", () => {
    const OTHER_ID = '0b6a3c58-7f0e-4d2b-8c1a-5e9f2d4b7a60'
    const switches = (usage: boolean, installId: string | null = INSTALL_ID, noticed = true): TelemetryStatus => ({
      errors: { on: false, source: null },
      usage: { on: usage, source: 'saved' },
      installId,
      noticed,
      dismissed: noticed,
    })
    const sent = (send: ReturnType<typeof start>) =>
      send.mock.calls.flatMap(([, init]) => JSON.parse(String(init?.body)).batch as { event: string; distinct_id: string; properties: Record<string, unknown> }[])

    function start() {
      const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
      onTestFinished(startUsageStatistics({ apiKey: 'phc_test', fetch: send }))
      return send
    }

    it("sends while the settings say usage statistics are on, under the install's ID", () => {
      const send = start()
      takeTelemetry(switches(true), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/' })
      hide()
      expect(sent(send).map((event) => [event.event, event.distinct_id])).toEqual([['$pageview', INSTALL_ID]])
    })

    it('sends under one ID of the run where no install ID could be kept', () => {
      const send = start()
      takeTelemetry(switches(true, null), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/' })
      captureUsage('$pageview', { $pathname: '/search' })
      hide()
      const ids = sent(send).map((event) => event.distinct_id)
      expect(ids).toHaveLength(2)
      expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
      expect(ids[1]).toBe(ids[0])
    })

    it('drops what waits as the install ID is reset, and sends what follows under the new one', () => {
      const send = start()
      takeTelemetry(switches(true), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/' })
      // As `forgetInstallId` runs it: a telemetry save that changes no switch.
      const release = holdTelemetry({})
      release(false)
      takeTelemetry(switches(true, OTHER_ID), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/search' })
      hide()
      expect(sent(send).map((event) => [event.distinct_id, event.properties.$pathname])).toEqual([[OTHER_ID, '/search']])
    })

    it('captures nothing before the install was told about telemetry, and sends nothing of it once told', () => {
      const send = start()
      takeTelemetry(switches(true, INSTALL_ID, false), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/' })
      takeTelemetry(switches(true), telemetryEpoch())
      hide()
      expect(send).not.toHaveBeenCalled()
    })

    it('captures nothing before the settings say the switch', () => {
      const send = start()
      captureUsage('$pageview', { $pathname: '/' })
      takeTelemetry(switches(true), telemetryEpoch())
      hide()
      expect(send).not.toHaveBeenCalled()
    })

    it('drops what waits once the settings say the switch is off', () => {
      const send = start()
      takeTelemetry(switches(true), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/' })
      takeTelemetry(switches(false), telemetryEpoch())
      takeTelemetry(switches(true), telemetryEpoch())
      hide()
      expect(send).not.toHaveBeenCalled()
    })
  })
})

describe('usageAllowed', () => {
  // What `allowed` does to the queue is createUsageCapture's (src/logic/usageCapture.test.ts); here, that the consent feeds it.
  it('says whether an event captured now would be queued: as the switch says once started', () => {
    const { setConsent } = setup({ usage: false, installId: INSTALL_ID })
    expect(usageAllowed()).toBe(false)
    setConsent({ usage: true, installId: INSTALL_ID })
    expect(usageAllowed()).toBe(true)
    setConsent(undefined)
    expect(usageAllowed()).toBe(false)
  })

  it('says no before a start, without a project key and once stopped', () => {
    expect(usageAllowed()).toBe(false)
    setup(undefined, '')
    expect(usageAllowed()).toBe(false)
    const { stop } = setup()
    stop()
    expect(usageAllowed()).toBe(false)
  })

  it('follows a later start, not the stop of an earlier one', () => {
    const first = setup({ usage: false, installId: INSTALL_ID })
    setup()
    first.stop()
    expect(usageAllowed()).toBe(true)
  })
})

describe('captureUsage', () => {
  it('says whether it queued the event: only once started, while the switch allows it', () => {
    expect(captureUsage('$pageview', { $pathname: '/' })).toBe(false)
    const { setConsent } = setup()
    expect(captureUsage('$pageview', { $pathname: '/' })).toBe(true)
    setConsent({ usage: false, installId: INSTALL_ID })
    expect(captureUsage('$pageview', { $pathname: '/' })).toBe(false)
  })
})

describe('shownUsage', () => {
  it('shows nothing before the page has sent or queued anything', () => {
    setup()
    expect(shownUsage()).toEqual({ events: [] })
  })

  it('shows what waits before what was sent, the newest first, each as it goes', () => {
    const { batches } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    captureUsage('$pageview', { $pathname: '/search' })
    // Sent as the page is hidden, at the time pinned here.
    const sentAt = '2026-12-06T10:00:00.000Z'
    vi.setSystemTime(sentAt)
    onTestFinished(() => void vi.useRealTimers())
    hide()
    captureUsage('search_submitted', { type: 'all', with_year: false })
    const { events } = shownUsage()
    expect(events.map(({ event, sentAt: at }) => [event.event, at])).toEqual([
      ['search_submitted', undefined],
      ['$pageview', sentAt],
      ['$pageview', sentAt],
    ])
    expect(events.slice(1).map(({ event }) => event)).toEqual(batches()[0].toReversed())
  })

  it(`keeps the newest ${SHOWN_EVENTS} events`, () => {
    setup()
    for (let i = 0; i < SHOWN_EVENTS + 2; i++) captureUsage('search_submitted', { type: i % 2 ? 'movie' : 'tv', with_year: i === 0 })
    hide()
    const { events } = shownUsage()
    expect(events).toHaveLength(SHOWN_EVENTS)
    // The first two went out of the list, the first with its year.
    expect(events.some(({ event }) => event.properties.with_year === true)).toBe(false)
  })

  it('shows the latest heartbeat apart from the events, waiting or sent', () => {
    setup()
    captureUsage('heartbeat', { install_method: 'webui', torrents: '0' })
    expect(shownUsage()).toEqual({ events: [], heartbeat: { event: expect.objectContaining({ event: 'heartbeat' }) } })
    hide()
    expect(shownUsage().heartbeat?.sentAt).toEqual(expect.any(String))
    // A day of events doesn't push it out.
    for (let i = 0; i < SHOWN_EVENTS + 1; i++) captureUsage('$pageview', { $pathname: '/' })
    hide()
    expect(shownUsage().heartbeat?.event.properties.install_method).toBe('webui')
  })

  it(`shows the newest ${SHOWN_EVENTS} of the events waiting too`, () => {
    setup()
    for (let i = 0; i < SHOWN_EVENTS + 2; i++) captureUsage('search_submitted', { type: 'tv', with_year: i === SHOWN_EVENTS + 1 })
    const { events } = shownUsage()
    expect(events).toHaveLength(SHOWN_EVENTS)
    expect(events[0].event.properties.with_year).toBe(true)
  })

  it('keeps a waiting heartbeat out of the events, and finds it behind the events queued after it', () => {
    setup()
    captureUsage('heartbeat', { install_method: 'webui' })
    captureUsage('$pageview', { $pathname: '/' })
    const { events, heartbeat } = shownUsage()
    expect(events.map(({ event }) => event.event)).toEqual(['$pageview'])
    expect(heartbeat).toEqual({ event: expect.objectContaining({ event: 'heartbeat' }) })
  })

  it('shows nothing as sent that a switch turned off dropped', () => {
    const { setConsent } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    setConsent({ usage: false, installId: INSTALL_ID })
    expect(shownUsage()).toEqual({ events: [] })
  })
})

describe('previewUsage', () => {
  it("is the event as the page's capture would queue it, without queuing it", () => {
    const { send } = setup({ usage: false, installId: INSTALL_ID })
    expect(previewUsage('heartbeat', { install_method: 'webui' })).toEqual(
      expect.objectContaining({ event: 'heartbeat', distinct_id: INSTALL_ID, properties: expect.objectContaining({ install_method: 'webui', build: 'server' }) }),
    )
    hide()
    expect(send).not.toHaveBeenCalled()
  })

  it('is nothing without a project key, which sends nothing', () => {
    setup(undefined, '')
    expect(previewUsage('heartbeat', { install_method: 'webui' })).toBeUndefined()
  })
})

describe('followUsageAllowed', () => {
  it('tells each change of the consent until unsubscribed, the switch already read as changed', () => {
    const { setConsent } = setup({ usage: false, installId: INSTALL_ID })
    const seen: boolean[] = []
    const unfollow = followUsageAllowed(() => seen.push(usageAllowed()))
    setConsent({ usage: true, installId: INSTALL_ID })
    setConsent({ usage: false, installId: INSTALL_ID })
    unfollow()
    setConsent({ usage: true, installId: INSTALL_ID })
    expect(seen).toEqual([true, false])
  })

  it("follows nothing where the page's statistics didn't start", () => {
    const { listeners } = setup(undefined, 'phc_test', true)
    followUsageAllowed(() => {})()
    expect(listeners.size).toBe(0)
  })
})
