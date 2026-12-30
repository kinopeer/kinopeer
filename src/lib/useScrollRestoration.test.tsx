import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { HashRouter, Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { holdPage } from './holdPage'
import { stubTouchScreen } from './stubTouchScreen'
import { TAB_RETURN, forgetTabPlaces, saveTabPlace, tabPlace } from './tabPlaces'
import { useNewScreenAtTop, useRowScrollRestoration, useScrollRestoration } from './useScrollRestoration'
import { ROUTER_OPTIONS } from './routerOptions'

function Screen({ ready }: { ready: boolean }) {
  useScrollRestoration(ready, '/')
  return (
    <main>
      <h1>{ready ? 'Loaded' : 'Loading'}</h1>
      <Link to="/other">Open</Link>
    </main>
  )
}

function Other() {
  const navigate = useNavigate()
  return (
    <main>
      <h1>Other</h1>
      <button type="button" onClick={() => void navigate(-1)}>
        Back
      </button>
      <Link to="/">Home</Link>
    </main>
  )
}

/** The same router keeps its history across rerenders with another `ready`. */
function app(ready: boolean, path = '/') {
  return (
    <MemoryRouter initialEntries={[path]} {...ROUTER_OPTIONS}>
      <Routes>
        <Route path="/" element={<Screen ready={ready} />} />
        <Route path="/other" element={<Other />} />
      </Routes>
    </MemoryRouter>
  )
}

const scrollTo = vi.fn()

function scrolledTo(y: number) {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true, writable: true })
}

beforeEach(() => {
  sessionStorage.clear()
  forgetTabPlaces()
  scrollTo.mockReset()
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo
  scrolledTo(0)
})

afterEach(() => {
  scrolledTo(0)
})

describe('useScrollRestoration', () => {
  it('restores the position on Back at once, as far as the page allows, and again once the screen is ready', async () => {
    const user = userEvent.setup()
    const view = render(app(true))
    scrolledTo(640)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    expect(screen.getByRole('heading', { name: 'Other' })).toBeInTheDocument()
    // The next screen is shorter, so the window is clamped.
    scrolledTo(120)

    view.rerender(app(false))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: 'Loading' })).toBeInTheDocument()
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 640)
    scrollTo.mockClear()

    view.rerender(app(true))
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 640)
  })

  // Safari on iOS gives a position above the top while the page bounces there.
  it.each([
    ['at the top', 0],
    ['above it, in its bounce', -40],
  ])('leaves a screen left %s where the person scrolls it while it loads', async (_, y) => {
    const user = userEvent.setup()
    const view = render(app(true))
    scrolledTo(y)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    scrolledTo(120)
    view.rerender(app(false))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, y)
    view.rerender(app(true))
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })

  it('restores the position within the page when the storage is full or blocked', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const user = userEvent.setup()
    render(app(true))
    scrolledTo(640)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenLastCalledWith(0, 640)
  })

  it('saves where the page really is when a modal with a field held it by the top as the screen went away (#553)', async () => {
    const user = userEvent.setup()
    stubTouchScreen()
    render(app(true))
    scrolledTo(640)
    // A sheet with a search field opens over the screen: the window waits a pixel from the top.
    const modal = document.createElement('dialog')
    modal.append(document.createElement('input'))
    const release = holdPage(modal)
    scrolledTo(1)
    try {
      // A link in the sheet leaves the screen before the sheet releases its hold.
      await user.click(screen.getByRole('link', { name: 'Open' }))
    } finally {
      release()
    }
    expect(tabPlace('/')?.y).toBe(640)
    // The release puts the window back itself: only Back's own restore counts.
    scrollTo.mockClear()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenCalledWith(0, 640)
  })

  it('saves where the page really is as it’s hidden while a modal with a field holds it by the top, as Open again reloads it (#553)', () => {
    stubTouchScreen()
    render(app(true))
    scrolledTo(640)
    const modal = document.createElement('dialog')
    modal.append(document.createElement('input'))
    const release = holdPage(modal)
    scrolledTo(1)
    try {
      window.dispatchEvent(new Event('pagehide'))
    } finally {
      release()
    }
    expect(Object.values(sessionStorage).map(String)).toContain('640')
  })

  it('leaves a fresh navigation and the first load at the top', async () => {
    const user = userEvent.setup()
    const view = render(app(true, '/other'))
    scrolledTo(300)
    await user.click(screen.getByRole('link', { name: 'Home' }))
    expect(screen.getByRole('heading', { name: 'Loaded' })).toBeInTheDocument()
    view.rerender(app(true))
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('restores the position saved last, not the one from before the screen was ready', async () => {
    const user = userEvent.setup()
    const view = render(app(true))
    scrolledTo(500)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenCalledWith(0, 500)

    scrolledTo(900)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenLastCalledWith(0, 900)
    view.unmount()
  })

  it('leaves no older position for a reload when the storage stops taking new ones', async () => {
    const user = userEvent.setup()
    render(app(true))
    scrolledTo(180)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(sessionStorage.getItem('kinopeer.scroll:default:/')).toBe('180')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    scrolledTo(500)
    window.dispatchEvent(new Event('pagehide'))
    expect(sessionStorage.getItem('kinopeer.scroll:default:/')).toBeNull()
  })

  it('works under StrictMode, whose extra effect run must not save the clamped position', async () => {
    const user = userEvent.setup()
    const view = render(<StrictMode>{app(true)}</StrictMode>)
    scrolledTo(450)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    scrolledTo(60)
    view.rerender(<StrictMode>{app(false)}</StrictMode>)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenLastCalledWith(0, 450)
    scrollTo.mockClear()

    view.rerender(<StrictMode>{app(true)}</StrictMode>)
    expect(scrollTo).toHaveBeenCalledWith(0, 450)
  })
})

/** A tab's screen: Downloads at `/`, which a drawer at `/drawer` keeps mounted, as on desktop. */
function TabScreen({ ready }: { ready: boolean }) {
  useScrollRestoration(ready, '/')
  const navigate = useNavigate()
  return (
    <main>
      <h1>{ready ? 'Loaded' : 'Loading'}</h1>
      <button type="button" onClick={() => void navigate(-1)}>
        Back
      </button>
      <Link to="/other">Open</Link>
      <Link to="/drawer">Drawer</Link>
      <Link to="/?q=andor" replace>
        Type
      </Link>
      <Link to="/" state={TAB_RETURN}>
        Its tab
      </Link>
    </main>
  )
}

/** Another tab's screen, with the first tab's link, Back and a fresh link to the first tab's path. */
function OtherTab() {
  const navigate = useNavigate()
  return (
    <main>
      <h1>Other</h1>
      <Link to="/?q=dune" state={TAB_RETURN}>
        Tab
      </Link>
      <Link to="/">Fresh</Link>
      <button type="button" onClick={() => void navigate(-1)}>
        Back
      </button>
    </main>
  )
}

function tabApp(ready: boolean, path = '/') {
  return (
    <MemoryRouter initialEntries={[path]} {...ROUTER_OPTIONS}>
      <Routes>
        <Route element={<TabScreen ready={ready} />}>
          <Route index />
          <Route path="drawer" />
        </Route>
        <Route path="/other" element={<OtherTab />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('useScrollRestoration on a tab’s screen', () => {
  it('brings the screen back to where its tab was left at once and again once it’s ready, and keeps the tab’s query', async () => {
    const user = userEvent.setup()
    const view = render(tabApp(true, '/?q=dune'))
    scrolledTo(640)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    expect(tabPlace('/')).toEqual({ search: '?q=dune', y: 640 })
    // The next screen is shorter, so the window is clamped.
    scrolledTo(120)

    view.rerender(tabApp(false, '/?q=dune'))
    await user.click(screen.getByRole('link', { name: 'Tab' }))
    expect(screen.getByRole('heading', { name: 'Loading' })).toBeInTheDocument()
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 640)
    scrollTo.mockClear()

    view.rerender(tabApp(true, '/?q=dune'))
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 640)
  })

  it('keeps the query the screen showed last, once, as it goes away', async () => {
    const user = userEvent.setup()
    render(tabApp(true, '/?q=dune'))
    // As a query typed into Search replaces the entry.
    await user.click(screen.getByRole('link', { name: 'Type' }))
    expect(tabPlace('/')).toBeUndefined()
    scrolledTo(300)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    expect(tabPlace('/')).toEqual({ search: '?q=andor', y: 300 })
  })

  it('opens a tab never left at the top at once, without waiting for its content', async () => {
    const user = userEvent.setup()
    const view = render(tabApp(true, '/other'))
    scrolledTo(300)
    view.rerender(tabApp(false, '/other'))
    await user.click(screen.getByRole('link', { name: 'Tab' }))
    expect(screen.getByRole('heading', { name: 'Loading' })).toBeInTheDocument()
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
  })

  it('keeps the place of a new entry the screen stays for', async () => {
    const user = userEvent.setup()
    render(tabApp(true))
    await user.click(screen.getByRole('link', { name: 'Drawer' }))
    scrolledTo(500)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 500)
  })

  it('leaves the page where it is as a query typed there changes the address, and brings it back there', async () => {
    const user = userEvent.setup()
    render(tabApp(true, '/?q=dune'))
    scrolledTo(300)
    await user.click(screen.getByRole('link', { name: 'Type' }))
    expect(scrollTo).not.toHaveBeenCalled()
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 300)
  })

  it('saves the place of the query typed last as the page goes away', async () => {
    const user = userEvent.setup()
    render(tabApp(true, '/?q=dune'))
    await user.click(screen.getByRole('link', { name: 'Type' }))
    scrolledTo(420)
    window.dispatchEvent(new Event('pagehide'))
    expect(Object.values(sessionStorage).map(String)).toContain('420')
  })

  it('leaves a fresh link to the tab’s path to the new screen’s top', async () => {
    const user = userEvent.setup()
    saveTabPlace('/', { search: '', y: 640 })
    render(tabApp(true, '/other'))
    await user.click(screen.getByRole('link', { name: 'Fresh' }))
    expect(screen.getByRole('heading', { name: 'Loaded' })).toBeInTheDocument()
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('leaves a screen already shown where it is', async () => {
    const user = userEvent.setup()
    render(tabApp(true))
    scrolledTo(500)
    await user.click(screen.getByRole('link', { name: 'Drawer' }))
    scrolledTo(700)
    await user.click(screen.getByRole('link', { name: 'Its tab' }))
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('brings an entry back to its own position on Back, not to where its tab was left last', async () => {
    const user = userEvent.setup()
    render(tabApp(true, '/other'))
    await user.click(screen.getByRole('link', { name: 'Tab' }))
    scrolledTo(900)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('link', { name: 'Tab' }))
    scrolledTo(200)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    expect(tabPlace('/')?.y).toBe(200)

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenLastCalledWith(0, 900)
  })

  it('keeps where the tab was left while the screen hasn’t come back to it yet', async () => {
    const user = userEvent.setup()
    saveTabPlace('/', { search: '?q=dune', y: 640 })
    render(tabApp(false, '/other'))
    await user.click(screen.getByRole('link', { name: 'Tab' }))
    // Left while still loading, from the clamped position the browser left it at.
    scrolledTo(80)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    expect(tabPlace('/')).toEqual({ search: '?q=dune', y: 640 })
  })
})

describe('useScrollRestoration when the page is hidden', () => {
  it('saves nothing for a screen that’s gone', async () => {
    const user = userEvent.setup()
    render(app(true))
    scrolledTo(640)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    // Another screen, scrolled elsewhere, when the page is hidden or goes away.
    scrolledTo(50)
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('pagehide'))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenCalledWith(0, 640)
  })
})

describe('useScrollRestoration across a reload', () => {
  /** The tab's screen on an entry its link opened, as a reload finds it again: the same key and state. */
  const tabEntry = (ready = true) => (
    <MemoryRouter initialEntries={[{ pathname: '/', state: TAB_RETURN, key: 'tab-entry' }]} {...ROUTER_OPTIONS}>
      <Routes>
        <Route path="/" element={<TabScreen ready={ready} />} />
      </Routes>
    </MemoryRouter>
  )

  it.each([
    ['the page is hidden', () => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    }],
    ['the page goes away', () => window.dispatchEvent(new Event('pagehide'))],
  ])('brings an entry the tab’s link opened back to where it was when %s, not to where the tab was left', (_, leave) => {
    saveTabPlace('/', { search: '', y: 1200 })
    render(tabEntry())
    expect(scrollTo).toHaveBeenLastCalledWith(0, 1200)
    scrolledTo(2500)
    leave()
    // A reload runs no cleanup: the old page stays as it was, and a new one starts.
    render(tabEntry())
    expect(scrollTo).toHaveBeenLastCalledWith(0, 2500)
  })

  it('doesn’t save a position over the one it hasn’t brought back yet', () => {
    sessionStorage.setItem('kinopeer.scroll:tab-entry:/', '2500')
    render(tabEntry(false))
    scrolledTo(80)
    window.dispatchEvent(new Event('pagehide'))
    render(tabEntry())
    expect(scrollTo).toHaveBeenLastCalledWith(0, 2500)
  })
})

/** A page with a row that scrolls sideways, whose links open the other page or replace this one's entry. */
function RowScreen({ useRow = useRowScrollRestoration }: { useRow?: typeof useRowScrollRestoration }) {
  const first = useRow<HTMLUListElement>('first')
  const second = useRow<HTMLUListElement>('second')
  const navigate = useNavigate()
  return (
    <main>
      <button type="button" onClick={() => void navigate(-1)}>
        Back
      </button>
      <ul ref={first} aria-label="First" />
      <ul ref={second} aria-label="Second" />
      <Link to="/other">Open</Link>
      <Link to="/?type=tv" replace>
        Type
      </Link>
    </main>
  )
}

/** The page with a row, a new one for each `screenOf` of its path: by default for each path, as titles' pages are. */
function Pages({ screenOf = (pathname) => pathname }: { screenOf?: (pathname: string) => string }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <RowScreen key={screenOf(pathname)} />
      <button type="button" onClick={() => void navigate(1)}>
        Forward
      </button>
    </>
  )
}

const rowApp = (entry: string | { pathname: string; key: string } = '/') => (
  <MemoryRouter initialEntries={[entry]} {...ROUTER_OPTIONS}>
    <Routes>
      <Route path="/" element={<RowScreen />} />
      <Route path="/other" element={<OtherTab />} />
    </Routes>
  </MemoryRouter>
)

const first = () => screen.getByRole('list', { name: 'First' })
const second = () => screen.getByRole('list', { name: 'Second' })

describe('useRowScrollRestoration', () => {
  it('brings each row back to where it was on Back, and leaves a fresh link’s at the start', async () => {
    const user = userEvent.setup()
    render(rowApp())
    first().scrollLeft = 480
    second().scrollLeft = 160
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect([first().scrollLeft, second().scrollLeft]).toEqual([480, 160])

    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('link', { name: 'Fresh' }))
    expect([first().scrollLeft, second().scrollLeft]).toEqual([0, 0])
  })

  it('brings a row back through the tab’s link to where it was left last, and an entry shown before to its own place', async () => {
    const user = userEvent.setup()
    render(rowApp())
    first().scrollLeft = 480
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('link', { name: 'Tab' }))
    expect(first().scrollLeft).toBe(480)

    // The tab's link opened this entry too: Back brings it to its own place, not to the tab's.
    first().scrollLeft = 200
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('link', { name: 'Tab' }))
    first().scrollLeft = 900
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(first().scrollLeft).toBe(200)
  })

  it('leaves a row on the page where it is when its entry is replaced, and keeps its place for the new one', async () => {
    const user = userEvent.setup()
    render(rowApp())
    first().scrollLeft = 480
    await user.click(screen.getByRole('link', { name: 'Type' }))
    expect(first().scrollLeft).toBe(480)
    first().scrollLeft = 520
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(first().scrollLeft).toBe(520)
  })

  it('keeps apart the places of two pages whose entries share React Router’s key', async () => {
    const user = userEvent.setup()
    // What it calls each entry it didn't make: a document's first, an address typed after the `#`.
    const entries = ['/title/1', '/title/2'].map((pathname) => ({ pathname, key: 'default' }))
    render(
      <MemoryRouter initialEntries={entries} initialIndex={0} {...ROUTER_OPTIONS}>
        <Pages />
      </MemoryRouter>,
    )
    first().scrollLeft = 400
    await user.click(screen.getByRole('button', { name: 'Forward' }))
    expect(first().scrollLeft).toBe(0)
    first().scrollLeft = 150
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(first().scrollLeft).toBe(400)
    await user.click(screen.getByRole('button', { name: 'Forward' }))
    expect(first().scrollLeft).toBe(150)
  })

  it('gives a row that stays on the page as only its path changes its own place on Back', async () => {
    const user = userEvent.setup()
    // A title and its releases on desktop, one page, the second's address typed after the WebUI build's `#`.
    const entries = ['/title/1', '/title/1/releases'].map((pathname) => ({ pathname, key: 'default' }))
    render(
      <MemoryRouter initialEntries={entries} initialIndex={0} {...ROUTER_OPTIONS}>
        <Pages screenOf={() => 'title'} />
      </MemoryRouter>,
    )
    const row = first()
    row.scrollLeft = 400
    await user.click(screen.getByRole('button', { name: 'Forward' }))
    row.scrollLeft = 150
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(first()).toBe(row)
    expect(row.scrollLeft).toBe(400)
  })

  it.each([
    ['the page is hidden', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['the page goes away', () => window.dispatchEvent(new Event('pagehide'))],
  ])('brings a row back on a reload to where it was when %s', (_, leave) => {
    const old = render(rowApp({ pathname: '/', key: 'entry' }))
    first().scrollLeft = 480
    leave()
    // A reload runs no cleanup, so nothing saved as the old page goes counts.
    const saved = { ...sessionStorage }
    old.unmount()
    sessionStorage.clear()
    for (const [name, value] of Object.entries(saved)) sessionStorage.setItem(name, String(value))
    render(rowApp({ pathname: '/', key: 'entry' }))
    expect(first().scrollLeft).toBe(480)
  })

  it('saves nothing as the page is hidden for a row that’s gone', async () => {
    const user = userEvent.setup()
    render(rowApp())
    const gone = first()
    gone.scrollLeft = 480
    await user.click(screen.getByRole('link', { name: 'Open' }))
    // What a browser says of an element off the page.
    gone.scrollLeft = 0
    window.dispatchEvent(new Event('pagehide'))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(first().scrollLeft).toBe(480)
  })
})

describe('useScrollRestoration on a document’s first entry', () => {
  /** How the browser says the document was loaded: typed or followed, reloaded, or Back into it. */
  function loadedBy(type: NavigationTimingType) {
    vi.spyOn(performance, 'getEntriesByType').mockImplementation((entryType) =>
      entryType === 'navigation' ? [{ type } as PerformanceNavigationTiming] : [],
    )
  }

  /** The screen in a new document: the hook's module loaded again, as a page load does. */
  async function renderInNewDocument() {
    vi.resetModules()
    const { useScrollRestoration: restore } = await import('./useScrollRestoration')
    function FirstScreen() {
      restore(true, '/')
      return <Link to="/other">Open</Link>
    }
    render(
      <MemoryRouter initialEntries={['/']} {...ROUTER_OPTIONS}>
        <Routes>
          <Route path="/" element={<FirstScreen />} />
          <Route path="/other" element={<Other />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  // React Router names every document's first entry "default", so an earlier document's position is kept under
  // the same name in the session's storage.
  beforeEach(() => sessionStorage.setItem('kinopeer.scroll:default:/', '900'))

  it('opens a document loaded afresh at the top, whatever an earlier one left under its first entry', async () => {
    loadedBy('navigate')
    await renderInNewDocument()
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it.each(['reload', 'back_forward'] as const)('brings the first entry back on a %s', async (type) => {
    loadedBy(type)
    await renderInNewDocument()
    expect(scrollTo).toHaveBeenCalledWith(0, 900)
  })

  it('still brings the first entry back on Back within the document', async () => {
    const user = userEvent.setup()
    loadedBy('navigate')
    await renderInNewDocument()
    scrolledTo(300)
    await user.click(screen.getByRole('link', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(scrollTo).toHaveBeenCalledWith(0, 300)
  })
})

// React Router gives every address typed after the WebUI build's `#` the key "default", in one document.
it('takes no other screen’s place for a screen typed into the address, which has the same key (#921)', () => {
  function Typed() {
    useScrollRestoration(true, useLocation().pathname)
    return null
  }
  const at = (path: string) => (
    <MemoryRouter key={path} initialEntries={[path]} {...ROUTER_OPTIONS}>
      <Typed />
    </MemoryRouter>
  )
  const { rerender } = render(at('/'))
  scrolledTo(900)
  rerender(at('/search'))
  expect(scrollTo).not.toHaveBeenCalled()
  scrolledTo(300)
  rerender(at('/'))
  expect(scrollTo).toHaveBeenLastCalledWith(0, 900)
})

it('keeps apart two entries of one page: a title opened again further on', async () => {
  const user = userEvent.setup()
  function Title() {
    useScrollRestoration(true)
    return <Link to="/related">Related</Link>
  }
  function Related() {
    const navigate = useNavigate()
    return (
      <>
        <Link to="/title">Again</Link>
        <button type="button" onClick={() => void navigate(-1)}>
          Back
        </button>
        <button type="button" onClick={() => void navigate(-3)}>
          Back to the first
        </button>
      </>
    )
  }
  render(
    <MemoryRouter initialEntries={['/title']} {...ROUTER_OPTIONS}>
      <Routes>
        <Route path="/title" element={<Title />} />
        <Route path="/related" element={<Related />} />
      </Routes>
    </MemoryRouter>,
  )
  scrolledTo(700)
  await user.click(screen.getByRole('link', { name: 'Related' }))
  await user.click(screen.getByRole('link', { name: 'Again' }))
  // Opened anew, it's not where the first one was left.
  expect(scrollTo).not.toHaveBeenCalled()
  scrolledTo(200)
  await user.click(screen.getByRole('link', { name: 'Related' }))
  await user.click(screen.getByRole('button', { name: 'Back' }))
  expect(scrollTo).toHaveBeenLastCalledWith(0, 200)
  scrolledTo(200)
  await user.click(screen.getByRole('link', { name: 'Related' }))
  await user.click(screen.getByRole('button', { name: 'Back to the first' }))
  expect(scrollTo).toHaveBeenLastCalledWith(0, 700)
})

it('brings a screen that isn’t a tab’s back to its place, and keeps no tab’s place for it', async () => {
  const user = userEvent.setup()
  function Title() {
    useScrollRestoration(true)
    return <Link to="/other">Open</Link>
  }
  render(
    <MemoryRouter initialEntries={['/title']} {...ROUTER_OPTIONS}>
      <Routes>
        <Route path="/title" element={<Title />} />
        <Route path="/other" element={<Other />} />
      </Routes>
    </MemoryRouter>,
  )
  scrolledTo(700)
  await user.click(screen.getByRole('link', { name: 'Open' }))
  expect(sessionStorage.getItem('kinopeer.tabs')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Back' }))
  expect(scrollTo).toHaveBeenLastCalledWith(0, 700)
})

describe('useRowScrollRestoration on a document’s first entry', () => {
  it.each([
    ['navigate', 0],
    ['reload', 480],
  ] as const)('with a document loaded by %s, a row an earlier one left at 480 is at %i, and other entries keep theirs', async (type, place) => {
    sessionStorage.setItem('kinopeer.scroll:default:/:first', '480')
    sessionStorage.setItem('kinopeer.scroll:other:/:first', '160')
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type } as PerformanceNavigationTiming])
    vi.resetModules()
    const { useRowScrollRestoration: useRow } = await import('./useScrollRestoration')
    render(
      <MemoryRouter initialEntries={['/']} {...ROUTER_OPTIONS}>
        <RowScreen useRow={useRow} />
      </MemoryRouter>,
    )
    expect(first().scrollLeft).toBe(place)
    expect(sessionStorage.getItem('kinopeer.scroll:other:/:first')).toBe('160')
  })
})

/** Screens by their path's first part: `/a/1` and `/a/2` are one screen, as a drawer over a page is. */
function Shell() {
  const location = useLocation()
  useNewScreenAtTop(location.pathname.split('/')[1], location)
  const navigate = useNavigate()
  return (
    <>
      <Link to="/a/2">Same screen</Link>
      <Link to="/b">Another screen</Link>
      <Link to="/c" state={TAB_RETURN}>
        A tab
      </Link>
      <Link to="/a/1" replace>
        Replace
      </Link>
      <button type="button" onClick={() => void navigate(-1)}>
        Back
      </button>
    </>
  )
}

describe('useNewScreenAtTop', () => {
  const shell = () =>
    render(
      <MemoryRouter initialEntries={['/a/1']} {...ROUTER_OPTIONS}>
        <Shell />
      </MemoryRouter>,
    )

  it('opens another screen at the top on a forward navigation, a replace included', async () => {
    const user = userEvent.setup()
    shell()
    expect(scrollTo).not.toHaveBeenCalled()
    await user.click(screen.getByRole('link', { name: 'Another screen' }))
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
    scrollTo.mockClear()
    await user.click(screen.getByRole('link', { name: 'Replace' }))
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
  })

  // An address typed after the WebUI build's `#` reaches React Router as Back does (#921).
  it('opens a screen typed into the address at the top, and leaves Back to one shown before to its own place', async () => {
    const type = async (hash: string) => {
      const told = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
      await act(async () => {
        location.hash = hash
        await told
      })
    }
    function Typed() {
      useScrollRestoration(true)
      return null
    }
    function App() {
      const location = useLocation()
      useNewScreenAtTop(location.pathname, location)
      return <Typed key={location.pathname} />
    }
    await type('#/')
    onTestFinished(() => history.replaceState(null, '', '/'))
    scrollTo.mockImplementation((_, y: number) => scrolledTo(y))
    render(
      <HashRouter {...ROUTER_OPTIONS}>
        <App />
      </HashRouter>,
    )
    scrolledTo(900)
    await type('#/search')
    expect(window.scrollY).toBe(0)
    history.back()
    await waitFor(() => expect(window.scrollY).toBe(900))
  })

  it('leaves the same screen, Back and a tab’s link to the screen', async () => {
    const user = userEvent.setup()
    // As the screen Back leads to keeps it when it's left.
    sessionStorage.setItem('kinopeer.scroll:default:a', '500')
    render(
      <MemoryRouter initialEntries={['/a/1', '/b']} initialIndex={1} {...ROUTER_OPTIONS}>
        <Shell />
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.click(screen.getByRole('link', { name: 'Same screen' }))
    await user.click(screen.getByRole('link', { name: 'A tab' }))
    expect(scrollTo).not.toHaveBeenCalled()
  })
})
