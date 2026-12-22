import { act } from '@testing-library/react'
import { vi } from 'vitest'

/**
 * For tests: stubs IntersectionObserver, which jsdom hasn't, so nothing is in view until the test
 * says so. Returns `show`, which tells the observers of `element` how much of it is in view, from 0
 * to 1, as the browser does when it crosses their threshold, and `watched`, whether any still
 * observes it. Vitest puts it back before each test.
 */
export function stubOnScreen(): { show: (element: Element, ratio?: number) => void; watched: (element: Element) => boolean } {
  const observers = new Map<StubObserver, Set<Element>>()
  class StubObserver {
    readonly tell: (entries: { isIntersecting: boolean }[]) => void
    readonly threshold: number
    constructor(tell: (entries: { isIntersecting: boolean }[]) => void, options: { threshold?: number } = {}) {
      this.tell = tell
      this.threshold = options.threshold ?? 0
      observers.set(this, new Set())
    }
    observe(element: Element) {
      observers.get(this)?.add(element)
    }
    disconnect() {
      observers.delete(this)
    }
  }
  vi.stubGlobal('IntersectionObserver', StubObserver)
  const of = (element: Element) => [...observers].filter(([, elements]) => elements.has(element)).map(([observer]) => observer)
  return {
    show: (element, ratio = 1) => act(() => of(element).forEach((observer) => observer.tell([{ isIntersecting: ratio > 0 && ratio >= observer.threshold }]))),
    watched: (element) => of(element).length > 0,
  }
}
