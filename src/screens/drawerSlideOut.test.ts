import { beforeEach, describe, expect, it, vi } from 'vitest'
import { closeSlidingOut, slideOut } from './drawerSlideOut'

/** The slide of a picture just shown, which the test ends. */
let slides: { end: () => void; cancel: () => void }[]

beforeEach(() => {
  document.body.replaceChildren()
  slides = []
  // jsdom has no popovers and no animations.
  HTMLElement.prototype.showPopover = vi.fn<() => void>()
  HTMLElement.prototype.getAnimations = () => {
    const finished = new Promise<Animation>((resolve, reject) => {
      slides.push({ end: () => resolve({} as Animation), cancel: () => reject(new DOMException('', 'AbortError')) })
    })
    return [{ finished } as Animation]
  }
  return () => {
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

/** An open drawer on the page. */
function drawer(content = '<div class="torrent"><h2>Dune: Part Two</h2></div>') {
  const dialog = document.createElement('dialog')
  dialog.className = 'ks-drawer'
  dialog.open = true
  dialog.innerHTML = content
  document.body.append(dialog)
  return dialog
}

/** Closes it as React does: its component goes first, then the dialog. */
async function close(dialog: HTMLDialogElement) {
  slideOut(dialog)
  dialog.remove()
  await Promise.resolve()
}

const picture = () => document.querySelector<HTMLElement>('.ks-drawer.is-leaving')

describe('slideOut', () => {
  it('leaves an inert picture of the drawer in the top layer until its slide ends', async () => {
    await close(drawer())
    expect(picture()).toHaveTextContent('Dune: Part Two')
    expect(picture()!.inert).toBe(true)
    expect(picture()!.popover).toBe('manual')
    expect(HTMLElement.prototype.showPopover).toHaveBeenCalledOnce()
    // Not a dialog, which would make a second one beside a drawer opened meanwhile.
    expect(document.querySelector('dialog')).toBeNull()
    slides[0].end()
    await vi.waitFor(() => expect(picture()).toBeNull())
  })

  it('takes the picture away when its slide is cancelled', async () => {
    await close(drawer())
    slides[0].cancel()
    await vi.waitFor(() => expect(picture()).toBeNull())
  })

  it('leaves out what was open over the drawer: a confirmation, the toasts, a menu', async () => {
    await close(drawer('<div class="torrent">Dune<dialog open>Delete?</dialog><div class="ks-pop">Pause</div></div><div popover="manual">Deleted</div>'))
    expect(picture()).toHaveTextContent(/^Dune$/)
  })

  it('starts from where a drawer closed as it slid in was', async () => {
    const dialog = drawer()
    dialog.style.transform = 'translateX(20px)'
    dialog.style.opacity = '0.6'
    // jsdom has no backdrops: this one is as far in as the drawer.
    const styles = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
      pseudo === '::backdrop' ? ({ opacity: '0.4' } as CSSStyleDeclaration) : styles(element),
    )
    await close(dialog)
    expect(picture()!.style.getPropertyValue('--backdrop-was')).toBe('0.4')
    expect(picture()!.style.transform).toBe('translateX(20px)')
    expect(picture()!.style.opacity).toBe('0.6')
  })

  it('keeps the content as far down as it was scrolled', async () => {
    const dialog = drawer()
    dialog.querySelector('.torrent')!.scrollTop = 60
    await close(dialog)
    expect(picture()!.querySelector('.torrent')!.scrollTop).toBe(60)
  })

  it('keeps what each menu of a list had chosen, a choice it doesn’t offer included', async () => {
    const dialog = drawer('<div class="torrent"><select><option disabled>Mixed</option><option>Normal</option><option>High</option></select><select><option disabled>Mixed</option><option>Normal</option></select></div>')
    const [high, mixed] = dialog.querySelectorAll('select')
    high.selectedIndex = 2
    mixed.selectedIndex = 0
    await close(dialog)
    expect([...picture()!.querySelectorAll('select')].map((select) => select.value)).toEqual(['High', 'Mixed'])
  })

  it('slides out without the torrent’s content too, as when it crashed', async () => {
    await close(drawer('<p>Something went wrong</p>'))
    expect(picture()).toHaveTextContent('Something went wrong')
    slides[0].end()
    await vi.waitFor(() => expect(picture()).toBeNull())
  })

  it('takes the place of a drawer closed ahead of its component at once, and only once', async () => {
    const dialog = drawer()
    // jsdom closes no dialogs.
    dialog.close = vi.fn<() => void>(() => dialog.removeAttribute('open'))
    closeSlidingOut(dialog)
    expect(dialog.close).toHaveBeenCalledOnce()
    expect(picture()).toHaveTextContent('Dune: Part Two')
    await close(dialog)
    expect(document.querySelectorAll('.is-leaving')).toHaveLength(1)
  })

  // React runs an effect's cleanup once more in development, with the drawer staying.
  it('leaves nothing over a drawer that stays', async () => {
    slideOut(drawer())
    await Promise.resolve()
    expect(picture()).toBeNull()
  })

  it('leaves nothing of a drawer that was closed already', async () => {
    const dialog = drawer()
    dialog.open = false
    await close(dialog)
    expect(picture()).toBeNull()
  })

  it('lets the drawer go at once in a browser without popovers', async () => {
    Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
    await close(drawer())
    expect(picture()).toBeNull()
  })
})
