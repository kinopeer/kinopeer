import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { Route, Routes, useLocation, useSearchParams } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialog } from '../components/Dialog'
import { Menu, MenuItem } from '../components/Menu'
import { Sheet, SheetPresence } from '../components/Sheet'
import { TAB_RETURN, forgetTabPlaces, saveTabPlace } from '../lib/tabPlaces'
import { Where, renderWithRouter, where } from '../test/render'
import { SEARCH_FIELD_ID, useSearchShortcut } from './useSearchShortcut'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

const on = (userAgent: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)

function Search() {
  const [params] = useSearchParams()
  const query = params.get('q') ?? ''
  // How it was opened, which says whether the page is put back where it was scrolled.
  const { state } = useLocation()
  return (
    <>
      <input key={query} id={SEARCH_FIELD_ID} aria-label="Search" defaultValue={query} />
      <span data-testid="state">{JSON.stringify(state)}</span>
    </>
  )
}

/** A page with a field, a checkbox and whatever is `open` over it, and Search. */
function App({ open }: { open?: React.ReactNode }) {
  useSearchShortcut()
  const [ticked, setTicked] = useState(false)
  return (
    <>
      <Routes>
        <Route
          index
          element={
            <>
              <input aria-label="Filter" />
              <textarea aria-label="Links" />
              <select aria-label="Sort" />
              <input type="checkbox" aria-label="Pick" checked={ticked} onChange={() => setTicked(!ticked)} />
            </>
          }
        />
        <Route path="search" element={<Search />} />
      </Routes>
      {open}
      <Where />
    </>
  )
}

const K = { key: 'k', code: 'KeyK', ctrlKey: true }
/** Whether the keys were taken from the browser. */
const press = (keys: object = K) => !fireEvent.keyDown(document.activeElement ?? document.body, keys)
const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Search' })

beforeEach(() => {
  forgetTabPlaces()
  on(WINDOWS)
})

describe('useSearchShortcut', () => {
  it('opens Search where it was left, the cursor in its field and the text selected', () => {
    saveTabPlace('/search', { search: '?q=dune', y: 0 })
    renderWithRouter(<App />, ['/'])
    expect(press()).toBe(true)
    expect(where()).toBe('/search')
    expect(field()).toHaveValue('dune')
    expect(field()).toHaveFocus()
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 4])
    // As its tab does, so its scroll comes back too.
    expect(screen.getByTestId('state')).toHaveTextContent(JSON.stringify(TAB_RETURN))
  })

  it('focuses the field without scrolling to it, which would lose the place Search is put back at', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    renderWithRouter(<App />, ['/search'])
    press()
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]])
  })

  it('opens Search empty when nothing was searched', () => {
    renderWithRouter(<App />, ['/'])
    press()
    expect(where()).toBe('/search')
    expect(field()).toHaveFocus()
  })

  it('on Search only puts the cursor in the field, from the field too', () => {
    renderWithRouter(<App />, ['/search?q=dune'])
    expect(press()).toBe(true)
    expect(field()).toHaveFocus()
    field().setSelectionRange(4, 4)
    // Else a second press would go to the browser's address bar.
    expect(press()).toBe(true)
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 4])
    expect(field()).toHaveValue('dune')
  })

  it('doesn’t open Search over itself once it was opened', () => {
    renderWithRouter(<App />, ['/'])
    press()
    saveTabPlace('/search', { search: '?q=dune', y: 0 })
    press()
    expect(field()).toHaveValue('')
  })

  it('keeps the browser from a held key’s repeats, which do nothing more', () => {
    renderWithRouter(<App />, ['/search?q=dune'])
    press()
    field().setSelectionRange(4, 4)
    expect(press({ ...K, repeat: true })).toBe(true)
    expect(field().selectionStart).toBe(4)
  })

  it.each(['Filter', 'Links', 'Sort'])('leaves the keys alone while a field has the focus: %s', (name) => {
    renderWithRouter(<App />, ['/'])
    screen.getByLabelText(name).focus()
    expect(press()).toBe(false)
    expect(where()).toBe('/')
  })

  it('works after a checkbox was ticked, which keeps the focus', async () => {
    renderWithRouter(<App />, ['/'])
    await userEvent.click(screen.getByRole('checkbox'))
    expect(press()).toBe(true)
    expect(where()).toBe('/search')
  })

  it.each([
    ['a dialog', <Dialog key="d" open title="Over the page" actions={null} onClose={vi.fn()} />],
    [
      'a sheet',
      <SheetPresence key="s">
        <Sheet open title="Over the page" onClose={vi.fn()}>
          Its content
        </Sheet>
      </SheetPresence>,
    ],
    [
      'a menu',
      <Menu key="m" anchor={document.body} label="Over the page" onClose={vi.fn()}>
        <MenuItem onClick={vi.fn()}>Item</MenuItem>
      </Menu>,
    ],
  ])('leaves the keys alone while %s is open', (_, open) => {
    renderWithRouter(<App open={open} />, ['/'])
    expect(press()).toBe(false)
    expect(where()).toBe('/')
  })

  const CTRL = { ctrlKey: true }
  const CMD = { metaKey: true }
  it.each([
    ['Ctrl+K', WINDOWS, { ...CTRL, key: 'k', code: 'KeyK' }, true],
    ['Ctrl+K with Caps Lock', WINDOWS, { ...CTRL, key: 'K', code: 'KeyK' }, true],
    ['Ctrl+Л, K on a Russian layout', WINDOWS, { ...CTRL, key: 'л', code: 'KeyK' }, true],
    ['K where Dvorak has it', WINDOWS, { ...CTRL, key: 'k', code: 'KeyV' }, true],
    ['the letter Dvorak has in K’s place', WINDOWS, { ...CTRL, key: 't', code: 'KeyK' }, false],
    ['K’s key when the browser names no letter', WINDOWS, { ...CTRL, key: 'Unidentified', code: 'KeyK' }, true],
    ['another letter on a Russian layout', WINDOWS, { ...CTRL, key: 'о', code: 'KeyJ' }, false],
    ['K alone', WINDOWS, { key: 'k', code: 'KeyK' }, false],
    ['the Windows key', WINDOWS, { ...CMD, key: 'k', code: 'KeyK' }, false],
    ['Ctrl with the Windows key', WINDOWS, { ...CTRL, ...CMD, key: 'k', code: 'KeyK' }, false],
    ['Ctrl+Shift+K', WINDOWS, { ...CTRL, shiftKey: true, key: 'K', code: 'KeyK' }, false],
    ['Ctrl+Alt+K', WINDOWS, { ...CTRL, altKey: true, key: 'k', code: 'KeyK' }, false],
    ['Ctrl+K while an input method composes a word', WINDOWS, { ...CTRL, key: 'Process', code: 'KeyK', isComposing: true }, false],
    ['⌘K on a Mac', MAC, { ...CMD, key: 'k', code: 'KeyK' }, true],
    ['⌘Л on a Mac', MAC, { ...CMD, key: 'л', code: 'KeyK' }, true],
    ['Ctrl+K on a Mac', MAC, { ...CTRL, key: 'k', code: 'KeyK' }, false],
    ['⌃⌘K on a Mac', MAC, { ...CTRL, ...CMD, key: 'k', code: 'KeyK' }, false],
  ])('%s', (_, userAgent, keys, taken) => {
    on(userAgent)
    renderWithRouter(<App />, ['/'])
    expect(press(keys)).toBe(taken)
    expect(where()).toBe(taken ? '/search' : '/')
  })
})
