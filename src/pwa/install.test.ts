import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addLaunchImage, getInstallMethod, listenForInstallPrompt, promptInstall, resetInstallState, useInstallMethod } from './install'

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
const MAC_SAFARI_16 =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15'
const MAC_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
const MAC_FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:144.0) Gecko/20100101 Firefox/144.0'

listenForInstallPrompt()

function installPrompt(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(() => Promise.resolve()),
    userChoice: Promise.resolve({ outcome }),
  })
  act(() => void window.dispatchEvent(event))
  return event
}

function userAgent(agent: string, maxTouchPoints = 0) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent)
  // jsdom has no maxTouchPoints.
  Object.defineProperty(navigator, 'maxTouchPoints', { value: maxTouchPoints, configurable: true })
}

afterEach(() => {
  resetInstallState()
})

describe('getInstallMethod', () => {
  it('uses the Share menu steps in Safari on iPhone, iPad and Mac', () => {
    userAgent(IPHONE)
    expect(getInstallMethod()).toBe('ios')
    userAgent(MAC_SAFARI, 5) // iPadOS reports a Mac
    expect(getInstallMethod()).toBe('ios')
    userAgent(MAC_SAFARI)
    expect(getInstallMethod()).toBe('mac')
  })

  it('offers nothing where the browser can\'t install the app', () => {
    for (const agent of [MAC_SAFARI_16, MAC_CHROME, MAC_FIREFOX]) {
      userAgent(agent)
      expect(getInstallMethod()).toBeNull()
    }
  })

  it('offers nothing when already running as the app', () => {
    userAgent(IPHONE)
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    expect(getInstallMethod()).toBeNull()
  })
})

describe('install prompt', () => {
  it('keeps the browser prompt for later and shows it on request', async () => {
    userAgent(MAC_CHROME)
    const { result } = renderHook(() => useInstallMethod())
    expect(result.current).toBeNull()

    const event = installPrompt()
    expect(event.defaultPrevented).toBe(true)
    expect(result.current).toBe('prompt')

    let accepted = false
    await act(async () => {
      accepted = await promptInstall()
    })
    expect(event.prompt).toHaveBeenCalledOnce()
    expect(accepted).toBe(true)
    // A prompt can be shown only once.
    expect(result.current).toBeNull()
  })

  it('reports a dismissed prompt', async () => {
    installPrompt('dismissed')
    expect(await promptInstall()).toBe(false)
  })

  it('stops offering once the app is installed', () => {
    userAgent(IPHONE)
    const { result } = renderHook(() => useInstallMethod())
    act(() => void window.dispatchEvent(new Event('appinstalled')))
    expect(result.current).toBeNull()
  })
})

describe('addLaunchImage', () => {
  const link = () => document.querySelector<HTMLLinkElement>('link[rel="apple-touch-startup-image"]')

  beforeEach(() => {
    vi.stubGlobal('screen', { width: 402, height: 874 })
    vi.stubGlobal('devicePixelRatio', 3)
  })
  afterEach(() => {
    link()?.remove()
    Reflect.deleteProperty(navigator, 'standalone')
  })

  it.each([
    ['an iPhone', IPHONE, 5, { standalone: false }],
    ['an iPhone whose browser doesn’t say if it’s the app', IPHONE, 5, {}],
    ['an iPad, which says it’s a Mac', MAC_SAFARI, 5, { standalone: false }],
  ])('gives %s the image it keeps for the app’s starts, the size of its screen and as dark as the app (#907)', (_, agent, touchPoints, says) => {
    userAgent(agent, touchPoints)
    Object.assign(navigator, says)
    addLaunchImage()
    const [type, image] = link()!.href.split(',')
    expect(type).toBe('data:image/svg+xml')
    const svg = new DOMParser().parseFromString(decodeURIComponent(image!), 'image/svg+xml').documentElement
    expect([svg.getAttribute('width'), svg.getAttribute('height')]).toEqual(['1206', '2622'])
    expect(svg.innerHTML).toContain('width="100%" height="100%" fill="#0e1113"')
  })

  it.each([
    ['in the installed app', IPHONE, true, {}],
    ['in the installed app, where only iOS’s own flag says so', IPHONE, false, { standalone: true }],
    ['in Safari on a Mac', MAC_SAFARI, false, {}],
    ['in a browser that installs no app this way', MAC_CHROME, false, {}],
  ])('gives none %s', (_, agent, displayMode, says) => {
    userAgent(agent)
    Object.assign(navigator, says)
    vi.stubGlobal('matchMedia', () => ({ matches: displayMode }))
    addLaunchImage()
    expect(link()).toBeNull()
  })
})
