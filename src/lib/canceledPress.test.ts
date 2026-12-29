import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { trackCanceledPress } from './canceledPress'

const press = () => document.documentElement.dataset.press
let stop: () => void

beforeEach(() => {
  stop = trackCanceledPress()
})

afterEach(() => stop())

describe('trackCanceledPress', () => {
  it('marks the page from the moment the browser takes a press for a scroll until the next press', () => {
    fireEvent.pointerDown(document.body, { isPrimary: true })
    expect(press()).toBeUndefined()

    fireEvent.pointerCancel(document.body)
    expect(press()).toBe('canceled')

    fireEvent.pointerDown(document.body, { isPrimary: true })
    expect(press()).toBeUndefined()
  })

  it('keeps the mark as a second finger comes down in the scroll', () => {
    fireEvent.pointerCancel(document.body)
    fireEvent.pointerDown(document.body, { isPrimary: false })
    expect(press()).toBe('canceled')
  })

  it('leaves a press that ends as a tap unmarked', () => {
    fireEvent.pointerDown(document.body, { isPrimary: true })
    fireEvent.pointerUp(document.body, { isPrimary: true })
    expect(press()).toBeUndefined()
  })

  it('hears a press whose event a component keeps to itself', () => {
    const own = document.body.appendChild(document.createElement('div'))
    own.addEventListener('pointerdown', (event) => event.stopPropagation())
    own.addEventListener('pointercancel', (event) => event.stopPropagation())
    fireEvent.pointerCancel(own)
    expect(press()).toBe('canceled')
    fireEvent.pointerDown(own, { isPrimary: true })
    expect(press()).toBeUndefined()
    own.remove()
  })

  it('clears the mark as it stops, and leaves the page alone from then on', () => {
    fireEvent.pointerCancel(document.body)
    stop()
    expect(press()).toBeUndefined()
    fireEvent.pointerCancel(document.body)
    expect(press()).toBeUndefined()

    document.documentElement.dataset.press = 'of another'
    fireEvent.pointerDown(document.body, { isPrimary: true })
    expect(press()).toBe('of another')
    delete document.documentElement.dataset.press
  })
})
