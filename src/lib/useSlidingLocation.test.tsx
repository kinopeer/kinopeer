import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { BrowserRouter, Link, useLocation, useNavigate } from 'react-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ROUTER_OPTIONS } from './routerOptions'
import { stubScreenSlides } from './stubScreenSlides'
import { useSlidingLocation } from './useSlidingLocation'

function Screens({ enabled = true }: { enabled?: boolean }) {
  const shown = useSlidingLocation(enabled)
  const navigate = useNavigate()
  return (
    <>
      <output>{`${shown.pathname}${shown.search}`}</output>
      <p>{useLocation().pathname}</p>
      <Link to="/title/movie/1">Title</Link>
      <Link to="/title/movie/1/releases">Releases</Link>
      <Link to="/settings">Settings</Link>
      <Link to="?q=dune">Query</Link>
      <button type="button" onClick={() => void navigate(-1)}>
        Back
      </button>
    </>
  )
}

const app = (enabled?: boolean) => (
  <StrictMode>
    <BrowserRouter {...ROUTER_OPTIONS}>
      <Screens enabled={enabled} />
    </BrowserRouter>
  </StrictMode>
)

const openSheet = () => {
  const sheet = document.body.appendChild(document.createElement('dialog'))
  sheet.open = true
  onTestFinished(() => sheet.remove())
  return sheet
}

const open = (name: string) => userEvent.click(screen.getByRole('link', { name }))
const shown = () => screen.getByRole('status').textContent

beforeEach(() => history.replaceState(null, '', '/search'))

describe('useSlidingLocation', () => {
  it('keeps the screen while the browser takes its picture, then shows the next, sliding forward', async () => {
    const { slides, update } = stubScreenSlides()
    render(app())
    await open('Title')
    expect(shown()).toBe('/search')
    expect(slides).toEqual([{ types: ['forward'], skipped: false }])
    await update()
    expect(shown()).toBe('/title/movie/1')
    // The next screen showing is no move of its own.
    expect(slides).toEqual([{ types: ['forward'], skipped: false }])
  })

  it('slides back on the browser’s Back, with the scroll left to the app', async () => {
    const { slides, update, back } = stubScreenSlides()
    render(app())
    await open('Title')
    await update()
    const intercept = await back()
    expect(shown()).toBe('/title/movie/1')
    await update()
    expect(shown()).toBe('/search')
    expect(slides.map(({ types }) => types)).toEqual([['forward'], ['back']])
    expect(intercept).toHaveBeenCalledExactlyOnceWith({ scroll: 'manual', focusReset: 'manual' })
    // `manual` for every move would leave iOS's swipe a blank page to show.
    expect(history.scrollRestoration ?? 'auto').toBe('auto')
  })

  it('shows the screen at once after iOS’s swipe, which has slid it already, and leaves it the browser’s scroll', async () => {
    const { slides, update, back } = stubScreenSlides()
    render(app())
    await open('Title')
    await update()
    const intercept = await back({ byBrowser: true })
    expect(shown()).toBe('/search')
    expect(slides).toHaveLength(1)
    expect(intercept).not.toHaveBeenCalled()
    // The next link isn't a swipe.
    await open('Title')
    expect(slides).toHaveLength(2)
  })

  it('leaves alone a Back the browser says can’t be intercepted, as one to another document', async () => {
    const { update, back } = stubScreenSlides()
    render(app())
    await open('Title')
    await update()
    // Chromium throws at an `intercept` there.
    expect(await back({ canIntercept: false })).not.toHaveBeenCalled()
  })

  it('ends a slide still going when a swipe or a tab changes the screen at once', async () => {
    const { slides, update } = stubScreenSlides()
    render(app())
    await open('Title')
    await update()
    await open('Settings')
    expect(shown()).toBe('/settings')
    expect(slides).toEqual([{ types: ['forward'], skipped: true }])
  })

  it('shows where the person went last when they move again before the first picture is taken', async () => {
    const { slides, update } = stubScreenSlides()
    render(app())
    await open('Title')
    await open('Releases')
    expect(shown()).toBe('/search')
    await update()
    expect(shown()).toBe('/title/movie/1/releases')
    expect(slides).toHaveLength(2)
  })

  it('leaves the screen be for the next slide’s picture when the first’s is skipped', async () => {
    const { update } = stubScreenSlides()
    render(app())
    await open('Title')
    await open('Releases')
    // The browser runs a skipped slide's update too, before it takes the picture for the one after it.
    await update(1)
    expect(shown()).toBe('/search')
    await update()
    expect(shown()).toBe('/title/movie/1/releases')
  })

  it('stays where Back led when it came before the picture for the slide was taken', async () => {
    const { slides, update, back } = stubScreenSlides()
    render(app())
    await open('Title')
    await back()
    await update()
    expect(shown()).toBe('/search')
    // Search was still what showed, so nothing slid back to it.
    expect(slides).toHaveLength(1)
  })

  it('takes a query typed on the screen at once, a slide still going', async () => {
    const { slides, update } = stubScreenSlides()
    render(app())
    await open('Title')
    await update()
    await open('Query')
    expect(shown()).toBe('/title/movie/1?q=dune')
    expect(slides).toEqual([{ types: ['forward'], skipped: false }])
  })

  it.each(['reload', 'push', 'replace'])('leaves a %s to the browser', (type) => {
    const { navigate } = stubScreenSlides()
    render(app())
    expect(navigate(type)).not.toHaveBeenCalled()
  })

  it.each<[string, { enabled?: boolean; reducedMotion?: boolean; without?: () => unknown }]>([
    ['on desktop', { enabled: false }],
    ['with reduced motion', { reducedMotion: true }],
    ['in a browser without view transitions', { without: () => vi.stubGlobal('ViewTransition', undefined) }],
    ['in a browser whose view transitions have no types', { without: () => vi.stubGlobal('ViewTransition', class {}) }],
    ['in a browser without the Navigation API', { without: () => Reflect.deleteProperty(window, 'navigation') }],
  ])('changes the screen at once %s, the scroll left to the browser', async (_, { enabled, reducedMotion, without }) => {
    const { slides, back } = stubScreenSlides({ reducedMotion })
    without?.()
    render(app(enabled))
    await open('Title')
    expect(shown()).toBe('/title/movie/1')
    expect(await back()).not.toHaveBeenCalled()
    expect(shown()).toBe('/search')
    expect(slides).toEqual([])
  })

  it.each<[string, { atFirst: boolean; then: boolean }, string[][]]>([
    ['at once with a sheet open', { atFirst: true, then: true }, []],
    ['at once when a sheet has opened since it began', { atFirst: false, then: true }, []],
    ['sliding when the sheet open as it began has closed', { atFirst: true, then: false }, [['back']]],
  ])('goes Back %s, the scroll left to the app', async (_, { atFirst, then }, types) => {
    const { slides, update, back } = stubScreenSlides()
    const sheet = openSheet()
    sheet.open = false
    // Before the router's own listener, which it adds as it renders.
    const onPopState = () => void (sheet.open = then)
    window.addEventListener('popstate', onPopState)
    onTestFinished(() => window.removeEventListener('popstate', onPopState))
    render(app())
    await open('Title')
    await update()
    slides.length = 0
    sheet.open = atFirst
    expect(await back()).toHaveBeenCalledOnce()
    expect(slides.map((slide) => slide.types)).toEqual(types)
    await update()
    expect(shown()).toBe('/search')
  })

  it('opens a screen at once from an open sheet', async () => {
    const { slides } = stubScreenSlides()
    openSheet()
    render(app())
    await open('Title')
    expect(shown()).toBe('/title/movie/1')
    expect(slides).toEqual([])
  })

  it('stops holding the browser’s scroll once the screens no longer slide', () => {
    const { navigate } = stubScreenSlides()
    const { rerender } = render(app())
    rerender(app(false))
    expect(navigate('traverse')).not.toHaveBeenCalled()
  })
})
