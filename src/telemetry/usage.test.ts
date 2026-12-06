import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { holdTelemetry, takeTelemetry, telemetryEpoch } from '../api/settings/telemetryState'
import type { TelemetryStatus } from '../api/settings/types'
import { captureUsage, FLUSH_EVERY_MS, keepsAlive, relayBatchUrl, startUsageStatistics, type UsageConsentSource } from './usage'

type Consent = ReturnType<UsageConsentSource['current']>

const INSTALL_ID = '6f1c1c0e-2b1a-4c55-9a43-0d3a3f0b9e11'

/** `unknown`: the switch not known yet (a default parameter would take `undefined` for its default). */
function setup(initial: Consent | 'unknown' = { usage: true, installId: INSTALL_ID }, apiKey = 'phc_test', dev = false) {
  let consent: Consent = initial === 'unknown' ? undefined : initial
  const listeners = new Set<() => void>()
  const source: UsageConsentSource = {
    current: () => consent,
    follow: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
  const stop = startUsageStatistics({ consent: source, apiKey, fetch: send, dev })
  onTestFinished(stop)
  const setConsent = (next: Consent) => {
    consent = next
    for (const listener of listeners) listener()
  }
  const batches = () => send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).batch as { event: string; distinct_id: string; properties: Record<string, unknown> }[])
  return { send, stop, setConsent, batches, listeners }
}

function hide() {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  onTestFinished(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

/** Lets the flush's transport run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('relayBatchUrl', () => {
  it("is the relay's batch path on Kinopeer's own origin in the server's build", () => {
    expect(relayBatchUrl(false)).toBe('/relay/posthog/batch/')
  })

  it('is the relay worker in the WebUI build, which has no server of its own', () => {
    expect(relayBatchUrl(true)).toBe('https://relay.kinopeer.com/relay/posthog/batch/')
  })
})

describe('keepsAlive', () => {
  it("lets a batch outlive the page in the server's build, whose relay is on the page's origin", () => {
    expect(keepsAlive(false)).toBe(true)
  })

  it('does not in the WebUI build, whose relay on another origin needs a preflight', () => {
    expect(keepsAlive(true)).toBe(false)
  })
})

describe('startUsageStatistics', () => {
  it('sends nothing as an event is captured, so opening a screen asks nothing', async () => {
    const { send } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    await settle()
    expect(send).not.toHaveBeenCalled()
  })

  it("sends what waits through the relay as one batch, kept alive, once the page is hidden", async () => {
    const { send, batches } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    captureUsage('$pageview', { $pathname: '/search' })
    hide()
    await settle()
    expect(send).toHaveBeenCalledTimes(1)
    const [url, init] = send.mock.calls[0]
    expect(url).toBe('/relay/posthog/batch/')
    expect(init?.keepalive).toBe(true)
    expect(batches()[0].map((event) => [event.event, event.distinct_id, event.properties.$pathname, event.properties.build])).toEqual([
      ['$pageview', INSTALL_ID, '/', 'server'],
      ['$pageview', INSTALL_ID, '/search', 'server'],
    ])
  })

  it('sends what waits as the page closes', async () => {
    const { send } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    window.dispatchEvent(new Event('pagehide'))
    await settle()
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

  it('sends nothing as the page becomes visible again', async () => {
    const { send } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing as the consent changes while usage statistics stay on', async () => {
    const { send, setConsent } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    setConsent({ usage: true, installId: INSTALL_ID })
    await settle()
    expect(send).not.toHaveBeenCalled()
  })

  it('drops what is captured before the switch is known, and sends nothing for it once it is', async () => {
    const { send, setConsent } = setup('unknown')
    captureUsage('$pageview', { $pathname: '/' })
    setConsent({ usage: true, installId: INSTALL_ID })
    hide()
    await settle()
    expect(send).not.toHaveBeenCalled()
  })

  it('drops what waits the moment the switch turns off', async () => {
    const { send, setConsent } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    setConsent({ usage: false, installId: INSTALL_ID })
    setConsent({ usage: true, installId: INSTALL_ID })
    hide()
    await settle()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing captured while the switch is off', async () => {
    const { send } = setup({ usage: false, installId: INSTALL_ID })
    captureUsage('$pageview', { $pathname: '/' })
    hide()
    await settle()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing without a project key', async () => {
    const { send } = setup({ usage: true, installId: INSTALL_ID }, '')
    captureUsage('$pageview', { $pathname: '/' })
    hide()
    await settle()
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

  it("sends nothing from a checkout's dev server", async () => {
    const { send } = setup({ usage: true, installId: INSTALL_ID }, 'phc_test', true)
    captureUsage('$pageview', { $pathname: '/' })
    hide()
    await settle()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing once stopped, and follows the switch no more', async () => {
    const { send, stop, listeners } = setup()
    captureUsage('$pageview', { $pathname: '/' })
    stop()
    captureUsage('$pageview', { $pathname: '/search' })
    hide()
    window.dispatchEvent(new Event('pagehide'))
    await settle()
    expect(send).not.toHaveBeenCalled()
    expect(listeners.size).toBe(0)
  })

  describe("with the settings' telemetry consent", () => {
    const OTHER_ID = '0b6a3c58-7f0e-4d2b-8c1a-5e9f2d4b7a60'
    const switches = (usage: boolean, installId: string | null = INSTALL_ID, noticed = true): TelemetryStatus => ({
      errors: { on: false, source: null },
      usage: { on: usage, source: 'saved' },
      installId,
      noticed,
    })
    const sent = (send: ReturnType<typeof start>) =>
      send.mock.calls.flatMap(([, init]) => JSON.parse(String(init?.body)).batch as { event: string; distinct_id: string; properties: Record<string, unknown> }[])

    function start() {
      const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }))
      onTestFinished(startUsageStatistics({ apiKey: 'phc_test', fetch: send }))
      return send
    }

    it("sends while the settings say usage statistics are on, under the install's ID", async () => {
      const send = start()
      takeTelemetry(switches(true), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/' })
      hide()
      await settle()
      expect(sent(send).map((event) => [event.event, event.distinct_id])).toEqual([['$pageview', INSTALL_ID]])
    })

    it('sends under one ID of the run where no install ID could be kept', async () => {
      const send = start()
      takeTelemetry(switches(true, null), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/' })
      captureUsage('$pageview', { $pathname: '/search' })
      hide()
      await settle()
      const ids = sent(send).map((event) => event.distinct_id)
      expect(ids).toHaveLength(2)
      expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
      expect(ids[1]).toBe(ids[0])
    })

    it('drops what waits as the install ID is reset, and sends what follows under the new one', async () => {
      const send = start()
      takeTelemetry(switches(true), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/' })
      // As `forgetInstallId` runs it: a telemetry save that changes no switch.
      const release = holdTelemetry({}, false)
      release(false)
      takeTelemetry(switches(true, OTHER_ID), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/search' })
      hide()
      await settle()
      expect(sent(send).map((event) => [event.distinct_id, event.properties.$pathname])).toEqual([[OTHER_ID, '/search']])
    })

    it('captures nothing before the install was told about telemetry, and sends nothing of it once told', async () => {
      const send = start()
      takeTelemetry(switches(true, INSTALL_ID, false), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/' })
      takeTelemetry(switches(true), telemetryEpoch())
      hide()
      await settle()
      expect(send).not.toHaveBeenCalled()
    })

    it('captures nothing before the settings say the switch', async () => {
      const send = start()
      captureUsage('$pageview', { $pathname: '/' })
      takeTelemetry(switches(true), telemetryEpoch())
      hide()
      await settle()
      expect(send).not.toHaveBeenCalled()
    })

    it('drops what waits once the settings say the switch is off', async () => {
      const send = start()
      takeTelemetry(switches(true), telemetryEpoch())
      captureUsage('$pageview', { $pathname: '/' })
      takeTelemetry(switches(false), telemetryEpoch())
      takeTelemetry(switches(true), telemetryEpoch())
      hide()
      await settle()
      expect(send).not.toHaveBeenCalled()
    })
  })
})
