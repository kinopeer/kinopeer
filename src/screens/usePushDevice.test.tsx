import { useState } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PushError } from '../api/push'
import { ToastProvider } from '../components/Toast'
import * as push from '../pwa/push'
import { captureUsage } from '../telemetry/usage'
import { held } from '../test/held'
import { findToastOnPage, saying } from '../test/render'
import { usePushDevice } from './usePushDevice'

vi.mock('../pwa/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../pwa/push')>()),
  pushState: vi.fn(),
  turnOnPush: vi.fn(),
  turnOffPush: vi.fn(),
  testPushDevice: vi.fn(),
}))

vi.mock('../telemetry/usage', () => ({ captureUsage: vi.fn() }))

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc'
type Held = ReturnType<typeof held<push.PushState | void>>

/** The card's parts the hook gives, without Settings around it. */
function Card() {
  const card = usePushDevice('en')
  return (
    <>
      <output aria-label="State">{card.state?.kind ?? 'reading'}</output>
      <output aria-label="Reading">{String(card.reading)}</output>
      <output aria-label="Busy">{card.busy ?? 'idle'}</output>
      <output aria-label="Outcome">{card.outcome ? `${card.outcome.ok ? 'ok' : 'failed'}: ${card.outcome.message}` : 'none'}</output>
      <button type="button" onClick={card.turnOn}>
        Turn on
      </button>
      <button type="button" onClick={card.test}>
        Test
      </button>
      <button type="button" onClick={card.turnOff}>
        Turn off
      </button>
    </>
  )
}

/** Settings with the card, which a test leaves and opens again; the toasts outlive it, as in `App`. */
function renderLeavable() {
  function Page() {
    const [open, setOpen] = useState(true)
    return (
      <>
        <button type="button" onClick={() => setOpen(!open)}>
          {open ? 'Leave' : 'Open'}
        </button>
        {open && <Card />}
      </>
    )
  }
  render(<Page />, { wrapper: ToastProvider })
  return { toggle: () => userEvent.click(screen.getByRole('button', { name: /^(Leave|Open)$/ })) }
}

const shows = (name: string) => screen.getByRole('status', { name })

beforeEach(() => {
  vi.mocked(push.pushState).mockResolvedValue({ kind: 'off' })
})

describe('usePushDevice: an action that settles after Settings is left (#500)', () => {
  it.each([
    ['turned on', 'Turn on', () => vi.mocked(push.turnOnPush), { kind: 'on', endpoint: ENDPOINT } as const, 'Push notifications are on for this device'],
    ['blocked by the browser', 'Turn on', () => vi.mocked(push.turnOnPush), { kind: 'denied' } as const, 'Notifications are blocked for Kinopeer. Allow them in the browser’s settings for this site.'],
    ['a test sent', 'Test', () => vi.mocked(push.testPushDevice), undefined, 'Test notification sent'],
    ['turned off', 'Turn off', () => vi.mocked(push.turnOffPush), { kind: 'off' } as const, 'Push notifications are off on this device'],
  ])('says %s in a toast', async (_name, button, action, answer, message) => {
    if (button !== 'Turn on') vi.mocked(push.pushState).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    const settled = held<push.PushState | void>()
    action().mockReturnValue(settled.promise as never)
    const { toggle } = renderLeavable()
    await screen.findByRole('status', { name: 'State' }).then((state) => expect(state).not.toHaveTextContent('reading'))
    await userEvent.click(screen.getByRole('button', { name: button }))
    await toggle()
    await act(async () => settled.resolve(answer))
    expect(await findToastOnPage(message)).toBeInTheDocument()
  })

  it('says nothing once turning on was dismissed, which changed nothing', async () => {
    const settled = held<push.PushState>()
    vi.mocked(push.turnOnPush).mockReturnValue(settled.promise)
    const { toggle } = renderLeavable()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    await toggle()
    await act(async () => settled.resolve({ kind: 'off' }))
    // The card is gone, so any status left would be a toast.
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it.each([
    ['the browser couldn’t subscribe', new DOMException('push service error', 'AbortError'), 'Push notifications: The browser couldn’t turn them on. Try again.'],
    ['the server forgot this device', new PushError(404, 'unknown-device'), 'Push notifications: Kinopeer’s server no longer sends to this device. Turn them on again.'],
    ['Kinopeer didn’t answer', new TypeError('Failed to fetch'), 'Push notifications: Kinopeer isn’t answering'],
  ])('says in a toast why it failed, naming push: %s', async (_name, error, message) => {
    const settled = held<push.PushState>()
    vi.mocked(push.turnOnPush).mockReturnValue(settled.promise)
    const { toggle } = renderLeavable()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    await toggle()
    await act(async () => settled.reject(error))
    expect(await findToastOnPage(message)).toBeInTheDocument()
  })
})

describe('usePushDevice: the card shown again while an action is on its way (#500)', () => {
  it('shows it busy, sends nothing more, and shows what it did, with no toast', async () => {
    const settled = held<push.PushState>()
    vi.mocked(push.turnOnPush).mockReturnValue(settled.promise)
    const { toggle } = renderLeavable()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    await toggle()
    await toggle()
    expect(shows('Busy')).toHaveTextContent('on')
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(push.turnOnPush).toHaveBeenCalledOnce()

    await act(async () => settled.resolve({ kind: 'on', endpoint: ENDPOINT }))
    expect(shows('Busy')).toHaveTextContent('idle')
    expect(shows('State')).toHaveTextContent('on')
    expect(screen.queryByRole('status', { name: saying(/Push notifications/) })).not.toBeInTheDocument()
  })

  it('shows a failure on the card, with no toast', async () => {
    vi.mocked(push.pushState).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    const settled = held<void>()
    vi.mocked(push.testPushDevice).mockReturnValue(settled.promise)
    const { toggle } = renderLeavable()
    await waitFor(() => expect(shows('State')).toHaveTextContent('on'))
    await userEvent.click(screen.getByRole('button', { name: 'Test' }))
    await toggle()
    await toggle()
    await act(async () => settled.reject(new PushError(502, 'refused')))
    expect(shows('Outcome')).toHaveTextContent('failed: The push service refused the notification')
    expect(screen.queryByRole('status', { name: saying(/Push notifications/) })).not.toBeInTheDocument()
  })

  it('keeps what the action did over what the browser said as the card showed, read after it', async () => {
    const settled = held<push.PushState>()
    vi.mocked(push.turnOnPush).mockReturnValue(settled.promise)
    const { toggle } = renderLeavable()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    await toggle()
    // The browser is read again as the card shows, still from before the subscription.
    const read = held<push.PushState>()
    vi.mocked(push.pushState).mockReturnValue(read.promise)
    await toggle()
    await act(async () => settled.resolve({ kind: 'on', endpoint: ENDPOINT }))
    await act(async () => read.resolve({ kind: 'off' }))
    expect(shows('State')).toHaveTextContent('on')
  })
})

describe('usePushDevice in usage statistics', () => {
  const setUp = () => vi.mocked(captureUsage).mock.calls.filter(([event]) => event === 'notifications_set_up').map(([, properties]) => properties)

  beforeEach(() => {
    vi.mocked(captureUsage).mockClear()
  })

  it.each([
    ['with the card shown', false],
    ['after Settings is left', true],
  ])('counts push set up once this device gets them, %s', async (_name, leave) => {
    const settled = held<push.PushState>()
    vi.mocked(push.turnOnPush).mockReturnValue(settled.promise)
    const { toggle } = renderLeavable()
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    if (leave) await toggle()
    await act(async () => settled.resolve({ kind: 'on', endpoint: ENDPOINT }))
    expect(setUp()).toStrictEqual([{ channel: 'push' }])
  })

  // Settings is left first, so the toast `run` shows after the capture's line says it has passed it (round 1).
  it.each([
    ['turning on blocked by the browser', 'Turn on', () => vi.mocked(push.turnOnPush), (settled: Held) => settled.resolve({ kind: 'denied' }), 'Notifications are blocked for Kinopeer. Allow them in the browser’s settings for this site.'],
    ['turning on failed', 'Turn on', () => vi.mocked(push.turnOnPush), (settled: Held) => settled.reject(new PushError(502, 'unreachable')), /^Push notifications: /],
    ['a test', 'Test', () => vi.mocked(push.testPushDevice), (settled: Held) => settled.resolve(undefined), 'Test notification sent'],
    ['turning off', 'Turn off', () => vi.mocked(push.turnOffPush), (settled: Held) => settled.resolve({ kind: 'off' }), 'Push notifications are off on this device'],
  ])('counts nothing for %s', async (_name, button, action, answer, message) => {
    if (button !== 'Turn on') vi.mocked(push.pushState).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    const settled = held<push.PushState | void>()
    action().mockReturnValue(settled.promise as never)
    const { toggle } = renderLeavable()
    await screen.findByRole('status', { name: 'State' }).then((state) => expect(state).not.toHaveTextContent('reading'))
    await userEvent.click(screen.getByRole('button', { name: button }))
    await toggle()
    await act(async () => answer(settled))
    expect(await findToastOnPage(message)).toBeInTheDocument()
    expect(setUp()).toStrictEqual([])
  })
})

describe('usePushDevice: the card shown again (#828)', () => {
  it('says the last state while the browser is read again, then what it says now', async () => {
    const { toggle } = renderLeavable()
    expect(shows('State')).toHaveTextContent('reading')
    await waitFor(() => expect(shows('State')).toHaveTextContent('off'))
    await toggle()
    const read = held<push.PushState>()
    vi.mocked(push.pushState).mockReturnValue(read.promise)
    await toggle()
    expect(shows('State')).toHaveTextContent('off')
    expect(shows('Reading')).toHaveTextContent('true')
    await act(async () => read.resolve({ kind: 'denied' }))
    expect(shows('State')).toHaveTextContent('denied')
    expect(shows('Reading')).toHaveTextContent('false')
  })

  it('goes on saying it when the card renders again before the browser answers', async () => {
    const { toggle } = renderLeavable()
    await waitFor(() => expect(shows('State')).toHaveTextContent('off'))
    await toggle()
    vi.mocked(push.pushState).mockReturnValue(new Promise(() => {}))
    vi.mocked(push.testPushDevice).mockReturnValue(new Promise(() => {}))
    await toggle()
    await userEvent.click(screen.getByRole('button', { name: 'Test' }))
    expect(shows('Busy')).toHaveTextContent('test')
    expect(shows('State')).toHaveTextContent('off')
  })

  it('keeps the state when a test settles once Settings was closed, since a test changes none', async () => {
    const { toggle } = renderLeavable()
    await waitFor(() => expect(shows('State')).toHaveTextContent('off'))
    const test = held<void>()
    vi.mocked(push.testPushDevice).mockReturnValue(test.promise)
    await userEvent.click(screen.getByRole('button', { name: 'Test' }))
    await toggle()
    await act(async () => test.resolve())
    vi.mocked(push.pushState).mockReturnValue(new Promise(() => {}))
    await toggle()
    expect(shows('State')).toHaveTextContent('off')
  })

  it('says the state an action left once Settings was closed, not the one from before it', async () => {
    const { toggle } = renderLeavable()
    await waitFor(() => expect(shows('State')).toHaveTextContent('off'))
    const on = held<push.PushState>()
    vi.mocked(push.turnOnPush).mockReturnValue(on.promise)
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    await toggle()
    await act(async () => on.resolve({ kind: 'on', endpoint: ENDPOINT }))
    vi.mocked(push.pushState).mockReturnValue(new Promise(() => {}))
    await toggle()
    expect(shows('State')).toHaveTextContent('on')
    // Its test goes to that device.
    vi.mocked(push.testPushDevice).mockResolvedValue(undefined)
    await userEvent.click(screen.getByRole('button', { name: 'Test' }))
    expect(push.testPushDevice).toHaveBeenCalledWith(ENDPOINT)
  })

  it('keeps what the last test said until the next one settles', async () => {
    vi.mocked(push.testPushDevice).mockResolvedValueOnce(undefined).mockReturnValueOnce(new Promise(() => {}))
    renderLeavable()
    await userEvent.click(screen.getByRole('button', { name: 'Test' }))
    await waitFor(() => expect(shows('Outcome')).toHaveTextContent('ok: Test notification sent'))
    await userEvent.click(screen.getByRole('button', { name: 'Test' }))
    expect(shows('Busy')).toHaveTextContent('test')
    expect(shows('Outcome')).toHaveTextContent('ok: Test notification sent')
  })
})
