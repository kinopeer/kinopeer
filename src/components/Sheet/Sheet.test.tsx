import { act, cleanup, createEvent, fireEvent, render as renderInto, screen, within, type RenderOptions } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef, useLayoutEffect, useState, type ReactNode, type RefObject } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { stubDesktop } from '../../lib/stubDesktop'
import { stubTouchScreen, swipeMovesPage } from '../../lib/stubTouchScreen'
import { ToastProvider, useToast } from '../Toast'
import { Sheet } from './Sheet'
import { SheetPresence } from './SheetPresence'
import { Dialog } from '../Dialog'
import { stretch, STRETCH_MAX } from './sheetDrag'
import { stubShowModal } from '../../test/showModal'
import { stubShowPopover } from '../../test/showPopover'
import { modalStack } from './sheetStack'

/** Every sheet renders inside a presence (#766), which never closes here unless a test's own does. */
const render = (ui: ReactNode, options?: RenderOptions) => renderInto(ui, { wrapper: SheetPresence, ...options })

const renderSheet = (props: Partial<Parameters<typeof Sheet>[0]> = {}) => {
  const onClose = vi.fn()
  render(
    <Sheet open onClose={onClose} title="Add release" subtitle="Dune" footer={<button type="button">Download</button>} {...props}>
      <p>Options</p>
    </Sheet>,
  )
  return onClose
}

/** A slide off the screen (`slide`) that never ends, of the given length. */
function slideStub(duration = 320) {
  return { finished: new Promise<void>(() => {}), cancel: vi.fn(), id: '', effect: { getTiming: () => ({ duration, easing: 'ease-in' }) } }
}


/** A finger's touch event, its time 1 s into the page plus `timeStamp`. */
type TouchType = 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel'
/** A touch event of one finger at (x, y); false when its default was prevented. */
const touch = (
  type: TouchType,
  target: Element,
  clientY: number,
  timeStamp = 0,
  init: { x?: number; id?: number; fingers?: number; cancelable?: boolean } = {},
) => {
  const point = { identifier: init.id ?? 1, clientX: init.x ?? 100, clientY, target }
  const lifted = type === 'touchEnd' || type === 'touchCancel'
  const others = Array.from({ length: (init.fingers ?? 1) - 1 }, (_, index) => ({ ...point, identifier: 10 + index }))
  const event = createEvent[type](target, {
    touches: lifted ? others : [point, ...others],
    changedTouches: [point],
    cancelable: init.cancelable ?? true,
  })
  Object.defineProperty(event, 'timeStamp', { value: 1000 + timeStamp })
  return fireEvent(target, event)
}

describe('Sheet', () => {
  it('refuses to render outside a SheetPresence, where its owner taking it away would cut its slide (#766)', () => {
    // React reports the error too; only the throw is the test's.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() =>
      renderInto(
        <Sheet open onClose={vi.fn()} title="Speed limits">
          <p>Limits</p>
        </Sheet>,
      ),
    ).toThrow('A Sheet renders inside a SheetPresence')
  })

  it('is a dialog named by its title, with the content and the footer', () => {
    renderSheet()
    const dialog = screen.getByRole('dialog', { name: 'Add release' })
    expect(dialog).toHaveTextContent('Dune')
    expect(dialog).toHaveTextContent('Options')
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument()
  })

  // What it does with it, over the sizes jsdom has none of, is in sheetResize.test.ts.
  it('watches its content’s height for as long as it’s open', () => {
    const watched = new Set<Element>()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        mine = new Set<Element>()
        observe(element: Element) {
          this.mine.add(element)
          watched.add(element)
        }
        disconnect() {
          for (const element of this.mine) watched.delete(element)
        }
      },
    )
    // As the browser has it, else there's nothing to glide with; jsdom has none.
    Object.defineProperty(HTMLElement.prototype, 'animate', { value: () => slideStub(), configurable: true })
    onTestFinished(() => void Reflect.deleteProperty(HTMLElement.prototype, 'animate'))
    const ui = (open: boolean) => (
      <Sheet open={open} onClose={vi.fn()} title="Add release">
        <p>Options</p>
      </Sheet>
    )
    const { rerender } = render(ui(false))
    expect(watched.size).toBe(0)
    rerender(ui(true))
    const content = screen.getByText('Options').parentElement!
    expect(watched).toContain(content)
    // On its way off the screen, its content still in it.
    rerender(ui(false))
    expect(content).toBeInTheDocument()
    expect(watched.size).toBe(0)
  })

  it('draws a subtitle and a footer only when given them', () => {
    renderSheet()
    expect(screen.getByText('Dune')).toHaveClass('t-cap')
    cleanup()
    renderSheet({ subtitle: undefined, footer: undefined })
    const sheet = screen.getByRole('dialog', { name: 'Add release' })
    expect(sheet.querySelector('.ks-sheet-foot')).toBeNull()
    expect(sheet.querySelector('.ks-sheet-title .t-cap')).toBeNull()
  })

  it('pins a failure over the footer’s button, outside the content that scrolls (#869)', () => {
    renderSheet({ failure: <p role="alert">Not added</p> })
    const foot = screen.getByRole('alert').parentElement!
    expect(foot).toHaveClass('ks-sheet-foot')
    expect([...foot.children]).toEqual([screen.getByRole('alert'), screen.getByRole('button', { name: 'Download' })])
  })

  it('pins a failure with no footer to go with', () => {
    renderSheet({ footer: undefined, failure: <p role="alert">Not paused</p> })
    expect(screen.getByRole('alert').parentElement).toHaveClass('ks-sheet-foot')
  })

  it('brings the field being typed in back into view each time a failure shows or goes (#869)', () => {
    stubTouchScreen()
    const sheet = (failure?: ReactNode) => (
      <Sheet open onClose={vi.fn()} title="Speed limits" footer={<button type="button">Save</button>} failure={failure}>
        <input aria-label="Limit" />
      </Sheet>
    )
    const { rerender } = render(sheet())
    const dialog = screen.getByRole('dialog')
    const field = screen.getByRole('textbox', { name: 'Limit' })
    dialog.style.overflowY = 'auto'
    Object.defineProperty(dialog, 'scrollHeight', { value: 600 })
    Object.defineProperty(dialog, 'clientHeight', { value: 200 })
    // The failure takes the sheet's last 120px.
    vi.spyOn(dialog, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100, 400, screen.queryByRole('alert') ? 80 : 200))
    vi.spyOn(field, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 200 - dialog.scrollTop, 400, 48))
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => callback(0))
    field.focus()
    expect(dialog.scrollTop).toBe(0)

    rerender(sheet(<p role="alert">Not saved</p>))
    expect(dialog.scrollTop).toBe(68)
    // Pressed again: the error goes, and the title row is pinned over the field again; then the next one shows.
    dialog.scrollTop = 150
    rerender(sheet())
    expect(dialog.scrollTop).toBe(100)
    dialog.scrollTop = 0
    rerender(sheet(<p role="alert">Not saved</p>))
    expect(dialog.scrollTop).toBe(68)
    // The same error in a later render leaves the sheet where it's scrolled.
    dialog.scrollTop = 0
    rerender(sheet(<p role="alert">Not saved</p>))
    expect(dialog.scrollTop).toBe(0)
  })

  it('brings the field over a failure once the glide that held its scroller is through', () => {
    let report = () => {}
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        report = callback
      }
      observe() {}
      disconnect() {}
    })
    const animations: Array<ReturnType<typeof slideStub> & { onfinish?: () => void }> = []
    Object.defineProperty(HTMLElement.prototype, 'animate', { value: () => (animations.push(slideStub()), animations.at(-1)), configurable: true })
    onTestFinished(() => void Reflect.deleteProperty(HTMLElement.prototype, 'animate'))
    const sheet = (failure?: ReactNode) => (
      <Sheet open onClose={vi.fn()} title="Speed limits" failure={failure}>
        <input aria-label="Limit" />
      </Sheet>
    )
    const { rerender } = render(sheet())
    const dialog = screen.getByRole('dialog')
    const field = screen.getByRole('textbox', { name: 'Limit' })
    dialog.style.transitionProperty = 'height'
    dialog.style.transitionDuration = '0.32s'
    let height = 100
    const content = field.parentElement!
    Object.defineProperty(content, 'offsetHeight', { get: () => height })
    // Laid out once at its old height, for the glide to start from.
    Object.defineProperty(dialog, 'offsetHeight', { get: () => parseFloat(content.style.height) || height })
    report()
    Object.defineProperty(dialog, 'scrollHeight', { value: 600 })
    Object.defineProperty(dialog, 'clientHeight', { value: 80 })
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 400, 80))
    vi.spyOn(field, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 200 - dialog.scrollTop, 400, 48))
    field.focus()
    dialog.style.overflowY = 'hidden'
    rerender(sheet(<p role="alert">Not saved</p>))
    height = 200
    report()
    expect(dialog.scrollTop).toBe(0)
    dialog.style.overflowY = 'auto'
    for (const animation of animations) animation.onfinish?.()
    expect(dialog.scrollTop).toBe(68)
  })

  it('leaves a field swiped out of view in another sheet as this one opens, fails while closed or fails behind it', () => {
    const sheets = (front?: ReactNode) => (
      <>
        <Sheet open onClose={vi.fn()} title="Speed limits">
          <input aria-label="Limit" />
        </Sheet>
        {front}
      </>
    )
    const { rerender } = render(sheets())
    const dialog = screen.getByRole('dialog', { name: 'Speed limits' })
    const field = screen.getByRole('textbox', { name: 'Limit' })
    dialog.style.overflowY = 'auto'
    Object.defineProperty(dialog, 'scrollHeight', { value: 600 })
    Object.defineProperty(dialog, 'clientHeight', { value: 200 })
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 400, 200))
    vi.spyOn(field, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 200 - dialog.scrollTop, 400, 48))
    field.focus()
    dialog.scrollTop = 150

    const front = (open: boolean, failure?: string) => <Sheet key={String(open)} open={open} onClose={vi.fn()} title="Files" failure={failure}>Files</Sheet>
    rerender(sheets(front(false)))
    rerender(sheets(front(false, 'Not saved')))
    expect(dialog.scrollTop).toBe(150)
    rerender(sheets(front(true)))
    expect(dialog.scrollTop).toBe(150)
    // Open still, as a menu whose pause fails under the sheet opened over it.
    rerender(sheets(front(true, 'Not saved')))
    expect(dialog.scrollTop).toBe(150)
  })

  it('is where the app’s toasts show while it’s open, since the page behind it is inert', () => {
    const Toaster = () => {
      const { show } = useToast()
      return <button type="button" onClick={() => show('Checking the files')}>Toast</button>
    }
    render(
      <ToastProvider>
        <Toaster />
        <Sheet open onClose={vi.fn()} title="Add release">Options</Sheet>
      </ToastProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Toast', hidden: true }))
    expect(within(screen.getByRole('dialog', { name: 'Add release' })).getByRole('status')).toHaveTextContent('Checking the files')
  })

  it('renders nothing inside while closed', () => {
    renderSheet({ open: false })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Options')).not.toBeInTheDocument()
  })

  it('closes on Escape and on a click on the backdrop, not on its content', async () => {
    const onClose = renderSheet()
    await userEvent.click(screen.getByText('Options'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['on a phone', () => {}],
    ['on desktop', stubDesktop],
  ])('has one close button %s, which closes it', async (_, layout) => {
    layout()
    const onClose = renderSheet({ action: <button type="button">Reset</button> })
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  describe('as it opens on desktop, focuses the first control but its close button, which comes before the fields', () => {
    let restore: () => void = () => {}
    beforeEach(() => {
      stubDesktop()
      restore = stubShowModal()
    })
    afterEach(() => restore())
    const open = (props: Partial<Parameters<typeof Sheet>[0]>, content: ReactNode) =>
      render(
        <Sheet open onClose={vi.fn()} title="Speed limits" {...props}>
          {content}
        </Sheet>,
      )

    it('a field', () => {
      open({}, <input aria-label="Download limit" />)
      expect(screen.getByRole('textbox', { name: 'Download limit' })).toHaveFocus()
    })

    it('a control before the title, as the first thing in it', () => {
      open({ leading: <button type="button">Back</button> }, <input aria-label="Folder" />)
      expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus()
    })

    it('the close button where the sheet asks for it, ahead of an action that shouldn’t run on a stray key', () => {
      open({ focusClose: true }, <button type="button">Reset</button>)
      expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
    })

    it('the control the sheet names, such as its footer’s button', () => {
      const answer = createRef<HTMLButtonElement>()
      open(
        { initialFocus: answer, footer: <button ref={answer} type="button">Got it</button> },
        <button type="button">Privacy settings</button>,
      )
      expect(screen.getByRole('button', { name: 'Got it' })).toHaveFocus()
    })

    it('without a focus ring, since the sheet opened by itself and no key moved the focus there', () => {
      const focus = vi.spyOn(HTMLButtonElement.prototype, 'focus')
      const answer = createRef<HTMLButtonElement>()
      open({ initialFocus: answer, footer: <button ref={answer} type="button">Got it</button> }, null)
      expect(focus.mock.contexts.at(-1)).toBe(answer.current)
      expect(focus).toHaveBeenLastCalledWith({ focusVisible: false })
      focus.mockRestore()
    })

    it('and leaves the close button a control once it has', async () => {
      const onClose = vi.fn()
      open({ onClose }, <input aria-label="Folder" />)
      const close = screen.getByRole('button', { name: 'Close' })
      expect(close.inert).toBe(false)
      await userEvent.click(close)
      expect(onClose).toHaveBeenCalledOnce()
    })
  })

  describe('as it opens on a phone', () => {
    let restore: () => void = () => {}
    beforeEach(() => {
      restore = stubShowModal()
    })
    afterEach(() => restore())
    const open = (props: Partial<Parameters<typeof Sheet>[0]>, content: ReactNode) =>
      render(
        <Sheet open onClose={vi.fn()} title="Speed limits" {...props}>
          {content}
        </Sheet>,
      )

    // A field that took it would open the keyboard over the sheet before it was asked for.
    it('focuses nothing inside it, not even a field', () => {
      open({ leading: <button type="button">Back</button> }, <input aria-label="Download limit" />)
      expect(screen.getByRole('textbox', { name: 'Download limit' })).not.toHaveFocus()
      expect(screen.getByRole('button', { name: 'Back' })).not.toHaveFocus()
    })

    it('and leaves its content controls once it has', () => {
      open({}, <input aria-label="Download limit" />)
      // jsdom lets an inert field take focus, so what's read is inert itself, up the tree.
      const inert = (element: HTMLElement | null): boolean => !!element && (element.inert || inert(element.parentElement))
      expect(inert(screen.getByRole('textbox', { name: 'Download limit' }))).toBe(false)
    })

    it('still focuses the control the sheet names, such as its footer’s button', () => {
      const answer = createRef<HTMLButtonElement>()
      open({ initialFocus: answer, footer: <button ref={answer} type="button">Got it</button> }, <input aria-label="Folder" />)
      expect(screen.getByRole('button', { name: 'Got it' })).toHaveFocus()
    })
  })

  it('stays open when a dialog inside it is cancelled', () => {
    const onClose = vi.fn()
    render(
      <Sheet open onClose={onClose} title="Add release">
        <dialog open aria-label="Confirm" />
      </Sheet>,
    )
    fireEvent(screen.getByRole('dialog', { name: 'Confirm' }), new Event('cancel', { cancelable: true }))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('takes the large size for long lists', () => {
    renderSheet({ size: 'lg' })
    expect(screen.getByRole('dialog')).toHaveClass('ks-sheet', 'ks-sheet-lg')
  })

  it('is medium by default', () => {
    renderSheet()
    expect(screen.getByRole('dialog')).not.toHaveClass('ks-sheet-lg')
  })

  describe('dragged down by its top on a phone', () => {
    // The title row is the handle.
    const handle = () => screen.getByRole('heading', { name: 'Add release' })
    const dialog = () => screen.getByRole('dialog')
    // The row the drag handlers sit on; it has no role of its own.
    const handleRow = () => handle().closest('.ks-sheet-handle') as HTMLElement

    type PointerType = 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel'

    // fireEvent can't set timeStamp, which the flick's speed is measured from.
    const pointer = (type: PointerType, target: Element, clientY: number, timeStamp = 0, init: { pointerId?: number; button?: number } = {}) => {
      const event = createEvent[type](target, { pointerId: 1, button: 0, clientY, ...init })
      // From 1s on: React reads a timeStamp of 0 as missing and takes Date.now() instead.
      Object.defineProperty(event, 'timeStamp', { value: 1000 + timeStamp })
      fireEvent(target, event)
    }

    /** Down, two moves and up over `ms`; the last half of the way sets the speed it's let go at. */
    const drag = (target: Element, from: number, to: number, ms: number, end: PointerType = 'pointerUp') => {
      pointer('pointerDown', target, from, 0)
      pointer('pointerMove', target, (from + to) / 2, ms / 2)
      pointer('pointerMove', target, to, ms)
      pointer(end, target, to, ms)
    }

    // 200px in a second ends at 0.2 px/ms, too slow for a flick, so only the distance can close it.
    const slowDrag = (target: Element, from: number, to: number) => drag(target, from, to, 1000)

    // An error out of a handler reaches the page, not the test.
    const pageErrors = vi.fn((event: ErrorEvent) => event.preventDefault())

    afterEach(() => {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'animate')
      Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture')
      window.removeEventListener('error', pageErrors)
      pageErrors.mockClear()
    })

    it('follows the finger while dragged', () => {
      renderSheet()
      pointer('pointerDown', handle(), 100)
      pointer('pointerMove', handle(), 160)
      expect(dialog().style.transform).toBe('translateY(60px)')
    })

    it('gives a little above where it opened, never past its limit, and springs back without closing', () => {
      const onClose = renderSheet()
      pointer('pointerDown', handle(), 300)
      pointer('pointerMove', handle(), 280)
      const given = () => -parseFloat(dialog().style.transform.slice('translateY('.length))
      expect(given()).toBeCloseTo(stretch(20), 3)
      pointer('pointerMove', handle(), -5000)
      expect(given()).toBeGreaterThan(stretch(20))
      expect(given()).toBeLessThan(STRETCH_MAX)
      pointer('pointerUp', handle(), -5000)
      expect(dialog().style.transform).toBe('')
      expect(onClose).not.toHaveBeenCalled()
    })

    it('closes once dragged far enough, however slowly', () => {
      const onClose = renderSheet()
      slowDrag(handle(), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('needs a share of its height when that is further than the fixed distance', () => {
      const onClose = renderSheet()
      Object.defineProperty(dialog(), 'offsetHeight', { value: 1000 })
      // Far enough for a short sheet, not for this one; the rule's edges are sheetDrag.test's.
      slowDrag(handle(), 100, 300)
      expect(onClose).not.toHaveBeenCalled()
      slowDrag(handle(), 100, 500)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('closes on a quick flick, a short way', () => {
      const onClose = renderSheet()
      drag(handle(), 100, 140, 40)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('goes back up when held still after a flick before letting go', () => {
      const onClose = renderSheet()
      pointer('pointerDown', handle(), 100, 0)
      pointer('pointerMove', handle(), 120, 20)
      pointer('pointerMove', handle(), 140, 40)
      pointer('pointerUp', handle(), 140, 1000)
      expect(onClose).not.toHaveBeenCalled()
      expect(dialog().style.transform).toBe('')
    })

    it('ignores a second finger while one is dragging', () => {
      renderSheet()
      pointer('pointerDown', handle(), 100)
      pointer('pointerMove', handle(), 180, 100)
      pointer('pointerDown', handle(), 300, 150, { pointerId: 2 })
      pointer('pointerMove', handle(), 200, 200)
      expect(dialog().style.transform).toBe('translateY(100px)')
    })

    it('goes back up when it loses the pointer, however far it went', () => {
      const onClose = renderSheet()
      pointer('pointerDown', handle(), 100)
      pointer('pointerMove', handle(), 400, 100)
      // The browser fires it on the element that held the capture: the handle, the title's row.
      fireEvent.lostPointerCapture(handleRow(), { pointerId: 1 })
      expect(onClose).not.toHaveBeenCalled()
      expect(dialog().style.transform).toBe('')
    })

    it('keeps dragging when a part of the handle loses a capture of its own', () => {
      renderSheet()
      pointer('pointerDown', handle(), 100)
      pointer('pointerMove', handle(), 160, 100)
      fireEvent.lostPointerCapture(handle(), { pointerId: 1 })
      expect(dialog().style.transform).toBe('translateY(60px)')
    })

    it('drags inside a page element that has a role', () => {
      const onClose = vi.fn()
      render(
        <div role="status">
          <Sheet open onClose={onClose} title="Add release">
            <p>Options</p>
          </Sheet>
        </div>,
      )
      slowDrag(handle(), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('drags again after closing under a drag that never ended', () => {
      const onClose = vi.fn()
      const sheet = (open: boolean) => (
        <Sheet open={open} onClose={onClose} title="Add release">
          <p>Options</p>
        </Sheet>
      )
      const { rerender } = render(sheet(true))
      // A second finger, so the drag left behind can't be mistaken for the new one.
      pointer('pointerDown', handle(), 100, 0, { pointerId: 7 })
      rerender(sheet(false))
      rerender(sheet(true))
      slowDrag(handle(), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('takes over the opening slide where it has got to, and a spring back where it is', () => {
      // Where the browser has the sheet: partway up its opening slide, then down its spring back.
      let at = 'translateY(60px)'
      // And how far it has faded in.
      let faded = '0.4'
      // A finished slide no longer moves it, and has it fully faded in.
      const finish = vi.fn(() => {
        at = 'none'
        faded = '1'
      })
      class CSSAnimation {
        playState = 'running'
        finish = finish
      }
      vi.stubGlobal('CSSAnimation', CSSAnimation)
      vi.stubGlobal(
        'DOMMatrixReadOnly',
        class {
          m42: number
          constructor(transform: string) {
            this.m42 = Number(/translateY\((\d+)px\)/.exec(transform)?.[1] ?? 0)
          }
        },
      )
      renderSheet()
      const sheet = dialog()
      const computed = window.getComputedStyle
      vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
        const style = computed(element)
        if (element !== sheet) return style
        const now: Record<string, string> = { transform: at, opacity: faded }
        return new Proxy(style, { get: (target, key) => (typeof key === 'string' && key in now ? now[key] : Reflect.get(target, key)) })
      })
      const animations: object[] = [new CSSAnimation()]
      Object.defineProperty(sheet, 'getAnimations', { value: () => animations })
      pointer('pointerDown', handle(), 100, 0)
      expect(finish).toHaveBeenCalledOnce()
      // Held there, rather than jumping to where the slide ends.
      expect(sheet.style.transform).toBe('translateY(60px)')
      // And as faded in, rather than turning opaque under the finger.
      expect(sheet.style.opacity).toBe('0.4')
      pointer('pointerMove', handle(), 110, 100)
      expect(sheet.style.transform).toBe('translateY(70px)')
      pointer('pointerUp', handle(), 110, 1000)
      // The stylesheet's transition fades in the rest.
      expect(sheet.style.opacity).toBe('')

      // Halfway back up from that short drag: the transition, not the keyframes, which it leaves be.
      animations.splice(0, 1, { playState: 'running', finish })
      at = 'translateY(30px)'
      pointer('pointerDown', handle(), 100, 2000)
      expect(sheet.style.transform).toBe('translateY(30px)')
      expect(sheet.style.opacity).toBe('')
      pointer('pointerMove', handle(), 110, 2100)
      expect(sheet.style.transform).toBe('translateY(40px)')
      expect(finish).toHaveBeenCalledOnce()
      pointer('pointerUp', handle(), 110, 3000)

      // Fading in the rest after the first drag (a transition too) when grabbed again: held there,
      // rather than turning opaque when the drag stops the transition.
      animations.splice(0, 1)
      at = 'none'
      faded = '0.7'
      pointer('pointerDown', handle(), 100, 4000)
      expect(sheet.style.opacity).toBe('0.7')
    })

    it('opens fully faded in after a drag that cut its opening slide short closed it', () => {
      vi.stubGlobal(
        'CSSAnimation',
        class {
          playState = 'running'
          finish = () => {}
        },
      )
      const onClose = vi.fn()
      const sheet = (open: boolean) => (
        <Sheet open={open} onClose={onClose} title="Add release">
          <p>Options</p>
        </Sheet>
      )
      const { rerender } = render(sheet(true))
      const element = dialog()
      const computed = window.getComputedStyle
      vi.spyOn(window, 'getComputedStyle').mockImplementation((target) => {
        const style = computed(target)
        if (target !== element) return style
        return new Proxy(style, { get: (from, key) => (key === 'opacity' ? '0.4' : Reflect.get(from, key)) })
      })
      Object.defineProperty(element, 'getAnimations', { value: () => [new CSSAnimation()] })
      slowDrag(handle(), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
      rerender(sheet(false))
      rerender(sheet(true))
      expect(dialog().style.opacity).toBe('')
    })

    it('starts afresh after a press whose pointer was already gone', () => {
      const setPointerCapture = vi.fn().mockImplementationOnce(() => {
        throw new DOMException('No active pointer', 'NotFoundError')
      })
      Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { value: setPointerCapture, configurable: true })
      window.addEventListener('error', pageErrors)
      const onClose = renderSheet()
      pointer('pointerDown', handle(), 100, 0)
      pointer('pointerMove', handle(), 160, 100)
      expect(dialog().style.transform).toBe('')
      expect(pageErrors).not.toHaveBeenCalled()
      slowDrag(handle(), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('takes a tap on its top while it springs back for a tap, however far down it is', () => {
      vi.stubGlobal(
        'DOMMatrixReadOnly',
        class {
          m42 = 300
        },
      )
      const onClose = renderSheet()
      const computed = window.getComputedStyle
      const sheet = dialog()
      vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
        const style = computed(element)
        if (element !== sheet) return style
        return new Proxy(style, { get: (target, key) => (key === 'transform' ? 'translateY(300px)' : Reflect.get(target, key)) })
      })
      pointer('pointerDown', handle(), 100, 0)
      pointer('pointerUp', handle(), 100, 50)
      expect(onClose).not.toHaveBeenCalled()
      expect(dialog().style.transform).toBe('')
    })

    it("doesn't take a drag let go over the backdrop for a tap on it", () => {
      const onClose = renderSheet()
      slowDrag(handle(), 100, 140)
      // Where the browser sends the click to the nearest common ancestor: the dialog itself.
      fireEvent.click(dialog())
      expect(onClose).not.toHaveBeenCalled()
    })

    it('counts a slow drag of small steps as a drag, not a tap', () => {
      const onClose = renderSheet()
      pointer('pointerDown', handle(), 100, 0)
      for (let step = 1; step <= 10; step++) pointer('pointerMove', handle(), 100 + step, step * 50)
      pointer('pointerUp', handle(), 110, 500)
      fireEvent.click(dialog())
      expect(onClose).not.toHaveBeenCalled()
    })

    it('turns off text selection on its top once moved a few px, even in small steps, until let go', () => {
      renderSheet()
      pointer('pointerDown', handle(), 100, 0)
      pointer('pointerMove', handle(), 102, 50)
      expect(handleRow()).not.toHaveClass('is-dragging')
      pointer('pointerMove', handle(), 104, 100)
      expect(handleRow()).toHaveClass('is-dragging')
      pointer('pointerUp', handle(), 104, 100)
      expect(handleRow()).not.toHaveClass('is-dragging')
    })

    it('leaves text selection alone on a press that only wobbles', () => {
      const removeAllRanges = vi.fn()
      vi.stubGlobal('getSelection', () => ({ removeAllRanges }))
      renderSheet()
      pointer('pointerDown', handle(), 100, 0)
      pointer('pointerMove', handle(), 103, 50)
      pointer('pointerMove', handle(), 97, 100)
      expect(handleRow()).not.toHaveClass('is-dragging')
      expect(removeAllRanges).not.toHaveBeenCalled()
    })

    it('clears a selection a long-press started once it becomes a drag', () => {
      const removeAllRanges = vi.fn()
      vi.stubGlobal('getSelection', () => ({ removeAllRanges }))
      renderSheet()
      pointer('pointerDown', handle(), 100, 0)
      pointer('pointerMove', handle(), 106, 50)
      pointer('pointerMove', handle(), 120, 100)
      // Once, as the drag starts, not again on every move after it.
      expect(removeAllRanges).toHaveBeenCalledOnce()
    })

    it('takes a flick at the end of a slow drag for a flick', () => {
      const onClose = renderSheet()
      pointer('pointerDown', handle(), 100, 0)
      for (let step = 1; step <= 3; step++) pointer('pointerMove', handle(), 100 + step * 5, step * 100)
      // 40px in the last 40ms: the slow start is older than the window the speed is measured over.
      pointer('pointerMove', handle(), 135, 320)
      pointer('pointerMove', handle(), 155, 340)
      pointer('pointerUp', handle(), 155, 340)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it("doesn't take one jittery pair of moves at the end of a slow drag for a flick", () => {
      const onClose = renderSheet()
      pointer('pointerDown', handle(), 100, 0)
      for (let step = 1; step <= 9; step++) pointer('pointerMove', handle(), 100 + step * 2.5, step * 50)
      // Two moves a millisecond apart, as iOS sometimes sends them: 1 px/ms on their own.
      pointer('pointerMove', handle(), 123.5, 451)
      pointer('pointerUp', handle(), 123.5, 451)
      expect(onClose).not.toHaveBeenCalled()
    })

    it('takes a tap on the backdrop after a drag that ended without a click', () => {
      const onClose = renderSheet()
      // A touch drag sends no click at all.
      slowDrag(handle(), 100, 140)
      fireEvent.pointerDown(dialog())
      fireEvent.click(dialog())
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('goes back up when let go after a short, slow drag', () => {
      const onClose = renderSheet()
      slowDrag(handle(), 100, 140)
      expect(onClose).not.toHaveBeenCalled()
      expect(dialog().style.transform).toBe('')
      // The stylesheet's transition springs it back, not one left inline by the drag.
      expect(dialog().style.transition).toBe('')
    })

    it('goes back up when the browser cancels the drag, however far it went', () => {
      const onClose = renderSheet()
      drag(handle(), 100, 400, 100, 'pointerCancel')
      expect(onClose).not.toHaveBeenCalled()
      expect(dialog().style.transform).toBe('')
    })

    it('follows only the pointer that started the drag, and ends only with it', () => {
      const onClose = renderSheet()
      pointer('pointerDown', handle(), 100)
      pointer('pointerMove', handle(), 160, 50)
      pointer('pointerMove', handle(), 400, 100, { pointerId: 2 })
      pointer('pointerUp', handle(), 400, 100, { pointerId: 2 })
      expect(dialog().style.transform).toBe('translateY(60px)')
      expect(onClose).not.toHaveBeenCalled()
    })

    it('measures a flick over its last two moves, even ones further apart than the window', () => {
      const onClose = renderSheet()
      // 75px in 150ms is 0.5 px/ms: a flick, though both moves can't fit in the 80ms window.
      pointer('pointerDown', handle(), 100, 0)
      pointer('pointerMove', handle(), 175, 150)
      pointer('pointerUp', handle(), 175, 150)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('keeps a move exactly the window old in the speed, with the moves after it', () => {
      const onClose = renderSheet()
      // From the press, 41px in 80ms is a flick (0.51 px/ms); from the move at 40ms, 1px in 40ms isn't.
      pointer('pointerDown', handle(), 100, 0)
      pointer('pointerMove', handle(), 140, 40)
      pointer('pointerMove', handle(), 141, 80)
      pointer('pointerUp', handle(), 141, 80)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('measures how far closes it by the sheet in view while the room above it is partly scrolled away', () => {
      const onClose = renderSheet()
      // 400px of room, 100px of it scrolled away: a 700px sheet in view, which closes at 210px.
      Object.defineProperty(dialog(), 'offsetHeight', { value: 1000, configurable: true })
      Object.defineProperty(dialog().querySelector('.ks-sheet-space'), 'offsetHeight', { value: 400, configurable: true })
      dialog().scrollTop = 100
      slowDrag(handle(), 100, 280)
      expect(onClose).not.toHaveBeenCalled()
      slowDrag(handle(), 100, 310)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it.each(['touch', 'pen'])('leaves a %s on its top to the swipe, which takes the whole sheet', (pointerType) => {
      const onClose = renderSheet()
      const event = (type: PointerType, clientY: number, timeStamp: number) => {
        const created = createEvent[type](handle(), { pointerId: 1, button: 0, clientY, pointerType })
        Object.defineProperty(created, 'pointerType', { value: pointerType })
        Object.defineProperty(created, 'timeStamp', { value: 1000 + timeStamp })
        fireEvent(handle(), created)
      }
      event('pointerDown', 100, 0)
      event('pointerMove', 300, 1000)
      event('pointerUp', 300, 1000)
      expect(dialog().style.transform).toBe('')
      expect(onClose).not.toHaveBeenCalled()
    })

    it("doesn't drag with a mouse button other than the main one", () => {
      const onClose = renderSheet()
      pointer('pointerDown', handle(), 100, 0, { button: 2 })
      pointer('pointerMove', handle(), 400, 100)
      pointer('pointerUp', handle(), 400, 100)
      expect(dialog().style.transform).toBe('')
      expect(onClose).not.toHaveBeenCalled()
    })

    it.each([
      ['a button', () => <button type="button">Reset</button>, () => screen.getByRole('button', { name: 'Reset' })],
      ['a link', () => <a href="/help">Help</a>, () => screen.getByRole('link', { name: 'Help' })],
      ['a field', () => <input aria-label="Find" />, () => screen.getByRole('textbox', { name: 'Find' })],
      [
        'a select',
        () => (
          <select aria-label="Order">
            <option>Name</option>
          </select>
        ),
        () => screen.getByRole('combobox', { name: 'Order' }),
      ],
      ['a switch', () => <span role="switch" aria-checked="false" aria-label="Paused" />, () => screen.getByRole('switch', { name: 'Paused' })],
    ])('leaves %s in its title row to its taps', (_, action, target) => {
      const onClose = renderSheet({ action: action() })
      slowDrag(target(), 100, 300)
      expect(onClose).not.toHaveBeenCalled()
      expect(dialog().style.transform).toBe('')
    })

    it("doesn't drag with a mouse from its content, where a finger swipes it instead", () => {
      const onClose = renderSheet()
      slowDrag(screen.getByText('Options'), 100, 300)
      expect(onClose).not.toHaveBeenCalled()
      expect(dialog().style.transform).toBe('')
    })

    it("leaves the browser's own drag of an image in its title row alone on desktop, where nothing drags it", () => {
      stubDesktop()
      renderSheet({ leading: <img src="/poster.jpg" alt="Dune" /> })
      // fireEvent says whether the event went through: false once its default is prevented.
      expect(fireEvent.dragStart(screen.getByRole('img', { name: 'Dune' }))).toBe(true)
    })

    it("doesn't drag on desktop, where it is a centered modal", () => {
      stubDesktop()
      const onClose = renderSheet()
      slowDrag(handle(), 100, 300)
      expect(onClose).not.toHaveBeenCalled()
      expect(dialog().style.transform).toBe('')
    })

    it('opens again where it belongs after being dragged closed', () => {
      const onClose = vi.fn()
      const sheet = (open: boolean) => (
        <Sheet open={open} onClose={onClose} title="Add release">
          <p>Options</p>
        </Sheet>
      )
      const { rerender } = render(sheet(true))
      slowDrag(handle(), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
      rerender(sheet(false))
      rerender(sheet(true))
      expect(dialog().style.transform).toBe('')
      expect(dialog().style.transition).toBe('')
    })

    describe('sliding off the screen, with motion', () => {
      const stubAnimate = () => {
        transitionAtStart = undefined
        let finish = () => {}
        const animation = { finished: new Promise<void>((resolve) => (finish = resolve)), cancel: vi.fn() }
        // The backdrop's fade, which runs with the slide, is an animation of its own (`fadeBackdrop`).
        const fade = { finished: new Promise<void>(() => {}), cancel: vi.fn() }
        const animate = vi.fn(function (this: HTMLDialogElement, _: unknown, options?: KeyframeAnimationOptions) {
          if (options?.pseudoElement === '::backdrop') return fade
          transitionAtStart = this.style.transition
          return animation
        })
        Object.defineProperty(HTMLDialogElement.prototype, 'animate', { value: animate, configurable: true })
        return { animate, animation, fade, finish: () => finish() }
      }

      let transitionAtStart: string | undefined

      it('fades its backdrop with the slide, and brings it back when the parent keeps the sheet open', async () => {
        const { animate, fade, finish } = stubAnimate()
        const onClose = renderSheet()
        slowDrag(handle(), 100, 300)
        expect(animate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ pseudoElement: '::backdrop' }))
        expect(fade.cancel).not.toHaveBeenCalled()
        finish()
        await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
        await vi.waitFor(() => expect(fade.cancel).toHaveBeenCalledOnce())
      })

      it('slides off from where it is when its owner closes it, its content kept and inert until it is out', async () => {
        const { animate, animation, fade, finish } = stubAnimate()
        const sheet = (open: boolean) => (
          <Sheet open={open} onClose={vi.fn()} title="Add release">
            <p>Options</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true))
        rerender(sheet(false))
        expect(animate).toHaveBeenCalledWith([{ transform: 'none' }, { transform: 'translateY(100%)' }], expect.anything())
        expect(screen.getByText('Options')).toBeInTheDocument()
        expect((dialog().querySelector('.ks-sheet-inner') as HTMLElement).inert).toBe(true)
        finish()
        await vi.waitFor(() => expect(screen.queryByText('Options')).not.toBeInTheDocument())
        expect(animation.cancel).toHaveBeenCalledOnce()
        expect(fade.cancel).toHaveBeenCalledOnce()
      })

      it('stays when its owner opens it again before it is out', () => {
        const { animation, fade } = stubAnimate()
        const sheet = (open: boolean) => (
          <Sheet open={open} onClose={vi.fn()} title="Add release">
            <p>Options</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true))
        rerender(sheet(false))
        rerender(sheet(true))
        expect(animation.cancel).toHaveBeenCalledOnce()
        expect(fade.cancel).toHaveBeenCalledOnce()
        expect((dialog().querySelector('.ks-sheet-inner') as HTMLElement).inert).toBe(false)
        expect(screen.getByText('Options')).toBeInTheDocument()
      })

      it('keeps what it showed while it slides out, whatever its owner renders into it meanwhile', () => {
        stubAnimate()
        const sheet = (open: boolean) => (
          <Sheet open={open} onClose={vi.fn()} title={open ? 'Movies' : 'Folders'} footer={open && <button type="button">Save</button>} failure={open && <p role="alert">Not saved</p>}>
            <p>{open ? 'The movies folder' : 'The list'}</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true))
        rerender(sheet(false))
        expect(screen.getByText('The movies folder')).toBeInTheDocument()
        expect(screen.getByRole('heading', { name: 'Movies' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Save', hidden: true })).toBeInTheDocument()
        expect(screen.getByText('Not saved')).toBeInTheDocument()
        expect(screen.queryByText('The list')).not.toBeInTheDocument()
      })

      it('keeps what it showed last while open for its slide out, not what it opened with', () => {
        stubAnimate()
        const sheet = (open: boolean, text: string) => (
          <Sheet open={open} onClose={vi.fn()} title="Folders">
            <p>{text}</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true, 'The list'))
        rerender(sheet(true, 'The movies folder'))
        rerender(sheet(false, 'Gone'))
        expect(screen.getByText('The movies folder')).toBeInTheDocument()
      })

      it('keeps what it showed last in its latest opening, not in an earlier one', () => {
        stubAnimate()
        const sheet = (open: boolean, text: string) => (
          <Sheet open={open} onClose={vi.fn()} title="Folders">
            <p>{text}</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true, 'The list'))
        rerender(sheet(false, 'Gone'))
        rerender(sheet(true, 'The movies folder'))
        rerender(sheet(false, 'Gone again'))
        expect(screen.getByText('The movies folder')).toBeInTheDocument()
      })

      it('slides out in a presence after something it opens with changed while it was open', () => {
        stubAnimate()
        const owner = (shown: boolean, focus: RefObject<HTMLElement | null>) => (
          <SheetPresence>
            {shown && (
              <Sheet open onClose={vi.fn()} title="Add release" initialFocus={focus}>
                <p>Options</p>
              </Sheet>
            )}
          </SheetPresence>
        )
        const { rerender } = render(owner(true, createRef()))
        rerender(owner(true, createRef()))
        rerender(owner(false, createRef()))
        expect(screen.getByText('Options')).toBeInTheDocument()
      })

      it('lets its presence go at once when its owner stops rendering it while it’s closed already', () => {
        stubAnimate()
        const owner = (shown: boolean) => (
          <SheetPresence>
            {shown && (
              <>
                <p>Menu label</p>
                <Sheet open={false} onClose={vi.fn()} title="Add release">
                  <p>Options</p>
                </Sheet>
              </>
            )}
          </SheetPresence>
        )
        const { rerender } = render(owner(true))
        rerender(owner(false))
        expect(screen.queryByText('Menu label')).not.toBeInTheDocument()
      })

      it('keeps its content when something else it opens with changes while it’s open', () => {
        const sheet = (focus: RefObject<HTMLElement | null>) => (
          <Sheet open onClose={vi.fn()} title="Add release" initialFocus={focus}>
            <p>Options</p>
          </Sheet>
        )
        const { rerender } = render(sheet(createRef()))
        rerender(sheet(createRef()))
        expect(screen.getByText('Options')).toBeInTheDocument()
      })

      it('closes the dialog through the browser’s own close once it has slid off', async () => {
        const { finish } = stubAnimate()
        const close = vi.fn(function (this: HTMLDialogElement) {
          this.removeAttribute('open')
        })
        Object.defineProperty(HTMLDialogElement.prototype, 'close', { value: close, configurable: true })
        onTestFinished(() => {
          Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
        })
        const sheet = (open: boolean) => (
          <Sheet open={open} onClose={vi.fn()} title="Add release">
            <p>Options</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true))
        rerender(sheet(false))
        expect(close).not.toHaveBeenCalled()
        finish()
        await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
      })

      it('asks its owner to close when the browser closes the dialog itself, as a back gesture may without a cancel', () => {
        const onClose = renderSheet()
        const element = dialog()
        element.removeAttribute('open')
        fireEvent(element, new Event('close'))
        expect(onClose).toHaveBeenCalledOnce()
      })

      it('opens again when the browser closed it and its owner keeps it open, as while it’s busy', () => {
        renderSheet()
        // renderSheet's owner keeps it open whatever onClose says.
        const element = dialog()
        // Twice, as a second back gesture would.
        for (const _ of [1, 2]) {
          element.removeAttribute('open')
          fireEvent(element, new Event('close'))
          expect(element).toHaveAttribute('open')
        }
      })

      // Shown again, a dialog is over what was in the top layer before it, the toasts in it included.
      it('puts its toasts back over it when it opens again after the browser closed it', () => {
        const { shownIn, restore } = stubShowPopover()
        onTestFinished(restore)
        const Toaster = () => {
          const { show } = useToast()
          return <button type="button" onClick={() => show('Checking the files')}>Toast</button>
        }
        render(
          <ToastProvider>
            <Toaster />
            <Sheet open onClose={vi.fn()} title="Add release">Options</Sheet>
          </ToastProvider>,
        )
        fireEvent.click(screen.getByRole('button', { name: 'Toast', hidden: true }))
        const element = dialog()
        expect(shownIn).toEqual([element])
        element.removeAttribute('open')
        fireEvent(element, new Event('close'))
        expect(shownIn).toEqual([element, element])
        expect(within(element).getByRole('status')).toHaveTextContent('Checking the files')
      })

      it('asks nothing when the dialog closes as its owner closed it, or after it was opened again', () => {
        const onClose = vi.fn()
        const sheet = (open: boolean) => (
          <Sheet open={open} onClose={onClose} title="Add release">
            <p>Options</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true))
        const element = dialog()
        rerender(sheet(false))
        fireEvent(element, new Event('close'))
        rerender(sheet(true))
        fireEvent(element, new Event('close'))
        expect(onClose).not.toHaveBeenCalled()
      })

      it('lets its content go when the browser closed the dialog before its owner did', () => {
        const { animate } = stubAnimate()
        const sheet = (open: boolean) => (
          <Sheet open={open} onClose={vi.fn()} title="Add release">
            <p>Options</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true))
        dialog().removeAttribute('open')
        rerender(sheet(false))
        expect(animate).not.toHaveBeenCalled()
        expect(screen.queryByText('Options')).not.toBeInTheDocument()
      })

      it('closes at once on desktop, where it is a centered modal', () => {
        const { animate } = stubAnimate()
        stubDesktop()
        const sheet = (open: boolean) => (
          <Sheet open={open} onClose={vi.fn()} title="Add release">
            <p>Options</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true))
        rerender(sheet(false))
        expect(animate).not.toHaveBeenCalled()
        expect(screen.queryByText('Options')).not.toBeInTheDocument()
      })

      it("slides as long as the stylesheet's spring back, not the drag's none", () => {
        stubAnimate()
        renderSheet()
        slowDrag(handle(), 100, 300)
        expect(transitionAtStart).toBe('')
      })

      it("is dropped when the sheet goes away mid-slide, so it can't close the next one", () => {
        const { animation } = stubAnimate()
        const { unmount } = render(
          <Sheet open onClose={vi.fn()} title="Add release">
            <p>Options</p>
          </Sheet>,
        )
        slowDrag(handle(), 100, 300)
        unmount()
        expect(animation.cancel).toHaveBeenCalledOnce()
      })

      it('closes only once it has slid off, and ignores a new drag meanwhile', async () => {
        const { animate, finish } = stubAnimate()
        const onClose = renderSheet()
        slowDrag(handle(), 100, 300)
        expect(animate).toHaveBeenCalledWith(
          [{ transform: 'translateY(200px)' }, { transform: 'translateY(100%)' }],
          expect.objectContaining({ fill: 'forwards' }),
        )
        expect(onClose).not.toHaveBeenCalled()

        pointer('pointerDown', handle(), 100)
        pointer('pointerMove', handle(), 150)
        expect(dialog().style.transform).toBe('translateY(200px)')

        finish()
        await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
      })

      it('slides off for as long as its own transition, in whatever unit the stylesheet gives it', () => {
        const { animate } = stubAnimate()
        const style = document.createElement('style')
        style.textContent = '.ks-sheet { transition-duration: 0.25s; }'
        document.head.append(style)
        try {
          renderSheet()
          slowDrag(handle(), 100, 300)
          expect(animate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ duration: 250 }))
        } finally {
          style.remove()
        }
      })

      it("slides off for as long as its transform's transition when the stylesheet lists several", () => {
        const { animate } = stubAnimate()
        const style = document.createElement('style')
        // Not the first entry, and the last of the two that cover transform, which is the one that counts.
        style.textContent = '.ks-sheet { transition-property: all, transform; transition-duration: 0s, 0.25s; }'
        document.head.append(style)
        try {
          renderSheet()
          slowDrag(handle(), 100, 300)
          expect(animate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ duration: 250 }))
        } finally {
          style.remove()
        }
      })

      it("closes without the slide when the browser refuses it, rather than hang halfway down", () => {
        Object.defineProperty(HTMLDialogElement.prototype, 'animate', {
          value: () => {
            throw new TypeError('Invalid easing')
          },
          configurable: true,
        })
        const onClose = renderSheet()
        slowDrag(handle(), 100, 300)
        expect(onClose).toHaveBeenCalledOnce()
      })

      it("closes with the parent's latest callback once it has slid off", async () => {
        const { finish } = stubAnimate()
        const first = vi.fn()
        const latest = vi.fn()
        const sheet = (onClose: () => void) => (
          <Sheet open onClose={onClose} title="Add release">
            <p>Options</p>
          </Sheet>
        )
        const { rerender } = render(sheet(first))
        slowDrag(handle(), 100, 300)
        rerender(sheet(latest))
        finish()
        await vi.waitFor(() => expect(latest).toHaveBeenCalledOnce())
        expect(first).not.toHaveBeenCalled()
      })

      it('comes back into view when the browser refuses the slide and the parent keeps it open', () => {
        Object.defineProperty(HTMLDialogElement.prototype, 'animate', {
          value: () => {
            throw new TypeError('Invalid easing')
          },
          configurable: true,
        })
        const onClose = vi.fn()
        renderSheet({ onClose })
        slowDrag(handle(), 100, 300)
        expect(onClose).toHaveBeenCalledOnce()
        expect(dialog().style.transform).toBe('')
      })

      it('closes once when closed another way while sliding off', async () => {
        const { finish } = stubAnimate()
        const onClose = vi.fn()
        const sheet = (open: boolean) => (
          <Sheet open={open} onClose={onClose} title="Add release">
            <p>Options</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true))
        slowDrag(handle(), 100, 300)
        fireEvent(dialog(), new Event('cancel', { cancelable: true }))
        rerender(sheet(false))
        finish()
        await Promise.resolve()
        await Promise.resolve()
        expect(onClose).toHaveBeenCalledOnce()
      })

      it('comes back into view when the parent keeps it open', async () => {
        const { animation, finish } = stubAnimate()
        renderSheet({ onClose: () => {} })
        slowDrag(handle(), 100, 300)
        finish()
        await vi.waitFor(() => expect(animation.cancel).toHaveBeenCalledOnce())
        expect(dialog().style.transform).toBe('')
        pointer('pointerDown', handle(), 100)
        pointer('pointerMove', handle(), 150, 100)
        expect(dialog().style.transform).toBe('translateY(50px)')
      })

      it('drops the slide when it opens again after closing another way mid-slide', () => {
        const { animation } = stubAnimate()
        const onClose = vi.fn()
        const sheet = (open: boolean) => (
          <Sheet open={open} onClose={onClose} title="Add release">
            <p>Options</p>
          </Sheet>
        )
        const { rerender } = render(sheet(true))
        slowDrag(handle(), 100, 300)
        fireEvent(dialog(), new Event('cancel', { cancelable: true }))
        expect(onClose).toHaveBeenCalledOnce()
        rerender(sheet(false))
        rerender(sheet(true))
        expect(animation.cancel).toHaveBeenCalledOnce()
        expect(dialog().style.transform).toBe('')
      })
    })
  })

  describe('with another opened over it on a phone (#759)', () => {
    const menu = () => screen.getByRole('dialog', { name: 'Dune' })
    const limits = () => screen.getByRole('dialog', { name: 'Speed limits' })
    // What steps back: the sheet in the menu's dialog, not the dialog, its scroller (#773).
    const menuSheet = () => menu().querySelector('.ks-sheet-inner') as HTMLElement
    const stack = (front: boolean, props: Partial<Parameters<typeof Sheet>[0]> = {}) => (
      <>
        <Sheet open onClose={vi.fn()} title="Dune">
          <p>Menu</p>
        </Sheet>
        <Sheet open={front} onClose={vi.fn()} title="Speed limits" {...props}>
          <p>Limits</p>
        </Sheet>
      </>
    )

    afterEach(() => Reflect.deleteProperty(HTMLElement.prototype, 'animate'))

    it('steps back while it is open, and comes forward as it closes', () => {
      const { rerender } = render(stack(false))
      expect(menu()).not.toHaveClass('is-behind')
      rerender(stack(true))
      expect(menu()).toHaveClass('is-behind')
      expect(limits()).not.toHaveClass('is-behind')
      rerender(stack(false))
      expect(menu()).not.toHaveClass('is-behind')
    })

    it('steps back under a confirmation too', () => {
      render(
        <>
          <Sheet open onClose={vi.fn()} title="Dune">
            <p>Menu</p>
          </Sheet>
          <Dialog open onClose={vi.fn()} title="Delete torrent?" actions={<button type="button">Delete</button>} />
        </>,
      )
      expect(menu()).toHaveClass('is-behind')
    })

    it('comes forward by as much as the one in front is dragged down, and steps back as that one springs back', () => {
      render(stack(true))
      Object.defineProperty(limits(), 'offsetHeight', { value: 600, configurable: true })
      const content = screen.getByText('Limits')
      touch('touchStart', content, 100, 0)
      touch('touchMove', content, 160, 100)
      expect(menu().style.getPropertyValue('--behind')).toBe('0.9')
      expect(menuSheet().style.transition).toBe('none')
      // The front one's backdrop fades by as much as it's left in view.
      expect(limits().style.getPropertyValue('--sheet-shown')).toBe('0.9')
      touch('touchEnd', content, 160, 1000)
      expect(menu().style.getPropertyValue('--behind')).toBe('')
      expect(menuSheet().style.transition).toBe('')
      expect(limits().style.getPropertyValue('--sheet-shown')).toBe('')
      expect(menu()).toHaveClass('is-behind')
    })

    it('drops its slide forward when another opens over it before it’s through, so it steps back', () => {
      const animations: Array<{ id: string; cancel: ReturnType<typeof vi.fn>; element: Element }> = []
      Object.defineProperty(HTMLElement.prototype, 'animate', {
        configurable: true,
        value: vi.fn(function (this: HTMLElement) {
          const animation = { id: '', cancel: vi.fn(), element: this, finished: new Promise<void>(() => {}), effect: { getTiming: () => ({ duration: 320, easing: 'ease-in' }) } }
          animations.push(animation)
          return animation
        }),
      })
      Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
        configurable: true,
        value(this: HTMLElement) {
          return animations.filter((animation) => animation.element === this)
        },
      })
      onTestFinished(() => {
        Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
      })
      const { rerender } = render(stack(true))
      rerender(stack(false))
      const forward = animations.find((animation) => animation.element === menuSheet() && animation.id === 'ks-sheet-forward')
      expect(forward).toBeDefined()
      expect(forward?.cancel).not.toHaveBeenCalled()
      rerender(stack(true))
      expect(menu()).toHaveClass('is-behind')
      expect(forward?.cancel).toHaveBeenCalled()
    })

    it('isn’t stepped back by a confirmation that isn’t open', () => {
      render(
        <>
          <Sheet open onClose={vi.fn()} title="Dune">
            <p>Menu</p>
          </Sheet>
          <Dialog open={false} onClose={vi.fn()} title="Delete torrent?" actions={<button type="button">Delete</button>} />
        </>,
      )
      expect(menu()).not.toHaveClass('is-behind')
    })

    it('comes forward along the front one’s slide off after a swipe, and steps back again when the parent keeps that one open', async () => {
      let finish = () => {}
      // Only the front one's slide off the screen finishes when the test says so.
      const animate = vi.fn(function (this: HTMLElement, keyframes: Keyframe[]) {
        const slide = keyframes[1]?.transform === 'translateY(100%)'
        return {
          finished: new Promise<void>((resolve) => slide && (finish = resolve)),
          cancel: vi.fn(),
          id: '',
          effect: { getTiming: () => ({ duration: 320, easing: 'ease-in' }) },
        }
      })
      Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true })
      render(stack(true))
      Object.defineProperty(limits(), 'offsetHeight', { value: 600, configurable: true })
      const content = screen.getByText('Limits')
      touch('touchStart', content, 100, 0)
      touch('touchMove', content, 200, 500)
      touch('touchMove', content, 300, 1000)
      touch('touchEnd', content, 300, 1000)
      expect(animate.mock.contexts).toContain(menuSheet())
      // The parent keeps it open: it comes back into view, and the menu steps back behind it.
      finish()
      await vi.waitFor(() => expect(limits().style.getPropertyValue('--sheet-shown')).toBe(''))
      expect(menu().style.getPropertyValue('--behind')).toBe('')
      expect(menu()).toHaveClass('is-behind')
    })

    it('is in front as soon as a swipe sends the front one off, before that one has closed (#769)', async () => {
      let finish = () => {}
      const animate = vi.fn(function (this: HTMLElement, keyframes: Keyframe[]) {
        const slide = keyframes[1]?.transform === 'translateY(100%)'
        return {
          finished: new Promise<void>((resolve) => slide && (finish = resolve)),
          cancel: vi.fn(),
          id: '',
          effect: { getTiming: () => ({ duration: 320, easing: 'ease-in' }) },
        }
      })
      Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true })
      const onClose = vi.fn()
      const { rerender } = render(stack(true, { onClose }))
      Object.defineProperty(limits(), 'offsetHeight', { value: 600, configurable: true })
      const content = screen.getByText('Limits')
      touch('touchStart', content, 100, 0)
      touch('touchMove', content, 200, 500)
      touch('touchMove', content, 300, 1000)
      touch('touchEnd', content, 300, 1000)
      // Out of the stack as its slide starts, as a sheet its owner closes is: the menu's slide forward
      // ends where the stylesheet has it already, not stepped back for the frames until onClose.
      expect(menu()).not.toHaveClass('is-behind')
      expect(onClose).not.toHaveBeenCalled()
      finish()
      await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
      rerender(stack(false, { onClose }))
      expect(menu()).not.toHaveClass('is-behind')
    })

    it('puts a sheet swiped off and closed back over the one under it before it opens again (#769)', async () => {
      Object.defineProperty(HTMLElement.prototype, 'animate', {
        configurable: true,
        value: function (this: HTMLElement, keyframes: Keyframe[]) {
          // The swipe's slide off is through at once; nothing else ends.
          const slide = keyframes[1]?.transform === 'translateY(100%)'
          return { ...slideStub(), finished: slide ? Promise.resolve() : new Promise<void>(() => {}) }
        },
      })
      // Whether the menu is behind the sheet as that one is shown again: the stack as showModal runs.
      const menuBehind: boolean[] = []
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
        configurable: true,
        value: function (this: HTMLDialogElement) {
          this.setAttribute('open', '')
          if (this.textContent?.includes('Limits')) menuBehind.push(modalStack.behind(modalStack.getSnapshot()[0]))
        },
      })
      onTestFinished(() => void Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'))
      function Owner() {
        const [front, setFront] = useState(true)
        return (
          <>
            {stack(front, { onClose: () => setFront(false) })}
            <button type="button" onClick={() => setFront(true)}>
              Limits again
            </button>
          </>
        )
      }
      render(<Owner />)
      Object.defineProperty(limits(), 'offsetHeight', { value: 600, configurable: true })
      const content = screen.getByText('Limits')
      touch('touchStart', content, 100, 0)
      touch('touchMove', content, 200, 500)
      touch('touchMove', content, 300, 1000)
      touch('touchEnd', content, 300, 1000)
      await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Speed limits' })).toBeNull())
      fireEvent.click(screen.getByRole('button', { name: 'Limits again', hidden: true }))
      expect(menuBehind).toEqual([true, true])
      expect(menu()).toHaveClass('is-behind')
    })

    it('lets go of what the drag left on it as the front one is swiped off, since it’s in front from then (#769)', () => {
      Object.defineProperty(HTMLElement.prototype, 'animate', {
        configurable: true,
        value: () => slideStub(),
      })
      render(stack(true))
      Object.defineProperty(limits(), 'offsetHeight', { value: 600, configurable: true })
      const content = screen.getByText('Limits')
      touch('touchStart', content, 100, 0)
      touch('touchMove', content, 200, 500)
      touch('touchMove', content, 300, 1000)
      expect(menuSheet().style.transition).toBe('none')
      expect(menu().style.getPropertyValue('--behind')).not.toBe('')
      touch('touchEnd', content, 300, 1000)
      expect(menu().style.getPropertyValue('--behind')).toBe('')
      expect(menuSheet().style.transition).toBe('')
    })

    it('slides off for as long as a sheet in front does when it closes with the one in front, stepped back as it is', () => {
      const durations = new Map<Element, number | undefined>()
      Object.defineProperty(HTMLElement.prototype, 'animate', {
        configurable: true,
        value(this: HTMLElement, keyframes: Keyframe[], options?: KeyframeAnimationOptions) {
          if (keyframes[1]?.transform === 'translateY(100%)') durations.set(this, options?.duration as number | undefined)
          return slideStub(200)
        },
      })
      const style = document.createElement('style')
      // Stepped back, its transform takes the longer time of the step back (Sheet.css).
      style.textContent = '.ks-sheet { transition-duration: 0.2s; } .ks-sheet.is-behind { transition-duration: 0.32s; }'
      document.head.append(style)
      onTestFinished(() => style.remove())
      const both = (open: boolean) => (
        <>
          <Sheet open={open} onClose={vi.fn()} title="Dune">
            <p>Menu</p>
          </Sheet>
          <Sheet open={open} onClose={vi.fn()} title="Speed limits">
            <p>Limits</p>
          </Sheet>
        </>
      )
      const { rerender } = render(both(true))
      const front = limits()
      const back = menu()
      rerender(both(false))
      expect(durations.get(front)).toBe(200)
      expect(durations.get(back)).toBe(200)
    })

    it('stays stepped back when both are opened again before they’re out', () => {
      Object.defineProperty(HTMLElement.prototype, 'animate', {
        configurable: true,
        value: () => slideStub(200),
      })
      const both = (open: boolean) => (
        <>
          <Sheet open={open} onClose={vi.fn()} title="Dune">
            <p>Menu</p>
          </Sheet>
          <Sheet open={open} onClose={vi.fn()} title="Speed limits">
            <p>Limits</p>
          </Sheet>
        </>
      )
      const { rerender } = render(both(true))
      const back = menu()
      rerender(both(false))
      rerender(both(true))
      expect(back).toHaveClass('is-behind')
    })

    it('doesn’t bring forward the one under when both close together, as a done action closes them', () => {
      const animate = vi.fn(function (this: HTMLElement, _keyframes: Keyframe[], _options?: KeyframeAnimationOptions) {
        return slideStub()
      })
      Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true })
      const both = (open: boolean) => (
        <>
          <Sheet open={open} onClose={vi.fn()} title="Dune">
            <p>Menu</p>
          </Sheet>
          <Sheet open={open} onClose={vi.fn()} title="Speed limits">
            <p>Limits</p>
          </Sheet>
        </>
      )
      const { rerender } = render(both(true))
      rerender(both(false))
      // Both slide off; neither dialog comes forward to none. The menu's sheet grows back along its
      // own slide, as long and on the same curve (#773).
      expect(animate.mock.calls.filter(([keyframes]) => keyframes[1]?.transform === 'translateY(100%)')).toHaveLength(2)
      const forward = animate.mock.calls.flatMap(([keyframes], index) => (keyframes[1]?.transform === 'none' ? [animate.mock.contexts[index]] : []))
      expect(forward).toEqual([menuSheet()])
      expect(animate.mock.calls[animate.mock.contexts.indexOf(menuSheet())][1]).toEqual({ duration: 320, easing: 'ease-in', fill: 'forwards' })
    })

    it('doesn’t bring forward the one under when both close together, whichever is first on the page', () => {
      const animate = vi.fn(function (this: HTMLElement, _keyframes: Keyframe[], _options?: KeyframeAnimationOptions) {
        return slideStub()
      })
      Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true })
      // The sheet in front comes first in the page, so it leaves the stack while the menu is still in it.
      const both = (menuOpen: boolean, limitsOpen: boolean) => (
        <>
          <Sheet open={limitsOpen} onClose={vi.fn()} title="Speed limits">
            <p>Limits</p>
          </Sheet>
          <Sheet open={menuOpen} onClose={vi.fn()} title="Dune">
            <p>Menu</p>
          </Sheet>
        </>
      )
      const { rerender } = render(both(true, false))
      rerender(both(true, true))
      expect(menu()).toHaveClass('is-behind')
      rerender(both(false, false))
      const forward = animate.mock.calls.flatMap(([keyframes], index) => (keyframes[1]?.transform === 'none' ? [animate.mock.contexts[index]] : []))
      expect(forward).toEqual([menuSheet()])
    })

    it('lets the one under go back when the window turns wide enough for desktop mid-swipe', () => {
      const toDesktop = stubDesktop(false)
      render(stack(true))
      Object.defineProperty(limits(), 'offsetHeight', { value: 600, configurable: true })
      const content = screen.getByText('Limits')
      touch('touchStart', content, 100, 0)
      touch('touchMove', content, 160, 100)
      expect(menu().style.getPropertyValue('--behind')).toBe('0.9')
      act(() => toDesktop(true))
      expect(menu().style.getPropertyValue('--behind')).toBe('')
      expect(menuSheet().style.transition).toBe('')
    })

    it('comes forward along the front one’s slide out, from where it is', () => {
      const animate = vi.fn(function (this: HTMLElement) {
        return slideStub()
      })
      Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true })
      const { rerender } = render(stack(true))
      rerender(stack(false))
      const forward = animate.mock.contexts.indexOf(menuSheet())
      expect(forward).toBeGreaterThanOrEqual(0)
      expect(animate.mock.calls[forward]).toEqual([
        [{ transform: expect.any(String) }, { transform: 'none' }],
        { duration: 320, easing: 'ease-in', fill: 'forwards' },
      ])
      // The dialog comes forward from its translate along with it, else it would jump back.
      expect(animate.mock.calls[animate.mock.contexts.indexOf(menu())]).toEqual(animate.mock.calls[forward])
    })
  })

  describe('swiped down anywhere on it with a finger on a phone', () => {
    const dialog = () => screen.getByRole('dialog')
    const content = () => screen.getByText('Options')
    const space = () => dialog().querySelector('.ks-sheet-space') as HTMLElement

    /** Down, two moves and up over a second: too slow for a flick, so only the distance closes it. */
    const swipe = (target: Element, from: number, to: number, end: TouchType = 'touchEnd', x = 100) => {
      touch('touchStart', target, from, 0, { x: 100 })
      const moved = touch('touchMove', target, (from + to) / 2, 500, { x: (100 + x) / 2 })
      touch('touchMove', target, to, 1000, { x })
      touch(end, target, to, 1000, { x })
      return moved
    }

    it('follows the finger from its content at the height it opened at, cancelling the scroll', () => {
      renderSheet()
      touch('touchStart', content(), 100)
      expect(touch('touchMove', content(), 160, 100)).toBe(false)
      expect(dialog().style.transform).toBe('translateY(60px)')
      // With no height measured, its backdrop has no share to fade by.
      expect(dialog().style.getPropertyValue('--sheet-shown')).toBe('')
      expect(touch('touchMove', content(), 200, 200)).toBe(false)
      expect(dialog().style.transform).toBe('translateY(100px)')
    })

    it('decides as soon as the finger has moved the slop, by the way it went first', () => {
      renderSheet()
      // Straight down by the slop: a swipe.
      touch('touchStart', content(), 100)
      expect(touch('touchMove', content(), 104, 50)).toBe(false)
      touch('touchEnd', content(), 104, 60)
      // Sideways by the slop: a scroll, which a turn down after it doesn't make a swipe.
      touch('touchStart', content(), 100, 1000)
      expect(touch('touchMove', content(), 100, 1050, { x: 104 })).toBe(true)
      expect(touch('touchMove', content(), 300, 1100, { x: 104 })).toBe(true)
      expect(dialog().style.transform).toBe('')
    })

    it('drags with the page behind it scrolled, which isn’t a scroller between the finger and the sheet', () => {
      document.documentElement.scrollTop = 1
      const onClose = renderSheet()
      swipe(content(), 100, 300)
      document.documentElement.scrollTop = 0
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('closes once swiped far enough, as a drag of its top does', () => {
      const onClose = renderSheet()
      swipe(content(), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('goes back up after a short swipe, and when the browser cancels it', () => {
      const onClose = renderSheet()
      swipe(content(), 100, 150)
      expect(dialog().style.transform).toBe('')
      swipe(content(), 100, 400, 'touchCancel')
      expect(dialog().style.transform).toBe('')
      expect(onClose).not.toHaveBeenCalled()
    })

    it('measures how far closes it by the sheet in view, not the room above it', () => {
      const onClose = renderSheet()
      // A dialog 1000px tall with 400px of room above the sheet: 30% of the 600px sheet is 180px.
      Object.defineProperty(dialog(), 'offsetHeight', { value: 1000, configurable: true })
      Object.defineProperty(space(), 'offsetHeight', { value: 400, configurable: true })
      // Its backdrop fades by the share of those 600px dragged off, from the first move.
      touch('touchStart', content(), 100)
      touch('touchMove', content(), 160, 100)
      expect(dialog().style.getPropertyValue('--sheet-shown')).toBe('0.9')
      touch('touchCancel', content(), 160, 100)
      swipe(content(), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
    })

    /** A 1000px sheet with 400px of it below the screen as it rests; its box moves with the drag. */
    const goesOnBelow = () => {
      Object.defineProperty(dialog(), 'offsetHeight', { value: 1000, configurable: true })
      vi.spyOn(dialog(), 'getBoundingClientRect').mockImplementation(() => {
        const moved = Number(/translateY\((-?[\d.]+)px\)/.exec(dialog().style.transform)?.[1] ?? 0)
        return { bottom: window.innerHeight + 400 + moved } as DOMRect
      })
    }

    it('measures how far closes it without its part below the screen', () => {
      const onClose = renderSheet()
      goesOnBelow()
      // 30% of the 600px in view is 180px.
      swipe(content(), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('measures a drag that starts partway through its opening slide where the sheet is then', () => {
      renderSheet()
      goesOnBelow()
      // 100px short of where it opens, by the opening slide (a CSS animation), which the drag finishes.
      let opening = 100
      class FakeCssAnimation {
        playState = 'running'
        finish() {
          opening = 0
        }
      }
      vi.stubGlobal('CSSAnimation', FakeCssAnimation)
      vi.stubGlobal(
        'DOMMatrixReadOnly',
        class {
          m42: number
          constructor(transform: string) {
            this.m42 = Number(/, (-?[\d.]+)\)$/.exec(transform)?.[1] ?? 0)
          }
        },
      )
      Object.defineProperty(dialog(), 'getAnimations', { value: () => [new FakeCssAnimation()], configurable: true })
      vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({ transform: `matrix(1, 0, 0, 1, 0, ${opening})`, opacity: '1' }) as CSSStyleDeclaration)
      vi.mocked(dialog().getBoundingClientRect).mockImplementation(() => {
        const moved = Number(/translateY\((-?[\d.]+)px\)/.exec(dialog().style.transform)?.[1] ?? opening)
        return { bottom: window.innerHeight + 400 + moved } as DOMRect
      })
      Object.defineProperty(dialog(), 'offsetHeight', { value: 1000, configurable: true })
      // The opening's 100px left plus the finger's 60px down, of the 600px in view.
      touch('touchStart', content(), 100)
      touch('touchMove', content(), 160, 100)
      expect(dialog().style.getPropertyValue('--sheet-shown')).toBe(String(1 - 160 / 600))
    })

    it('ends a glide to a new height as a drag starts, and measures the sheet at that height', () => {
      renderSheet()
      // 250px so far of the 600px it glides to, which the glide would go on to under the finger.
      let height = 250
      Object.defineProperty(dialog(), 'offsetHeight', { get: () => height, configurable: true })
      const glide = {
        id: 'ks-sheet-glide',
        finish: () => {
          height = 600
        },
      }
      Object.defineProperty(dialog(), 'getAnimations', { value: () => [glide], configurable: true })
      touch('touchStart', content(), 100)
      touch('touchMove', content(), 160, 100)
      expect(dialog().style.getPropertyValue('--sheet-shown')).toBe('0.9')
    })

    it('measures its part below the screen without the drag’s own move', () => {
      const onClose = renderSheet()
      goesOnBelow()
      // 170px is short of the 180px that closes it.
      swipe(content(), 100, 270)
      expect(onClose).not.toHaveBeenCalled()
    })

    it('gives nothing above where it began to a swipe down that comes back up past it while the keyboard is open', () => {
      renderSheet()
      // Native sheets give there as against a spring; with the keyboard open nothing of the sheet is
      // below the screen to show.
      document.documentElement.style.setProperty('--keyboard-open', '1')
      onTestFinished(() => {
        document.documentElement.style.removeProperty('--keyboard-open')
      })
      touch('touchStart', content(), 100)
      touch('touchMove', content(), 160, 100)
      touch('touchMove', content(), 40, 200)
      expect(dialog().style.transform).toBe('translateY(0px)')
    })

    it('pulls up nothing while the keyboard is open, with nothing of it below the screen then', () => {
      renderSheet()
      document.documentElement.style.setProperty('--keyboard-open', '1')
      onTestFinished(() => {
        document.documentElement.style.removeProperty('--keyboard-open')
      })
      expect(swipe(content(), 300, 100)).toBe(true)
      expect(dialog().style.transform).toBe('')
    })

    it('swipes from a row in it, and the row takes no click from the swipe', () => {
      const onPick = vi.fn()
      const onClose = vi.fn()
      render(
        <Sheet open onClose={onClose} title="Sort">
          <button type="button" onClick={onPick}>
            Name
          </button>
        </Sheet>,
      )
      const row = screen.getByRole('button', { name: 'Name' })
      fireEvent.pointerDown(row)
      swipe(row, 100, 300)
      // Nor its default, which for a link would be to follow it.
      expect(fireEvent.click(row)).toBe(false)
      expect(onClose).toHaveBeenCalledOnce()
      expect(onPick).not.toHaveBeenCalled()
    })

    it('takes the click of a key, a later touch or a sheet opened again after a swipe that sprang back', () => {
      const onPick = vi.fn()
      const sheet = (open: boolean) => (
        <Sheet open={open} onClose={() => {}} title="Sort">
          <button type="button" onClick={onPick}>
            Name
          </button>
        </Sheet>
      )
      const { rerender } = render(sheet(true))
      const row = () => screen.getByRole('button', { name: 'Name' })
      // Each swipe is too short to close it, and no click follows its release.
      swipe(row(), 100, 120)
      fireEvent.keyDown(row(), { key: 'Enter' })
      fireEvent.click(row())
      expect(onPick).toHaveBeenCalledTimes(1)

      // Also a key a control handles itself and keeps from the sheet.
      swipe(row(), 100, 120)
      row().addEventListener('keydown', (event) => event.stopPropagation(), { once: true })
      fireEvent.keyDown(row(), { key: 'Enter' })
      fireEvent.click(row())
      expect(onPick).toHaveBeenCalledTimes(2)

      swipe(row(), 100, 120)
      touch('touchStart', row(), 100)
      touch('touchEnd', row(), 100)
      fireEvent.click(row())
      expect(onPick).toHaveBeenCalledTimes(3)

      swipe(row(), 100, 120)
      rerender(sheet(false))
      rerender(sheet(true))
      fireEvent.click(row())
      expect(onPick).toHaveBeenCalledTimes(4)
    })

    it('measures a flick from where the finger went down, not from the move that decided it', () => {
      const onClose = renderSheet()
      // 24px in 60ms is 0.4 px/ms, too slow; counting the 12px before the decision as instant, 1.2.
      touch('touchStart', content(), 100, 0)
      touch('touchMove', content(), 112, 40)
      touch('touchMove', content(), 124, 60)
      touch('touchEnd', content(), 124, 60)
      expect(onClose).not.toHaveBeenCalled()
    })

    it('leaves a move the browser already scrolls with, which it can no longer cancel', () => {
      const onClose = renderSheet()
      touch('touchStart', content(), 100)
      touch('touchMove', content(), 160, 100, { cancelable: false })
      touch('touchMove', content(), 300, 200)
      touch('touchEnd', content(), 300, 1000)
      expect(dialog().style.transform).toBe('')
      expect(onClose).not.toHaveBeenCalled()
    })

    it('scrolls a sheet raised or scrolled back, and only the next swipe drags it', () => {
      const onClose = renderSheet()
      dialog().scrollTop = 120
      expect(swipe(content(), 100, 300)).toBe(true)
      expect(dialog().style.transform).toBe('')
      dialog().scrollTop = 0
      swipe(content(), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('scrolls a list in it scrolled down, rather than drag the sheet', () => {
      const onClose = vi.fn()
      render(
        <Sheet open onClose={onClose} title="Files">
          <div data-testid="list">
            <p>Episode 1</p>
          </div>
        </Sheet>,
      )
      screen.getByTestId('list').scrollTop = 40
      expect(swipe(screen.getByText('Episode 1'), 100, 300)).toBe(true)
      expect(onClose).not.toHaveBeenCalled()
    })

    it('pulls a sheet with nothing more to scroll up a little, and lets it spring back, never closing', () => {
      const onClose = renderSheet()
      touch('touchStart', content(), 300)
      expect(touch('touchMove', content(), 250, 100)).toBe(false)
      expect(-parseFloat(dialog().style.transform.slice('translateY('.length))).toBeCloseTo(stretch(50), 3)
      // A quick move down after it doesn't take it below where it opened, nor close it.
      touch('touchMove', content(), 600, 150)
      expect(dialog().style.transform).toBe('translateY(0px)')
      touch('touchEnd', content(), 600, 150)
      expect(dialog().style.transform).toBe('')
      expect(onClose).not.toHaveBeenCalled()
    })

    it.each([
      ['scrollable', 5000],
      ['not scrollable', 0],
    ])('pulls once the sheet and the scroller in it are scrolled to their ends, the page behind %s', (_, pageHeight) => {
      render(
        <Sheet open onClose={vi.fn()} title="Episodes">
          <div data-testid="list">
            <p>Episode 1</p>
          </div>
        </Sheet>,
      )
      // A pixel short of the end counts as the end, as a fractional scroll leaves it.
      const atEnd = (element: HTMLElement) => {
        Object.defineProperty(element, 'scrollHeight', { value: 1000, configurable: true })
        Object.defineProperty(element, 'clientHeight', { value: 40, configurable: true })
        element.scrollTop = 959
      }
      atEnd(dialog())
      atEnd(screen.getByTestId('list'))
      Object.defineProperty(document.body, 'scrollHeight', { value: pageHeight, configurable: true })
      onTestFinished(() => {
        Reflect.deleteProperty(document.body, 'scrollHeight')
      })
      expect(swipe(screen.getByText('Episode 1'), 300, 100)).toBe(false)
    })

    it("leaves a swipe up as far sideways as up to the browser's scroll", () => {
      renderSheet()
      expect(swipe(content(), 300, 200, 'touchEnd', 200)).toBe(true)
      expect(dialog().style.transform).toBe('')
    })

    it("leaves a swipe up to the browser's scroll while the sheet, or a scroller in it, has more to scroll", () => {
      const onClose = vi.fn()
      render(
        <Sheet open onClose={onClose} title="Episodes">
          <div data-testid="list">
            <p>Episode 1</p>
          </div>
        </Sheet>,
      )
      Object.defineProperty(dialog(), 'scrollHeight', { value: 1000, configurable: true })
      expect(swipe(screen.getByText('Episode 1'), 300, 100)).toBe(true)
      Object.defineProperty(dialog(), 'scrollHeight', { value: 0, configurable: true })
      Object.defineProperty(screen.getByTestId('list'), 'scrollHeight', { value: 1000, configurable: true })
      expect(swipe(screen.getByText('Episode 1'), 300, 100)).toBe(true)
      expect(dialog().style.transform).toBe('')
      expect(onClose).not.toHaveBeenCalled()
    })

    it('leaves a swipe up from a field to its caret', () => {
      render(
        <Sheet open onClose={vi.fn()} title="Speed limits">
          <input aria-label="Download limit" />
        </Sheet>,
      )
      expect(swipe(screen.getByRole('textbox', { name: 'Download limit' }), 300, 100)).toBe(true)
      expect(dialog().style.transform).toBe('')
    })

    it.each([
      ['sideways', 100, 130, 200],
      ['as far sideways as down', 100, 200, 200],
    ])("leaves a swipe %s to the browser's scroll", (_, from, to, x) => {
      const onClose = renderSheet()
      expect(swipe(content(), from, to, 'touchEnd', x)).toBe(true)
      expect(dialog().style.transform).toBe('')
      expect(onClose).not.toHaveBeenCalled()
    })

    it('leaves a swipe that starts in a field to its caret and selection', () => {
      const onClose = vi.fn()
      render(
        <Sheet open onClose={onClose} title="Speed limits">
          <input aria-label="Download limit" />
        </Sheet>,
      )
      expect(swipe(screen.getByRole('textbox', { name: 'Download limit' }), 100, 300)).toBe(true)
      expect(onClose).not.toHaveBeenCalled()
    })

    it('swipes from a checkbox, which has no caret to keep', () => {
      const onClose = vi.fn()
      render(
        <Sheet open onClose={onClose} title="Options">
          <input type="checkbox" aria-label="Sequential" />
        </Sheet>,
      )
      swipe(screen.getByRole('checkbox', { name: 'Sequential' }), 100, 300)
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('waits for a direction before deciding, and takes no wobble for a swipe', () => {
      const onClose = renderSheet()
      touch('touchStart', content(), 100)
      expect(touch('touchMove', content(), 102, 50)).toBe(true)
      expect(dialog().style.transform).toBe('')
      touch('touchEnd', content(), 102, 60)
      expect(onClose).not.toHaveBeenCalled()
    })

    it('follows only the first finger, and starts nothing under a second one', () => {
      const onClose = renderSheet()
      touch('touchStart', content(), 100)
      touch('touchMove', content(), 160, 100)
      // A second finger's moves don't move it.
      touch('touchMove', content(), 400, 200, { id: 2 })
      expect(dialog().style.transform).toBe('translateY(60px)')
      touch('touchEnd', content(), 400, 300, { id: 2 })
      expect(onClose).not.toHaveBeenCalled()
      touch('touchEnd', content(), 160, 1000)
      // Two fingers down at once: a pinch, not a swipe.
      touch('touchStart', content(), 100, 0, { fingers: 2 })
      expect(touch('touchMove', content(), 300, 100, { fingers: 2 })).toBe(true)
      expect(dialog().style.transform).toBe('')
    })

    it('waits for the first finger to decide, whatever a second one does meanwhile', () => {
      renderSheet()
      // An error out of a listener reaches the page, not the test.
      const errors = vi.fn((event: ErrorEvent) => event.preventDefault())
      window.addEventListener('error', errors)
      onTestFinished(() => window.removeEventListener('error', errors))
      touch('touchStart', content(), 100)
      touch('touchMove', content(), 300, 50, { id: 2 })
      expect(dialog().style.transform).toBe('')
      touch('touchMove', content(), 160, 100)
      expect(dialog().style.transform).toBe('translateY(60px)')
      expect(errors).not.toHaveBeenCalled()
    })

    it('starts no swipe from a finger a second one joined before it moved', () => {
      renderSheet()
      touch('touchStart', content(), 100)
      touch('touchStart', content(), 100, 10, { fingers: 2 })
      expect(touch('touchMove', content(), 300, 100, { fingers: 2 })).toBe(true)
      expect(dialog().style.transform).toBe('')
    })

    it('leaves a drag with a mouse to the mouse, and a sheet sliding out to its slide', () => {
      renderSheet()
      const head = screen.getByRole('heading', { name: 'Add release' })
      fireEvent.pointerDown(head, { pointerId: 1, button: 0, clientY: 100 })
      fireEvent.pointerMove(head, { pointerId: 1, clientY: 150 })
      expect(dialog().style.transform).toBe('translateY(50px)')
      expect(swipe(content(), 100, 400, 'touchCancel')).toBe(true)
      expect(dialog().style.transform).toBe('translateY(50px)')
    })

    it('ignores a swipe while it slides out after the last one', () => {
      // A slide that never ends while the test reads it.
      const animation = { finished: new Promise<void>(() => {}), cancel: vi.fn() }
      Object.defineProperty(HTMLDialogElement.prototype, 'animate', { value: () => animation, configurable: true })
      onTestFinished(() => {
        Reflect.deleteProperty(HTMLDialogElement.prototype, 'animate')
      })
      renderSheet()
      swipe(content(), 100, 300)
      touch('touchStart', content(), 100)
      expect(touch('touchMove', content(), 150, 100)).toBe(true)
    })

    it('stops taking swipes once the window is wide enough for desktop', () => {
      const toDesktop = stubDesktop(false)
      const onClose = renderSheet()
      act(() => toDesktop(true))
      expect(swipe(content(), 100, 300)).toBe(true)
      expect(onClose).not.toHaveBeenCalled()
    })

    it('drags nothing for a finger that went down on a phone and moves once the window is desktop', () => {
      const toDesktop = stubDesktop(false)
      renderSheet()
      touch('touchStart', content(), 100)
      act(() => toDesktop(true))
      touch('touchMove', content(), 300, 100)
      expect(dialog().style.transform).toBe('')
    })

    it('swallows no click after a swipe the browser cancelled, which no click follows', () => {
      const onPick = vi.fn()
      render(
        <Sheet open onClose={() => {}} title="Sort">
          <button type="button" onClick={onPick}>
            Name
          </button>
        </Sheet>,
      )
      const row = screen.getByRole('button', { name: 'Name' })
      swipe(row, 100, 300, 'touchCancel')
      // An assistive technology's activation, with no touch before it.
      fireEvent.click(row)
      expect(onPick).toHaveBeenCalledOnce()
    })

    it('springs back a drag with a mouse under way as the window turns wide enough for desktop', () => {
      const toDesktop = stubDesktop(false)
      renderSheet()
      const head = screen.getByRole('heading', { name: 'Add release' })
      fireEvent.pointerDown(head, { pointerId: 1, button: 0, clientY: 100 })
      fireEvent.pointerMove(head, { pointerId: 1, clientY: 150 })
      const row = head.closest('.ks-sheet-handle')
      expect(dialog().style.transform).toBe('translateY(50px)')
      expect(row).toHaveClass('is-dragging')
      act(() => toDesktop(true))
      expect(dialog().style.transform).toBe('')
      // The modal's title stays selectable, though the button's release finds no drag to end.
      expect(row).not.toHaveClass('is-dragging')
    })

    it("stops the browser's own drag of the title row on a phone, which would cancel the sheet's", () => {
      renderSheet()
      const head = screen.getByRole('heading', { name: 'Add release' })
      expect(fireEvent.dragStart(head)).toBe(false)
    })

    it("leaves the browser's own drag of the title row alone on desktop, where it doesn't drag", () => {
      stubDesktop()
      renderSheet()
      const head = screen.getByRole('heading', { name: 'Add release' })
      expect(fireEvent.dragStart(head)).toBe(true)
    })

    it('springs back a swipe under way as the window turns wide enough for desktop', () => {
      const toDesktop = stubDesktop(false)
      renderSheet()
      Object.defineProperty(dialog(), 'offsetHeight', { value: 500, configurable: true })
      touch('touchStart', content(), 100)
      touch('touchMove', content(), 200, 100)
      expect(dialog().style.transform).toBe('translateY(100px)')
      expect(dialog().style.getPropertyValue('--sheet-shown')).toBe('0.8')
      act(() => toDesktop(true))
      expect(dialog().style.transform).toBe('')
      expect(dialog().style.transition).toBe('')
      expect(dialog().style.getPropertyValue('--sheet-shown')).toBe('')
    })

    it('neither scrolls nor drags from the dimmed page beside a sheet narrower than the screen', () => {
      const onClose = renderSheet()
      expect(swipe(dialog(), 100, 300)).toBe(false)
      expect(dialog().style.transform).toBe('')
      expect(onClose).not.toHaveBeenCalled()
    })

    it('neither scrolls nor drags from the room above it, which closes it on a tap as the backdrop does', () => {
      const onClose = renderSheet()
      expect(swipe(space(), 100, 300)).toBe(false)
      expect(dialog().style.transform).toBe('')
      expect(onClose).not.toHaveBeenCalled()
      fireEvent.click(space())
      expect(onClose).toHaveBeenCalledOnce()
    })

    it("doesn't swipe on desktop, where it is a centered modal", () => {
      stubDesktop()
      const onClose = renderSheet()
      expect(swipe(content(), 100, 300)).toBe(true)
      expect(onClose).not.toHaveBeenCalled()
    })
  })

  it('leaves the page where it is when it holds no text field', () => {
    stubTouchScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(200)
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    render(<Sheet open onClose={() => {}} title="Move files">{null}</Sheet>)
    expect(document.body.style.marginTop).toBe('')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('puts the page back before the next screen\'s layout effects, so it can restore its own place', () => {
    stubTouchScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(200)
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    let marginThere: string | null = null
    const NextScreen = () => {
      useLayoutEffect(() => {
        marginThere = document.body.style.marginTop
        window.scrollTo(0, 640)
      }, [])
      return <h1>Next</h1>
    }
    const page = (
      <Sheet open onClose={() => {}} title="Move files">
        <input aria-label="Folder" />
      </Sheet>
    )
    const { rerender } = render(page)
    expect(document.body.style.marginTop).toBe('-199px')

    rerender(<NextScreen />)
    expect(marginThere).toBe('')
    expect(scrollTo).toHaveBeenLastCalledWith(0, 640)
  })

  it('keeps the page behind it still on a touch screen while open, and lets it go once closed', () => {
    stubTouchScreen()
    const sheet = (open: boolean) => (
      <Sheet open={open} onClose={() => {}} title="Speed limits">
        <input aria-label="Download limit" />
      </Sheet>
    )
    const { rerender } = render(sheet(true))
    expect(swipeMovesPage()).toBe(false)
    rerender(sheet(false))
    expect(swipeMovesPage()).toBe(true)
  })

  it('stays the same dialog on desktop, where only its styles make it a centered modal', () => {
    stubDesktop()
    const onClose = renderSheet({ leading: <button type="button">Back</button>, action: <button type="button">Reset</button> })
    expect(screen.getByRole('dialog', { name: 'Add release' })).toHaveClass('ks-sheet')
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument()
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(onClose).toHaveBeenCalledOnce()
  })
})
