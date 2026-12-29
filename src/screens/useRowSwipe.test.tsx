import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRowSwipe } from './useRowSwipe'

const sentBack = vi.fn()
const pressed = vi.fn()
const rendered = vi.fn()
const BACK = { left: 0, behavior: 'smooth' }

/** A list of three rows, each saying whether it's aside, with a link and a shortcut. */
function List({ rows = ['a', 'b', 'c'] }: { rows?: string[] }) {
  const { swiped, list } = useRowSwipe()
  rendered()
  return (
    <div ref={list}>
      {rows.map((hash) => (
        <div key={hash} className="dl-swipe" data-hash={hash} data-testid={hash}>
          <button type="button" onClick={() => pressed(`open ${hash}`)}>{`open ${hash}`}</button>
          <div className="dl-swipe-actions">
            <button type="button" onClick={() => pressed(`delete ${hash}`)}>{`delete ${hash}`}</button>
          </div>
          {swiped.has(hash) && <p>{`${hash} aside`}</p>}
        </div>
      ))}
      <button type="button" onClick={() => pressed('elsewhere')}>
        elsewhere
      </button>
      <div data-testid="other" />
    </div>
  )
}

/** The browser scrolled the element to `left`. */
function scrolls(id: string, left: number) {
  const element = screen.getByTestId(id)
  element.scrollLeft = left
  fireEvent.scroll(element)
}

/** A finger tapped the button. Whether the browser goes on to do what a click there does, such as follow a link. */
function taps(name: string) {
  const button = screen.getByRole('button', { name })
  fireEvent.pointerDown(button)
  return fireEvent.click(button)
}

const aside = () => screen.queryAllByText(/ aside$/).map((row) => row.textContent)

beforeEach(() => {
  vi.resetAllMocks()
  // jsdom has no element.scrollTo. The browser's takes a while, so nothing moves here until `scrolls`.
  Element.prototype.scrollTo = function (this: Element, options: ScrollToOptions) {
    sentBack((this as HTMLElement).dataset.hash, options)
  } as Element['scrollTo']
})

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'scrollTo')
})

describe('useRowSwipe', () => {
  it('says which row is aside, from its first move until it’s back', () => {
    render(<List />)
    expect(aside()).toEqual([])
    scrolls('a', 1)
    expect(aside()).toEqual(['a aside'])
    // Nothing renders while it only moves.
    rendered.mockClear()
    scrolls('a', 168)
    scrolls('a', 1)
    expect(rendered).not.toHaveBeenCalled()
    expect(aside()).toEqual(['a aside'])
    expect(sentBack).not.toHaveBeenCalled()
    scrolls('a', 0)
    expect(aside()).toEqual([])
  })

  it('sends the open row back as another starts to move', () => {
    render(<List />)
    scrolls('a', 168)
    scrolls('b', 1)
    expect(sentBack.mock.calls).toEqual([['a', BACK]])
    expect(aside()).toEqual(['a aside', 'b aside'])
    scrolls('b', 168)
    scrolls('a', 0)
    expect(aside()).toEqual(['b aside'])
    expect(sentBack).toHaveBeenCalledTimes(1)
    // The one open now is the second, and a tap closes it.
    fireEvent.click(screen.getByRole('button', { name: 'open c' }))
    expect(sentBack.mock.calls.slice(1)).toEqual([['b', BACK]])
    expect(pressed).not.toHaveBeenCalled()
  })

  it('sends a row still opening after its swipe back again, so the last one swiped stays open', () => {
    render(<List />)
    scrolls('a', 60)
    scrolls('b', 1)
    expect(sentBack).toHaveBeenCalledTimes(1)
    // On its way back it's left alone, further aside it isn't.
    scrolls('a', 40)
    expect(sentBack).toHaveBeenCalledTimes(1)
    scrolls('a', 90)
    // Sent back at once, with reduced motion, it's carried to the same place again.
    scrolls('a', 90)
    expect(sentBack.mock.calls.slice(1)).toEqual([['a', BACK], ['a', BACK]])
    scrolls('b', 100)
    expect(sentBack).toHaveBeenCalledTimes(3)
    // It was back already, and the rest of its swipe carries it aside once more.
    scrolls('a', 0)
    scrolls('a', 30)
    expect(sentBack.mock.calls.slice(3)).toEqual([['a', BACK]])
  })

  it('sends a row that stopped short of its place back again, and leaves the open one where it stopped', () => {
    render(<List />)
    scrolls('a', 60)
    scrolls('b', 1)
    scrolls('a', 2)
    expect(sentBack).toHaveBeenCalledTimes(1)
    fireEvent(screen.getByTestId('a'), new Event('scrollend'))
    expect(sentBack.mock.calls.slice(1)).toEqual([['a', BACK]])
    scrolls('b', 168)
    fireEvent(screen.getByTestId('b'), new Event('scrollend'))
    expect(sentBack).toHaveBeenCalledTimes(2)
  })

  // A browser without `scrollend` says nothing of a row that stopped short.
  it('sends a row left short of its place back again as the next one closes', () => {
    render(<List />)
    scrolls('a', 60)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'open b' }))
    scrolls('a', 2)
    scrolls('b', 168)
    expect(sentBack).toHaveBeenCalledTimes(1)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'elsewhere' }))
    expect(sentBack.mock.calls.slice(1)).toEqual([['a', BACK], ['b', BACK]])
  })

  it('leaves a row on its way back to it as the open one is touched', () => {
    render(<List />)
    scrolls('a', 168)
    scrolls('b', 168)
    scrolls('a', 90)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'open b' }))
    expect(sentBack.mock.calls).toEqual([['a', BACK]])
  })

  it('has a closed row touched before it moved be the open one again', () => {
    render(<List />)
    scrolls('a', 168)
    taps('delete a')
    fireEvent.pointerDown(screen.getByRole('button', { name: 'open a' }))
    pressed.mockClear()
    expect(taps('open b')).toBe(false)
    expect(sentBack.mock.calls).toEqual([['a', BACK], ['a', BACK]])
    expect(pressed).not.toHaveBeenCalled()
  })

  it.each([
    ['a finger', fireEvent.pointerDown],
    ['a trackpad', fireEvent.wheel],
  ])('keeps open a row swiped again on its way back, by %s', (_by, touch) => {
    render(<List />)
    scrolls('a', 168)
    scrolls('b', 20)
    sentBack.mockClear()
    touch(screen.getByRole('button', { name: 'open a' }))
    scrolls('a', 120)
    expect(sentBack.mock.calls).toEqual([['b', BACK]])
    scrolls('a', 168)
    expect(sentBack).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a finger on another row', fireEvent.pointerDown, 'open b'],
    ['a finger off the list', fireEvent.pointerDown, 'elsewhere'],
    ['a wheel over another row', fireEvent.wheel, 'open b'],
  ])('sends the open row back at once, and once, by %s', (_by, touch, name) => {
    render(<List />)
    scrolls('a', 168)
    touch(screen.getByRole('button', { name }))
    expect(sentBack.mock.calls).toEqual([['a', BACK]])
    // Sent back at each of them, it would start over each time.
    scrolls('a', 90)
    touch(screen.getByRole('button', { name }))
    expect(sentBack).toHaveBeenCalledTimes(1)
  })

  // The browser scrolls the page itself as what's above the view changes, to keep the rest in
  // place, and a finger does from the open row: neither closes it (#904).
  it.each([
    ['swiped', () => {}],
    ['touched again', () => fireEvent.pointerDown(screen.getByRole('button', { name: 'open a' }))],
    ['turned by a wheel', () => fireEvent.wheel(screen.getByRole('button', { name: 'open a' }))],
  ])('leaves the open row, %s, as the page or something else on it scrolls', (_state, before) => {
    render(<List />)
    scrolls('a', 168)
    before()
    fireEvent.scroll(document)
    scrolls('other', 20)
    scrolls('a', 168)
    expect(sentBack).not.toHaveBeenCalled()
    expect(aside()).toEqual(['a aside'])
  })

  it('only sends the open row back on a tap on the list', () => {
    render(<List />)
    scrolls('a', 168)
    expect(taps('open b')).toBe(false)
    expect(sentBack.mock.calls).toEqual([['a', BACK]])
    expect(pressed).not.toHaveBeenCalled()
    scrolls('a', 0)
    taps('open b')
    expect(pressed.mock.calls).toEqual([['open b']])
  })

  it('takes a tap after the touch that closed a row went on to scroll the page', () => {
    render(<List />)
    scrolls('a', 168)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'open b' }))
    scrolls('a', 0)
    expect(taps('open b')).toBe(true)
    expect(pressed.mock.calls).toEqual([['open b']])
  })

  it.each([
    ['tapped the list', () => taps('open b')],
    ['tapped off the list', () => taps('elsewhere')],
  ])('takes a click with no touch of its own, as from a keyboard, after the touch that closed a row %s', (_what, touch) => {
    render(<List />)
    scrolls('a', 168)
    touch()
    scrolls('a', 0)
    pressed.mockClear()
    expect(fireEvent.click(screen.getByRole('button', { name: 'open c' }))).toBe(true)
    expect(pressed.mock.calls).toEqual([['open c']])
  })

  it('takes a click with no touch of its own after a finger dragged the open row closed', () => {
    render(<List />)
    scrolls('a', 168)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'open a' }))
    scrolls('a', 0)
    fireEvent.click(screen.getByRole('button', { name: 'open b' }))
    expect(pressed.mock.calls).toEqual([['open b']])
  })

  it('has a click with no touch before it, as from a keyboard, only close the open row', () => {
    render(<List />)
    scrolls('a', 168)
    fireEvent.click(screen.getByRole('button', { name: 'open b' }))
    expect(sentBack.mock.calls).toEqual([['a', BACK]])
    expect(pressed).not.toHaveBeenCalled()
  })

  it('leaves the taps alone while the closed row is on its way back', () => {
    render(<List />)
    scrolls('a', 168)
    taps('open b')
    scrolls('a', 90)
    taps('open b')
    expect(pressed.mock.calls).toEqual([['open b']])
    expect(sentBack).toHaveBeenCalledTimes(1)
  })

  it('keeps a second tap from the closed row’s card until it’s at its place', () => {
    render(<List />)
    scrolls('a', 168)
    taps('delete a')
    scrolls('a', 40)
    taps('open a')
    expect(pressed.mock.calls).toEqual([['delete a']])
    expect(sentBack).toHaveBeenCalledTimes(2)
    scrolls('a', 0)
    taps('open a')
    expect(pressed.mock.calls).toEqual([['delete a'], ['open a']])
  })

  it.each(['delete a', 'elsewhere'])('sends the open row back on a tap on %s, which does its work', (name) => {
    render(<List />)
    scrolls('a', 168)
    taps(name)
    expect(sentBack.mock.calls).toEqual([['a', BACK]])
    expect(pressed.mock.calls).toEqual([[name]])
  })

  it('leaves the taps alone once the open row’s torrent is gone, and has the row closed as it’s back', () => {
    const { rerender } = render(<List />)
    scrolls('a', 168)
    rerender(<List rows={['b', 'c']} />)
    fireEvent.click(screen.getByRole('button', { name: 'open b' }))
    expect(pressed.mock.calls).toEqual([['open b']])
    rerender(<List />)
    expect(aside()).toEqual([])
  })

  // What the browser does with each row React puts into the list anew, the open one too as others
  // change places around it, and with no scroll event; jsdom keeps its scrollLeft.
  function putAnew(id: string, move: () => void) {
    screen.getByTestId(id).scrollLeft = 0
    move()
  }

  it.each([
    ['others change places around it', ['c', 'b', 'a'], 168],
    ['it moves itself', ['a', 'c', 'b'], 168],
    ['others change places in the middle of its swipe', ['c', 'b', 'a'], 60],
  ])('keeps the open row open, as far, as %s', (_what, rows, left) => {
    const { rerender } = render(<List />)
    scrolls('b', left)
    putAnew('b', () => rerender(<List rows={rows} />))
    expect(screen.getByTestId('b').scrollLeft).toBe(left)
    expect(aside()).toEqual(['b aside'])
    fireEvent.click(screen.getByRole('button', { name: 'open c' }))
    expect(pressed).not.toHaveBeenCalled()
    expect(sentBack.mock.calls).toEqual([['b', BACK]])
  })

  it('keeps the open row open as others change places after it was touched again', () => {
    const { rerender } = render(<List />)
    scrolls('b', 168)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'open b' }))
    putAnew('b', () => rerender(<List rows={['c', 'b', 'a']} />))
    expect(screen.getByTestId('b').scrollLeft).toBe(168)
    expect(aside()).toEqual(['b aside'])
  })

  it('leaves a row moving under the finger where it is, ahead of its last scroll event', () => {
    const { rerender } = render(<List />)
    scrolls('b', 60)
    screen.getByTestId('b').scrollLeft = 90
    rerender(<List rows={['a', 'b', 'c']} />)
    expect(screen.getByTestId('b').scrollLeft).toBe(90)
  })

  it('has a row on its way back at rest once it’s put into the list anew', () => {
    const { rerender } = render(<List />)
    scrolls('b', 168)
    fireEvent.pointerDown(screen.getByTestId('other'))
    putAnew('b', () => rerender(<List rows={['c', 'b', 'a']} />))
    expect(screen.getByTestId('b').scrollLeft).toBe(0)
    expect(aside()).toEqual([])
    taps('open b')
    expect(pressed.mock.calls).toEqual([['open b']])
  })

  it('leaves nothing listening once the list is gone', () => {
    const added = vi.spyOn(document, 'addEventListener')
    const removed = vi.spyOn(document, 'removeEventListener')
    const ours = (calls: unknown[][]) =>
      calls
        .filter(([type]) => ['scroll', 'scrollend', 'pointerdown', 'wheel', 'click'].includes(type as string))
        // Taken off as the browser matches it: by its type, the function and whether it's of the capture phase.
        .map(([type, listener, options]) => [type, listener, typeof options === 'object' ? (options as AddEventListenerOptions).capture : options])
    const { unmount } = render(<List />)
    const listeners = ours(added.mock.calls)
    expect(listeners).toHaveLength(5)
    unmount()
    expect(ours(removed.mock.calls)).toEqual(listeners)
  })

  it('sends a row back at once with reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    render(<List />)
    scrolls('a', 168)
    fireEvent.pointerDown(screen.getByTestId('other'))
    expect(sentBack.mock.calls).toEqual([['a', { left: 0, behavior: 'auto' }]])
  })
})
