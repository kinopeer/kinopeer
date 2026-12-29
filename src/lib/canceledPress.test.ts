import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trackCanceledPress } from './canceledPress'

let stop: () => void
const marked = () => [...document.querySelectorAll('[data-canceled]')].map((element) => element.id)
const inside = (id: string) => document.querySelector(`#${id} span`)!

beforeEach(() => {
  document.body.innerHTML = ['a', 'button', 'select', 'label'].map((tag) => `<${tag} id="${tag}"><span></span></${tag}>`).join('') + '<p id="p"><span></span></p>'
  // A select takes no span from the parser.
  document.querySelector('select')!.append(document.createElement('span'))
  stop = trackCanceledPress()
})

afterEach(() => {
  stop()
  document.body.innerHTML = ''
})

describe('trackCanceledPress', () => {
  it.each(['a', 'button', 'select', 'label'])('marks the %s whose press the browser takes for a scroll, until the next press', (id) => {
    fireEvent.pointerDown(inside(id))
    expect(marked()).toEqual([])

    fireEvent.pointerCancel(inside(id))
    expect(marked()).toEqual([id])

    fireEvent.pointerDown(inside('p'))
    expect(marked()).toEqual([])
  })

  it('marks nothing for a scroll that starts beside what can be tapped, without an error', () => {
    const onError = vi.fn((event: Event) => event.preventDefault())
    window.addEventListener('error', onError)
    fireEvent.pointerDown(inside('p'))
    fireEvent.pointerCancel(inside('p'))
    window.removeEventListener('error', onError)
    expect(marked()).toEqual([])
    expect(onError).not.toHaveBeenCalled()
  })

  it('leaves a press that ends as a tap unmarked', () => {
    fireEvent.pointerDown(inside('a'))
    fireEvent.pointerUp(inside('a'))
    expect(marked()).toEqual([])
  })

  it('stops listening and clears the mark', () => {
    fireEvent.pointerCancel(inside('a'))
    stop()
    expect(marked()).toEqual([])
    fireEvent.pointerCancel(inside('a'))
    expect(marked()).toEqual([])
  })
})
