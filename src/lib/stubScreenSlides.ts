import { act } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'

/** A slide the app asked the browser for, as `stubScreenSlides` keeps it. */
export interface StubbedSlide {
  types: string[]
  /** Whether the app ended it early (`skipTransition`). */
  skipped: boolean
}

/**
 * For tests: gives jsdom the two browser APIs a phone's screens slide with, which it has neither of.
 * `document.startViewTransition` only keeps what it's given: the browser asks for the next screen once
 * it has a picture of this one, which is `update()`. `navigation` says where the history is by the index
 * React Router keeps in each entry, `navigate()` sends the event every move starts with, and `back()` is
 * the browser's Back whole, `byBrowser` when the browser animates it itself (iOS's swipe), `canIntercept` false
 * when it goes to another document's entry, which a page can't intercept; both return the event's `intercept`.
 */
export function stubScreenSlides({ reducedMotion = false } = {}) {
  const slides: StubbedSlide[] = []
  const updates: (() => void)[] = []
  class ViewTransition {
    types = new Set<string>()
  }
  Object.defineProperty(ViewTransition.prototype, 'types', { value: new Set<string>() })
  vi.stubGlobal('ViewTransition', ViewTransition)
  if (reducedMotion) vi.stubGlobal('matchMedia', (query: string) => ({ media: query, matches: query === '(prefers-reduced-motion: reduce)', addEventListener: () => {}, removeEventListener: () => {} }))
  const navigation = Object.defineProperty(new EventTarget(), 'currentEntry', { get: () => ({ index: (history.state as { idx?: number } | null)?.idx ?? 0 }) })
  vi.stubGlobal('navigation', navigation)
  document.startViewTransition = ((options: StartViewTransitionOptions) => {
    const slide: StubbedSlide = { types: [...(options.types ?? [])], skipped: false }
    slides.push(slide)
    updates.push(() => void options.update?.())
    let skip = () => {}
    const ready = new Promise<void>((_, reject) => (skip = () => reject(new DOMException('Skipped', 'AbortError'))))
    return { ready, skipTransition: () => ((slide.skipped = true), skip()) }
  }) as unknown as typeof document.startViewTransition
  onTestFinished(() => void Reflect.deleteProperty(document, 'startViewTransition'))
  const navigate = (navigationType: string, { hasUAVisualTransition = false, canIntercept = true } = {}) => {
    const intercept = vi.fn()
    navigation.dispatchEvent(Object.assign(new Event('navigate'), { navigationType, hasUAVisualTransition, canIntercept, intercept }))
    return intercept
  }
  return {
    slides,
    /** The pictures asked for so far are taken, or the first `count` of them: the next screens show. */
    update: (count = updates.length) => act(async () => updates.splice(0, count).forEach((run) => run())),
    navigate,
    back: async ({ byBrowser = false, canIntercept = true } = {}) => {
      const intercept = navigate('traverse', { hasUAVisualTransition: byBrowser, canIntercept })
      const moved = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
      await act(async () => {
        history.back()
        await moved
      })
      return intercept
    },
  }
}
