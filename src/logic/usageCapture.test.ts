import { describe, expect, it, vi } from 'vitest'
import { createUsageCapture, MAX_QUEUED, type CapturedEvent, type UsageCaptureOptions } from './usageCapture'

const INSTALL_ID = '6f1c1c0e-2b1a-4c55-9a43-0d3a3f0b9e11'
const NOW = new Date('2026-12-05T12:00:00.000Z')

function setup(overrides: Partial<UsageCaptureOptions> = {}) {
  let allowed = true
  const sent: CapturedEvent[][] = []
  const transport = vi.fn(async (events: readonly CapturedEvent[]) => {
    sent.push([...events])
  })
  const usage = createUsageCapture({
    transport,
    allowed: () => allowed,
    installId: () => INSTALL_ID,
    version: '0.9.0',
    build: 'server',
    now: () => NOW,
    ...overrides,
  })
  return { usage, sent, transport, setAllowed: (next: boolean) => (allowed = next) }
}

describe('createUsageCapture', () => {
  it('sends a captured event with the install ID, its time and what every event carries', async () => {
    const { usage, sent } = setup()
    expect(usage.capture('$pageview', { $pathname: '/search' })).toBe(true)
    await usage.flush()
    expect(sent).toEqual([
      [
        {
          event: '$pageview',
          distinct_id: INSTALL_ID,
          timestamp: '2026-12-05T12:00:00.000Z',
          properties: { $pathname: '/search', version: '0.9.0', build: 'server', $process_person_profile: false },
        },
      ],
    ])
  })

  it('sends nothing, not even an empty batch, when nothing waits', async () => {
    const { usage, transport } = setup()
    await usage.flush()
    expect(transport).not.toHaveBeenCalled()
  })

  it('sends what waits once, not again on the next flush', async () => {
    const { usage, transport } = setup()
    usage.capture('$pageview', { $pathname: '/' })
    await usage.flush()
    await usage.flush()
    expect(transport).toHaveBeenCalledTimes(1)
    expect(usage.queued()).toBe(0)
  })

  it('drops an event the contract does not name', async () => {
    const { usage, transport } = setup()
    // @ts-expect-error: an event outside the contract doesn't compile either.
    expect(usage.capture('search', { query: 'a' })).toBe(false)
    await usage.flush()
    expect(usage.queued()).toBe(0)
    expect(transport).not.toHaveBeenCalled()
  })

  it('drops a value its rule does not allow and a property the event does not name', async () => {
    const { usage, sent } = setup()
    // Each under its own directive, so each holds that the types refuse it.
    // @ts-expect-error: a value the rule doesn't name doesn't compile.
    usage.capture('$pageview', { $pathname: '/title/movie/603' })
    // @ts-expect-error: a property the event doesn't name doesn't compile.
    usage.capture('$pageview', { $current_url: 'https://example.org/title/movie/603' })
    await usage.flush()
    expect(sent[0].map((event) => event.properties)).toEqual([
      { version: '0.9.0', build: 'server', $process_person_profile: false },
      { version: '0.9.0', build: 'server', $process_person_profile: false },
    ])
  })

  it('does not let a property the capture passes replace what every event carries', async () => {
    const { usage, sent } = setup()
    // @ts-expect-error: not a property of the event.
    usage.capture('$pageview', { $pathname: '/', build: 'webui', $process_person_profile: true })
    await usage.flush()
    expect(sent[0][0].properties).toMatchObject({ build: 'server', $process_person_profile: false })
  })

  it('drops an event captured while usage statistics may not be sent, rather than keep it for later', async () => {
    const { usage, transport, setAllowed } = setup()
    setAllowed(false)
    expect(usage.capture('$pageview', { $pathname: '/' })).toBe(false)
    expect(usage.queued()).toBe(0)
    setAllowed(true)
    await usage.flush()
    expect(transport).not.toHaveBeenCalled()
  })

  it('drops what waits when usage statistics may no longer be sent', async () => {
    const { usage, transport, setAllowed } = setup()
    usage.capture('$pageview', { $pathname: '/' })
    setAllowed(false)
    await usage.flush()
    expect(usage.queued()).toBe(0)
    setAllowed(true)
    await usage.flush()
    expect(transport).not.toHaveBeenCalled()
  })

  it('sends each event under the install ID it was captured with, so a reset leaves none of before it under the new', async () => {
    let installId = INSTALL_ID
    const { usage, sent } = setup({ installId: () => installId })
    usage.capture('$pageview', { $pathname: '/' })
    installId = 'b2d1c0e9-7f3a-4e21-8c55-1a2b3c4d5e6f'
    usage.capture('$pageview', { $pathname: '/search' })
    await usage.flush()
    expect(sent[0].map((event) => event.distinct_id)).toEqual([INSTALL_ID, 'b2d1c0e9-7f3a-4e21-8c55-1a2b3c4d5e6f'])
  })

  it('sends under one ID per run, not kept anywhere, where there is no install ID', async () => {
    const { usage, sent } = setup({ installId: () => null })
    usage.capture('$pageview', { $pathname: '/' })
    await usage.flush()
    usage.capture('$pageview', { $pathname: '/search' })
    await usage.flush()
    const [first, second] = sent.map((batch) => batch[0].distinct_id)
    expect(first).toMatch(/^[0-9a-f-]{36}$/)
    expect(second).toBe(first)
  })

  it("makes the run's ID where the page isn't a secure context, which has no crypto.randomUUID", async () => {
    // qBittorrent serving the WebUI build over plain HTTP.
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw new TypeError('crypto.randomUUID is not a function')
    })
    const { usage, sent } = setup({ installId: () => null })
    usage.capture('$pageview', { $pathname: '/' })
    await usage.flush()
    expect(sent[0][0].distinct_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('leaves out a version or a build the contract does not allow, rather than send it', async () => {
    const { usage, sent } = setup({ version: '0.9.0+a-commit-longer-than-sixteen', build: 'desktop' as never })
    usage.capture('$pageview', { $pathname: '/' })
    await usage.flush()
    expect(sent[0][0].properties).toEqual({ $pathname: '/', $process_person_profile: false })
  })

  it('gives another run another ID where there is no install ID', async () => {
    const one = setup({ installId: () => null })
    const two = setup({ installId: () => null })
    for (const { usage } of [one, two]) {
      usage.capture('$pageview', { $pathname: '/' })
      await usage.flush()
    }
    expect(one.sent[0][0].distinct_id).not.toBe(two.sent[0][0].distinct_id)
  })

  it(`keeps the latest ${MAX_QUEUED} events at most`, async () => {
    const { usage, sent } = setup()
    usage.capture('$pageview', { $pathname: '/settings' })
    for (let i = 0; i < MAX_QUEUED; i++) usage.capture('$pageview', { $pathname: '/' })
    expect(usage.queued()).toBe(MAX_QUEUED)
    await usage.flush()
    expect(sent[0]).toHaveLength(MAX_QUEUED)
    expect(sent[0].every((event) => event.properties.$pathname === '/')).toBe(true)
  })

  it('drops a batch the transport could not send rather than send it again', async () => {
    const transport = vi.fn(async () => {
      throw new Error('relay down')
    })
    const { usage } = setup({ transport })
    usage.capture('$pageview', { $pathname: '/' })
    await expect(usage.flush()).resolves.toBeUndefined()
    await usage.flush()
    expect(transport).toHaveBeenCalledTimes(1)
  })

  it('keeps what is captured during a send for the next one', async () => {
    let release = () => {}
    const sent: CapturedEvent[][] = []
    const transport = vi.fn((events: readonly CapturedEvent[]) => {
      sent.push([...events])
      // The first send waits until released; the next answers at once.
      return sent.length === 1 ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve()
    })
    const { usage } = setup({ transport })
    usage.capture('$pageview', { $pathname: '/' })
    const first = usage.flush()
    usage.capture('$pageview', { $pathname: '/search' })
    release()
    await first
    await usage.flush()
    expect(sent.map((batch) => batch.map((event) => event.properties.$pathname))).toEqual([['/'], ['/search']])
  })

  describe('what Settings shows (#652)', () => {
    it('hands onSend each batch as the transport gets it, with the time, and only a batch that goes', async () => {
      const onSend = vi.fn()
      const { usage, sent, setAllowed } = setup({ onSend })
      usage.capture('$pageview', { $pathname: '/' })
      await usage.flush()
      expect(onSend).toHaveBeenCalledTimes(1)
      expect(onSend.mock.calls[0]).toEqual([sent[0], NOW.toISOString()])
      // Nothing waits: no batch, no call.
      await usage.flush()
      usage.capture('$pageview', { $pathname: '/search' })
      setAllowed(false)
      // Dropped, not sent: not shown as sent either.
      await usage.flush()
      expect(onSend).toHaveBeenCalledTimes(1)
    })

    it('says what waits, as flush would send it', async () => {
      const { usage, sent } = setup()
      usage.capture('$pageview', { $pathname: '/' })
      usage.capture('$pageview', { $pathname: '/search' })
      const waiting = usage.waiting()
      await usage.flush()
      expect(waiting).toEqual(sent[0])
      expect(usage.waiting()).toEqual([])
    })

    it('previews an event as capture would queue it, while not allowed too, without queuing it', async () => {
      const { usage, sent, setAllowed } = setup()
      setAllowed(false)
      const preview = usage.preview('heartbeat', { install_method: 'docker', torrents: '1-10' })
      expect(preview).toEqual({
        event: 'heartbeat',
        distinct_id: INSTALL_ID,
        timestamp: NOW.toISOString(),
        properties: { install_method: 'docker', torrents: '1-10', version: '0.9.0', build: 'server', $process_person_profile: false },
      })
      expect(usage.queued()).toBe(0)
      setAllowed(true)
      usage.capture('heartbeat', { install_method: 'docker', torrents: '1-10' })
      await usage.flush()
      expect(sent[0]).toEqual([preview])
    })

    it('previews only what the contract allows', () => {
      const { usage } = setup()
      // @ts-expect-error: a property outside the contract doesn't compile either.
      expect(usage.preview('heartbeat', { install_method: 'docker', path: '/data' })?.properties).not.toHaveProperty('path')
      // @ts-expect-error: nor an event.
      expect(usage.preview('search', { query: 'a' })).toBeUndefined()
    })

    it('previews under the run ID the events go under where there is no install ID', async () => {
      const { usage, sent } = setup({ installId: () => null })
      const preview = usage.preview('heartbeat', { install_method: 'docker' })
      usage.capture('$pageview', { $pathname: '/' })
      await usage.flush()
      expect(preview?.distinct_id).toBe(sent[0][0].distinct_id)
    })
  })
})
