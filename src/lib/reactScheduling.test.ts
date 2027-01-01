import { beforeEach, describe, expect, it, vi } from 'vitest'

type Page = { setImmediate?: (callback: () => void) => void }

/** Loads the module as a page does, in WebKit or not. */
async function load({ webkit }: { webkit: boolean }) {
  if (webkit) vi.stubGlobal('GestureEvent', class {})
  await import('./reactScheduling')
  return (window as Page).setImmediate
}

/** Resolves once the window has got a message posted now, after those posted before it. */
const nextMessage = (data: string) =>
  new Promise<void>((resolve) => {
    window.addEventListener('message', function heard(event) {
      if (event.data !== data) return
      window.removeEventListener('message', heard)
      resolve()
    })
    window.postMessage(data, location.origin)
  })

beforeEach(() => {
  vi.resetModules()
  // Node's own, which no browser has.
  vi.stubGlobal('setImmediate', undefined)
  // jsdom's own calls itself without end where Stryker runs the tests, outside a VM context; the
  // browser's runs in e2e/smoke/message-channels.smoke.ts.
  vi.stubGlobal('postMessage', (data: unknown) => {
    setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })))
  })
})

describe('reactScheduling', () => {
  it('in WebKit, runs each callback once, in order, after the code that asked', async () => {
    const setImmediate = await load({ webkit: true })
    const ran: string[] = []
    setImmediate?.(() => ran.push('first'))
    setImmediate?.(() => ran.push('second'))
    expect(ran).toEqual([])

    await nextMessage('after both')
    expect(ran).toEqual(['first', 'second'])
  })

  it("leaves a callback waiting through another's message", async () => {
    const setImmediate = await load({ webkit: true })
    const callback = vi.fn()
    const other = nextMessage('not ours')
    setImmediate?.(callback)

    await other
    expect(callback).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(callback).toHaveBeenCalledOnce())
  })

  it('goes on after a callback that throws', async () => {
    const setImmediate = await load({ webkit: true })
    const failed = vi.fn((event: ErrorEvent) => event.preventDefault())
    window.addEventListener('error', failed, { once: true })
    const callback = vi.fn()
    setImmediate?.(() => {
      throw new Error('a render failed')
    })
    setImmediate?.(callback)

    await vi.waitFor(() => expect(callback).toHaveBeenCalledOnce())
    expect(failed).toHaveBeenCalledOnce()
  })

  it("leaves other browsers to the scheduler's own channel", async () => {
    expect(await load({ webkit: false })).toBeUndefined()
  })
})
