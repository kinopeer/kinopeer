import { describe, expect, it } from 'vitest'
import { transitionDuration } from './transitionDuration'

const style = (transitionProperty: string, transitionDuration: string) => ({ transitionProperty, transitionDuration }) as CSSStyleDeclaration

describe('transitionDuration', () => {
  it.each([
    ['in the property’s place in the list', 'opacity, height, transform', '0.1s, 0.32s, 0.2s', 320],
    ['from the durations repeated, when there are fewer', 'opacity, transform, height', '0.1s, 0.2s', 100],
    ['of the last entry that covers it, as in the browser', 'height, all', '0.1s, 0.2s', 200],
    ['of the first entry, when none covers it', 'opacity, transform', '0.1s, 0.2s', 100],
    ['as none with reduced motion', 'height', '0s', 0],
  ])('reads the duration %s', (_, properties, durations, ms) => {
    expect(transitionDuration(style(properties, durations), 'height')).toBe(ms)
  })
})
