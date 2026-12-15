import { act } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'

/**
 * A phone sheet's slide off the screen as it closes (`slide` in `useSheetDrag.ts`), every one
 * started so far through when the test says `finish`; every other animation never ends. `slid` says whether the element slid off.
 */
export function stubSlide() {
  const finishes: (() => void)[] = []
  const animate = vi.fn(function (this: HTMLElement, keyframes: Keyframe[]) {
    const slide = keyframes[1]?.transform === 'translateY(100%)'
    return {
      finished: new Promise<void>((resolve) => slide && finishes.push(resolve)),
      cancel: vi.fn(),
      id: '',
      effect: { getTiming: () => ({ duration: 320, easing: 'ease-in' }) },
    }
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'animate', { value: animate, configurable: true })
  onTestFinished(() => void Reflect.deleteProperty(HTMLDialogElement.prototype, 'animate'))
  const slid = (element: Element) =>
    animate.mock.calls.some(([keyframes], index) => animate.mock.contexts[index] === element && keyframes[1]?.transform === 'translateY(100%)')
  return { slid, finish: () => act(async () => finishes.splice(0).forEach((resolve) => resolve())) }
}
