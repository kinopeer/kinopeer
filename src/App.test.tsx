import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BrowserRouter, Link, type To, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from 'vitest'
import * as authApi from './api/auth'
import { SignInRequiredError } from './api/fetchKinopeer'
import * as matchesApi from './api/matches'
import * as prowlarr from './api/prowlarr'
import * as api from './api/qbittorrent'
import * as webui from './api/qbittorrent/webui'
import * as serverSettings from './api/settings'
import { takeTelemetry, telemetryEpoch } from './api/settings/telemetryState'
import { asServerSettings } from './api/settings/webui'
import * as tmdb from './api/tmdb'
import App from './App'
import { stubDesktop } from './lib/stubDesktop'
import { ROUTER_OPTIONS } from './lib/routerOptions'
import { stubOnScreen } from './lib/stubOnScreen'
import { stubScreenSlides } from './lib/stubScreenSlides'
import { forgetTabPlaces } from './lib/tabPlaces'
import { markReloadedFor } from './pwa/updates'
import { LAST_START_KEY } from './session/lastStart'
import { resetServerMatches } from './torrents/serverMatches'
import { getSettings, initSettingsSync, resetSettings, SETTINGS_STORAGE_KEY } from './settings/settings'
import { captureUsage } from './telemetry/usage'
import { startWebuiHeartbeat } from './telemetry/webuiHeartbeat'
import { mainData, torrent } from './test/fixtures'
import { held } from './test/held'
import { NO_INCOMING, waitedForIncoming } from './test/noIncoming'
import { findToastOnPage, renderWithRouter, saying, Where, where } from './test/render'
import { recheckAfterDeletion } from './torrents/recheckAfterDeletion'

vi.mock('./api/qbittorrent', async (importOriginal) => {
  const actual = await importOriginal<typeof api>()
  return {
    ...actual,
    getAppVersion: vi.fn(),
    getCategories: vi.fn(),
    getMainData: vi.fn(),
    getTorrentFiles: vi.fn(),
    deleteTorrents: vi.fn(),
    getSaveLocations: vi.fn(),
    setTorrentLocation: vi.fn(),
    toggleSpeedLimitsMode: vi.fn(),
    stopTorrents: vi.fn(),
  }
})

vi.mock('./api/qbittorrent/webui', () => ({ logIn: vi.fn(), getWebuiUsername: vi.fn() }))

vi.mock('./api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof authApi>()),
  setUpPassword: vi.fn(),
  signIn: vi.fn(),
}))

vi.mock('./api/matches', async (importOriginal) => ({
  ...(await importOriginal<typeof matchesApi>()),
  getMatches: vi.fn(),
  saveMatches: vi.fn(),
}))

vi.mock('./api/prowlarr', async (importOriginal) => ({
  ...(await importOriginal<typeof prowlarr>()),
  searchReleases: vi.fn(),
}))

vi.mock('./api/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof serverSettings>()
  return { ...actual, getServerSettings: vi.fn(), saveTmdbKey: vi.fn(), saveProwlarrKey: vi.fn(), saveQbittorrentLogin: vi.fn(), setQbittorrentPassword: vi.fn() }
})

vi.mock('./telemetry/usage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./telemetry/usage')>()),
  // Taken, as with usage statistics on: a pageview that isn't is captured again.
  captureUsage: vi.fn(() => true),
}))

vi.mock('./telemetry/webuiHeartbeat', () => ({ startWebuiHeartbeat: vi.fn(() => () => {}) }))

vi.mock('./api/tmdb', async (importOriginal) => {
  const actual = await importOriginal<typeof tmdb>()
  return { ...actual, discoverTitles: vi.fn(), getMovie: vi.fn() }
})

function renderApp(path: string | (Exclude<To, string> & { state?: unknown }) = '/') {
  return renderWithRouter(
    <>
      <App />
      <Where />
    </>,
    [path],
  )
}

const getAppVersion = vi.mocked(api.getAppVersion)
const getMainData = vi.mocked(api.getMainData)

beforeEach(() => {
  vi.resetAllMocks()
  // What the last test's app kept as it unmounted, after the clearing below: that it ended connected (#906).
  localStorage.clear()
  // Scroll positions kept by history entry, which every test's router calls "default".
  sessionStorage.clear()
  forgetTabPlaces()
  getAppVersion.mockResolvedValue('5.2.4')
  vi.mocked(api.getCategories).mockResolvedValue([])
  getMainData.mockResolvedValue({ rid: 1, full_update: true, torrents: {}, server_state: {} })
  const empty = { titles: [], page: 1, totalPages: 1 }
  vi.mocked(tmdb.discoverTitles).mockResolvedValue(empty)
  vi.mocked(matchesApi.getMatches).mockResolvedValue({})
  vi.mocked(matchesApi.saveMatches).mockImplementation(async (changes) => changes as matchesApi.Matches)
  vi.mocked(api.getTorrentFiles).mockResolvedValue([])
  vi.mocked(api.deleteTorrents).mockResolvedValue()
  // The offer of a permanent password asks for it where no login was typed here; another than the tests type.
  vi.mocked(webui.getWebuiUsername).mockResolvedValue('kino')
  vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ tmdb: { configured: true, source: 'saved', fallback: null }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null })
})

afterEach(() => {
  localStorage.clear()
  // The preferences' copy in memory too, such as an answered offer of a permanent password.
  resetSettings()
})

const duneDetails = {
  id: 693134,
  title: 'Dune: Part Two',
  original_title: 'Dune: Part Two',
  release_date: '2024-02-27',
  poster_path: null,
  genres: [],
} as unknown as tmdb.MovieDetails

describe('App', () => {
  it('goes straight in when qBittorrent needs no login', async () => {
    renderApp()
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('says qBittorrent is too old in place of the app, and goes in once it’s updated (#359)', async () => {
    getAppVersion.mockResolvedValue('4.5.5')
    renderApp()
    expect(await screen.findByRole('heading', { name: 'qBittorrent 4.5.5 is too old' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Downloads' })).not.toBeInTheDocument()
    expect(getMainData).not.toHaveBeenCalled()

    getAppVersion.mockResolvedValue('4.6.7')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('checks the session again when Settings saves qBittorrent’s address, so an old qBittorrent there is said to be too old', async () => {
    const fromApp: serverSettings.ServerSettings = {
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'saved', address: { source: 'saved', url: 'http://192.168.1.10:8080' } },
      downloads: null,
      auth: { enabled: true, source: 'saved' },
    }
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp)
    vi.mocked(serverSettings.saveQbittorrentLogin).mockResolvedValue(fromApp)
    renderApp('/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Change qBittorrent address and login' }))
    getAppVersion.mockResolvedValue('4.5.5')
    await userEvent.click(within(screen.getByRole('dialog', { name: 'qBittorrent connection' })).getByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('heading', { name: 'qBittorrent 4.5.5 is too old' })).toBeInTheDocument()
  })

  it('asks the server’s settings and qBittorrent’s version once for the page, Settings opened at its start included (#382)', async () => {
    // A page whose download defaults haven't been loaded yet.
    resetSettings()
    renderApp('/settings')
    const connections = await screen.findByRole('region', { name: 'Connections' })
    // qBittorrent's row, which Settings shows from the session check's answer.
    expect((await within(connections).findAllByRole('status', { name: saying('Connected') }))[0]).toBeInTheDocument()
    await act(async () => {})
    expect(serverSettings.getServerSettings).toHaveBeenCalledTimes(1)
    expect(getAppVersion).toHaveBeenCalledTimes(1)
  })

  it('says the app was updated after reloading for a new version', async () => {
    markReloadedFor(__APP_VERSION__)
    renderApp()
    expect(await findToastOnPage(`Kinopeer updated to ${__APP_VERSION__}`)).toBeInTheDocument()
  })

  it('says nothing of an update on an ordinary start', async () => {
    renderApp()
    await userEvent.click(await screen.findByRole('link', { name: 'Settings' }))
    // qBittorrent's version, from Settings' check: an answer well after the start, while a toast from it would still show.
    await screen.findByText('5.2.4')
    expect(screen.queryByRole('status', { name: saying(/Kinopeer updated/) })).not.toBeInTheDocument()
  })

  it('navigates between tabs', async () => {
    renderApp()
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(within(nav).getByRole('link', { name: 'Downloads' })).toHaveAttribute('aria-current', 'page')

    await userEvent.click(within(nav).getByRole('link', { name: 'Search' }))
    expect(screen.getByRole('heading', { name: 'Search', level: 1 })).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Search' })).toHaveAttribute('aria-current', 'page')

    await userEvent.click(within(nav).getByRole('link', { name: 'Settings' }))
    expect(await screen.findByText('5.2.4')).toBeInTheDocument()
  })

  it('marks Settings in the tab bar when the server found a newer version, from the settings asked at the start (#715)', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
      ...(await serverSettings.getServerSettings()),
      updates: { check: { on: true, source: null }, install: 'docker', available: '9.0.0' },
    })
    vi.mocked(serverSettings.getServerSettings).mockClear()
    renderApp()
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    expect(await within(nav).findByRole('link', { name: 'Settings, a new version is available' })).toBeInTheDocument()
    // Only Settings: the version is said there.
    expect(within(nav).getByRole('link', { name: 'Downloads' })).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Search' })).toBeInTheDocument()
    await userEvent.click(within(nav).getByRole('link', { name: 'Settings, a new version is available' }))
    expect(await screen.findByText('Version 9.0.0 is available')).toBeInTheDocument()
    expect(serverSettings.getServerSettings).toHaveBeenCalledTimes(1)
  })

  describe('no peer connecting to qBittorrent (#799)', () => {
    let page: ReturnType<typeof stubOnScreen>

    beforeEach(async () => {
      page = stubOnScreen()
      waitedForIncoming()
      getMainData.mockResolvedValue({ rid: 1, full_update: true, torrents: {}, server_state: NO_INCOMING })
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ ...(await serverSettings.getServerSettings()), incoming: { hidden: false, publishedPort: null } })
    })

    it('marks Settings from Downloads’ poll until its card was on the screen', async () => {
      renderApp()
      const nav = await screen.findByRole('navigation', { name: 'Main' })
      await userEvent.click(await within(nav).findByRole('link', { name: 'Settings, qBittorrent has no incoming connections' }))
      const help = await screen.findByRole('button', { name: 'What to do' })
      page.show(help, 1)
      expect(within(nav).getByRole('link', { name: 'Settings' })).toBeInTheDocument()
      expect(help).toBeInTheDocument()
    })

    it('says it beside a new version, which stays once the card was seen', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
        ...(await serverSettings.getServerSettings()),
        updates: { check: { on: true, source: null }, install: 'docker', available: '9.0.0' },
      })
      renderApp()
      const nav = await screen.findByRole('navigation', { name: 'Main' })
      await userEvent.click(await within(nav).findByRole('link', { name: 'Settings, qBittorrent has no incoming connections, a new version is available' }))
      page.show(await screen.findByRole('button', { name: 'What to do' }), 1)
      expect(within(nav).getByRole('link', { name: 'Settings, a new version is available' })).toBeInTheDocument()
    })

    it('marks Settings in the desktop’s sidebar', async () => {
      stubDesktop()
      renderApp()
      const nav = await screen.findByRole('navigation', { name: 'Main' })
      expect(nav.closest('.ks-side')).not.toBeNull()
      expect(await within(nav).findByRole('link', { name: 'Settings, qBittorrent has no incoming connections' })).toBeInTheDocument()
    })
  })

  it('leaves Settings unmarked without a newer version', async () => {
    renderApp()
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    await act(async () => {})
    expect(within(nav).getByRole('link', { name: 'Settings' })).toBeInTheDocument()
  })

  it('puts the selection’s actions in place of the tab bar while selecting downloads', async () => {
    getMainData.mockResolvedValue({
      rid: 1,
      full_update: true,
      torrents: { dune: { name: 'Dune.2021.1080p', state: 'downloading', progress: 0.5, size: 1e9, priority: 1 } },
      server_state: {},
    })
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
    expect(screen.getByRole('toolbar', { name: '0 selected' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
  })

  describe('on desktop', () => {
    beforeEach(() => {
      stubDesktop()
    })

    it('navigates from the sidebar in place of the tab bar', async () => {
      renderApp()
      const nav = await screen.findByRole('navigation', { name: 'Main' })
      // Both are the "Main" navigation with the same links: the root class is what lays one out as the
      // sidebar and the other as the tab bar, and nothing else tells them apart.
      expect(nav.closest('.ks-side')).not.toBeNull()
      expect(document.querySelector('.ks-tabbar')).toBeNull()

      await userEvent.click(within(nav).getByRole('link', { name: 'Search' }))
      expect(screen.getByRole('heading', { name: 'Search', level: 1 })).toBeInTheDocument()
      expect(within(nav).getByRole('link', { name: 'Search' })).toHaveAttribute('aria-current', 'page')
    })

    it('puts the cursor in Search’s field on Ctrl+K, and leaves the keys to the browser on a phone (#909)', async () => {
      const setDesktop = stubDesktop()
      renderApp()
      await screen.findByRole('navigation', { name: 'Main' })
      act(() => setDesktop(false))
      expect(fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true })).toBe(true)
      expect(screen.queryByRole('heading', { name: 'Search', level: 1 })).not.toBeInTheDocument()

      act(() => setDesktop(true))
      fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true })
      expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveFocus()
    })

    it('marks Settings in the sidebar when the server found a newer version (#715)', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
        ...(await serverSettings.getServerSettings()),
        updates: { check: { on: true, source: null }, install: 'compose', available: '9.0.0' },
      })
      renderApp()
      const nav = await screen.findByRole('navigation', { name: 'Main' })
      expect(nav.closest('.ks-side')).not.toBeNull()
      expect(await within(nav).findByRole('link', { name: 'Settings, a new version is available' })).toBeInTheDocument()
    })

    it('says in the sidebar when Kinopeer itself stops answering the poll', async () => {
      getMainData.mockRejectedValue(new TypeError('Failed to fetch'))
      renderApp()
      const sidebarStatus = await screen.findByRole('region', { name: 'qBittorrent' })
      expect(await within(sidebarStatus).findAllByText('Kinopeer isn’t answering')).toHaveLength(2)
    })

    it('keeps the sidebar while selecting downloads', async () => {
      getMainData.mockResolvedValue({
        rid: 1,
        full_update: true,
        torrents: { dune: { name: 'Dune.2021.1080p', state: 'downloading', progress: 0.5, size: 1e9, priority: 1 } },
        server_state: {},
      })
      renderApp()
      await userEvent.click(await screen.findByRole('button', { name: 'Select' }))
      expect(screen.getByRole('toolbar', { name: '0 selected' })).toBeInTheDocument()
      expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    })

    it('counts the downloads and shows qBittorrent in the sidebar, under a drawer too', async () => {
      getMainData.mockResolvedValue({
        rid: 1,
        full_update: true,
        torrents: {
          dune: { name: 'Dune.2021.1080p', state: 'downloading', progress: 0.5, size: 1e9, priority: 1, ratio: 0 },
          alien: { name: 'Alien.1979.1080p', state: 'stoppedDL', progress: 0.2, size: 1e9, priority: 2 },
        },
        server_state: { dl_info_speed: 4_300_000, up_info_speed: 0, free_space_on_disk: 1e12 },
      })
      renderApp('/torrent/dune')
      await screen.findByRole('dialog', { name: 'Dune.2021.1080p' })
      const nav = screen.getByRole('navigation', { name: 'Main' })
      expect(within(nav).getByRole('link', { name: /^Downloads.*1 downloading$/ })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'qBittorrent' })).toHaveTextContent('qBittorrent 5.2.4')
      // The poll's ring, in the card and in the rail, which names the connection in its tooltip.
      const sidebarStatus = screen.getByRole('region', { name: 'qBittorrent' })
      expect(within(sidebarStatus).getAllByRole('img', { name: /^Updated at / })).toHaveLength(2)
      expect(within(sidebarStatus).getByTitle(/^qBittorrent 5\.2\.4 · Updated at /)).toBeInTheDocument()
    })

    // A trailing slash is the same route to React Router, so it has to be the same screen too.
    it.each(['/title/movie/693134', '/title/movie/693134/'])(
      'keeps the title page at %s mounted when Find releases opens its releases',
      async (path) => {
        vi.mocked(tmdb.getMovie).mockResolvedValue(duneDetails)
        vi.mocked(prowlarr.searchReleases).mockResolvedValue([])
        renderApp(path)
        const heading = await screen.findByRole('heading', { name: 'Dune: Part Two', level: 1 })
        await userEvent.click(screen.getByRole('button', { name: 'Find releases' }))
        expect(where()).toBe('/title/movie/693134/releases')
        await screen.findByRole('region', { name: 'Releases' })
        // The same heading element: a remounted page would have put a new one in its place.
        expect(heading).toBeInTheDocument()
      },
    )

    it('keeps Downloads mounted, and where it was scrolled, when a torrent opens in the drawer over it', async () => {
      const torrent = { name: 'Dune.Part.Two.2024.2160p.WEB-DL', state: 'downloading', progress: 0.5, size: 1e9, priority: 1, ratio: 0 } as const
      getMainData.mockResolvedValue({ rid: 1, full_update: true, torrents: { dune: torrent }, server_state: {} })
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
      renderApp('/')
      const heading = await screen.findByRole('heading', { name: 'Downloads', level: 1 })
      await userEvent.click(await screen.findByRole('link', { name: /Dune\.Part\.Two/ }))
      expect(await screen.findByRole('dialog', { name: 'Dune.Part.Two.2024.2160p.WEB-DL' })).toBeInTheDocument()
      expect(where()).toBe('/torrent/dune')
      // The same heading element: a remounted screen would have put a new one in its place.
      expect(heading).toBeInTheDocument()
      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('clears a crashed screen when the sidebar opens another', async () => {
      // React and the error boundary log the crash; keep the test output clean.
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(tmdb.getMovie).mockResolvedValue({ ...duneDetails, genres: null } as unknown as tmdb.MovieDetails)
      renderApp('/title/movie/693134')
      expect(await screen.findByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument()

      await userEvent.click(within(screen.getByRole('navigation')).getByRole('link', { name: 'Settings' }))
      expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Something went wrong' })).not.toBeInTheDocument()
    })

    it('clears a crashed title page when another title opens', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(tmdb.getMovie).mockImplementation(async (id) =>
        id === 693134
          ? ({ ...duneDetails, genres: null } as unknown as tmdb.MovieDetails)
          : ({ ...duneDetails, id, title: 'Arrival' } as tmdb.MovieDetails),
      )
      // An address change from outside the crashed screen, as typing a URL or going Back would be.
      renderWithRouter(
        <>
          <App />
          <Link to="/title/movie/329865">Another title</Link>
        </>,
        ['/title/movie/693134'],
      )
      expect(await screen.findByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument()

      await userEvent.click(screen.getByRole('link', { name: 'Another title' }))
      expect(await screen.findByRole('heading', { name: 'Arrival', level: 1 })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Something went wrong' })).not.toBeInTheDocument()
    })

    it('switches the alternative speed limits from the sidebar, and says when that fails', async () => {
      getMainData.mockResolvedValue({ rid: 1, full_update: true, torrents: {}, server_state: { use_alt_speed_limits: false } })
      vi.mocked(api.toggleSpeedLimitsMode).mockRejectedValue(new TypeError('Failed to fetch'))
      renderApp('/')
      const status = await screen.findByRole('region', { name: 'qBittorrent' })
      await userEvent.click(await within(status).findByRole('button', { name: 'Alt. speed limits' }))
      expect(api.toggleSpeedLimitsMode).toHaveBeenCalled()
      expect(await screen.findByRole('status', { name: saying('Couldn’t switch the speed limits. Try again.') })).toBeInTheDocument()
    })

    it('shows the free space in the sidebar as unknown when qBittorrent reports 0, which means it can’t tell', async () => {
      getMainData.mockResolvedValue({
        rid: 1,
        full_update: true,
        torrents: {},
        server_state: { dl_info_speed: 4_300_000, up_info_speed: 0, free_space_on_disk: 0 },
      })
      renderApp('/settings')
      const card = await screen.findByRole('region', { name: 'qBittorrent' })
      await waitFor(() => expect(card).toHaveTextContent('4.3 MB/s'))
      // Its place kept, as before the first poll, not a disk with nothing free.
      expect(within(card).getByText('— free')).toBeInTheDocument()
    })

    describe('a torrent opened from the title page', () => {
      const dune = {
        name: 'Dune.Part.Two.2024.2160p.WEB-DL',
        state: 'downloading',
        progress: 0.5,
        size: 1e9,
        priority: 1,
        ratio: 0,
        tags: 'tmdb:movie:693134',
      } as const

      beforeEach(() => {
        getMainData.mockResolvedValue({ rid: 1, full_update: true, torrents: { dune }, server_state: {} })
        vi.mocked(tmdb.getMovie).mockResolvedValue(duneDetails)
      })

      /** The title page, then the drawer opened from its "In downloads" card. */
      async function openFromTitle() {
        renderApp('/title/movie/693134')
        const block = await screen.findByRole('region', { name: 'In downloads' })
        const card = within(block).getByRole('link', { name: /Dune\.Part\.Two/ })
        await userEvent.click(card)
        const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
        return { card, drawer }
      }

      it('opens the drawer over the title page and goes back to it on Escape', async () => {
        const { card, drawer } = await openFromTitle()
        expect(where()).toBe('/torrent/dune')
        expect(screen.getByRole('heading', { name: 'Dune: Part Two', level: 1 })).toBeInTheDocument()
        expect(screen.queryByRole('heading', { name: 'Downloads' })).not.toBeInTheDocument()
        const nav = screen.getByRole('navigation', { name: 'Main' })
        // is-on is what highlights the page behind the drawer; aria-current follows the URL, so it
        // can't name that page.
        expect(within(nav).getByRole('link', { name: /^Downloads/ })).not.toHaveClass('is-on')

        fireEvent(drawer, new Event('cancel', { cancelable: true }))
        expect(await screen.findByText('/title/movie/693134')).toBeInTheDocument()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        // The same card, so the page stayed mounted under the drawer.
        expect(card).toHaveFocus()
      })

      it('counts the title page under a restored drawer as opened, not again once the drawer gives way to it', async () => {
        const background = { pathname: '/title/movie/693134', search: '', hash: '', state: null, key: 'title' }
        renderApp({ pathname: '/torrent/dune', state: { background } })
        await userEvent.click(await screen.findByRole('button', { name: 'Close' }))
        expect(where()).toBe('/title/movie/693134')
        const opens = vi.mocked(captureUsage).mock.calls.filter(([event]) => event === 'title_opened')
        expect(opens).toEqual([['title_opened', { type: 'movie', from: 'direct' }]])
      })

      it('counts the title page under a drawer no second time as the window crosses the breakpoint and back', async () => {
        const resize = stubDesktop()
        await openFromTitle()
        act(() => resize(false))
        act(() => resize(true))
        const opens = vi.mocked(captureUsage).mock.calls.filter(([event]) => event === 'title_opened')
        expect(opens).toEqual([['title_opened', { type: 'movie', from: 'direct' }]])
      })

      /** The drawer restored over another title's page, then its match's page opened from its More menu. */
      async function openMatchFromDrawer() {
        const background = { pathname: '/title/movie/438631', search: '', hash: '', state: null, key: 'title' }
        renderApp({ pathname: '/torrent/dune', state: { background } })
        const drawer = await screen.findByRole('dialog', { name: 'Dune: Part Two' })
        await userEvent.click(within(drawer).getByRole('button', { name: 'More actions: Dune: Part Two' }))
        await userEvent.click(within(drawer).getByRole('menuitem', { name: 'Movie page' }))
        expect(where()).toBe('/title/movie/693134')
      }

      it("counts a title opened from a torrent's drawer over another title as opened from Downloads (round 1)", async () => {
        await openMatchFromDrawer()
        const opens = vi.mocked(captureUsage).mock.calls.filter(([event]) => event === 'title_opened')
        expect(opens).toEqual([
          ['title_opened', { type: 'movie', from: 'direct' }],
          ['title_opened', { type: 'movie', from: 'downloads' }],
        ])
      })

      it('counts no title opened on Back to the drawer over the title before (round 1)', async () => {
        await openMatchFromDrawer()
        await userEvent.click(await screen.findByRole('button', { name: 'Back' }))
        expect(await screen.findByRole('dialog', { name: 'Dune: Part Two' })).toBeInTheDocument()
        const opens = vi.mocked(captureUsage).mock.calls.filter(([event]) => event === 'title_opened')
        expect(opens).toHaveLength(2)
      })

      it('closes the drawer for the page of the title it is over', async () => {
        const { drawer } = await openFromTitle()
        await userEvent.click(within(drawer).getByRole('button', { name: 'More actions: Dune: Part Two' }))
        await userEvent.click(within(drawer).getByRole('menuitem', { name: 'Movie page' }))
        expect(where()).toBe('/title/movie/693134')
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })

      it('stays on the title page after deleting, without the torrent', async () => {
        const { drawer } = await openFromTitle()
        getMainData.mockResolvedValue({ rid: 2, full_update: true, torrents: {}, server_state: {} })
        await userEvent.click(within(drawer).getByRole('button', { name: 'Delete' }))
        const confirm = screen.getByRole('alertdialog', { name: 'Delete torrent?' })
        await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
        expect(api.deleteTorrents).toHaveBeenCalledWith(['dune'], false)
        expect(await screen.findByText('/title/movie/693134')).toBeInTheDocument()
        expect(await findToastOnPage('Torrent deleted')).toBeInTheDocument()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'In downloads' })).not.toBeInTheDocument())
      })

      it('puts the title page in place of a restored drawer with nothing to go back to', async () => {
        const background = { pathname: '/title/movie/693134', search: '', hash: '', state: null, key: 'title' }
        renderApp({ pathname: '/torrent/dune', state: { background } })
        await userEvent.click(await screen.findByRole('button', { name: 'Close' }))
        expect(where()).toBe('/title/movie/693134')
        expect(screen.getByRole('heading', { name: 'Dune: Part Two', level: 1 })).toBeInTheDocument()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })
    })

    it('switches to the tab bar when the window gets narrow', async () => {
      const resize = stubDesktop()
      renderApp()
      const nav = await screen.findByRole('navigation', { name: 'Main' })
      expect(nav.closest('.ks-side')).not.toBeNull()

      act(() => resize(false))
      // The root class tells the tab bar from the sidebar, as above.
      expect(screen.getByRole('navigation', { name: 'Main' })).toHaveClass('ks-tabbar')
    })
  })

  it('shows a torrent as a screen of its own on a phone', async () => {
    getMainData.mockResolvedValue({
      rid: 1,
      full_update: true,
      torrents: { dune: { name: 'Dune.2021.1080p', state: 'downloading', progress: 0.5, size: 1e9, priority: 1, ratio: 0 } },
      server_state: {},
    })
    renderApp('/torrent/dune')
    expect(await screen.findByRole('heading', { name: 'Dune.2021.1080p', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Downloads' })).not.toBeInTheDocument()
  })

  it('opens a torrent from a title page as a screen of its own on a phone, not over the page', async () => {
    getMainData.mockResolvedValue({
      rid: 1,
      full_update: true,
      torrents: { dune: { name: 'Dune.2021.1080p', state: 'downloading', progress: 0.5, size: 1e9, priority: 1, ratio: 0 } },
      server_state: {},
    })
    vi.mocked(tmdb.getMovie).mockResolvedValue(duneDetails)
    // As the title page's "In downloads" card links to it, on a phone too.
    renderApp({ pathname: '/torrent/dune', state: { background: { pathname: '/title/movie/693134', search: '', hash: '', state: null, key: 'title' } } })
    expect(await screen.findByRole('heading', { name: 'Dune.2021.1080p', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Dune: Part Two' })).not.toBeInTheDocument()
  })

  it('counts no second title opened in usage statistics on Back from its torrent’s screen on a phone', async () => {
    const dune = { name: 'Dune.Part.Two.2024.2160p.WEB-DL', state: 'downloading', progress: 0.5, size: 1e9, priority: 1, ratio: 0, tags: 'tmdb:movie:693134' } as const
    getMainData.mockResolvedValue({ rid: 1, full_update: true, torrents: { dune }, server_state: {} })
    vi.mocked(tmdb.getMovie).mockResolvedValue(duneDetails)
    renderApp('/title/movie/693134')
    const block = await screen.findByRole('region', { name: 'In downloads' })
    await userEvent.click(within(block).getByRole('link', { name: /Dune\.Part\.Two/ }))
    expect(await screen.findByRole('button', { name: 'More actions: Dune: Part Two' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('heading', { name: 'Dune: Part Two', level: 1 })).toBeInTheDocument()
    const opens = vi.mocked(captureUsage).mock.calls.filter(([event]) => event === 'title_opened')
    expect(opens).toEqual([['title_opened', { type: 'movie', from: 'direct' }]])
  })

  it('brings back each visit’s own filter and place, with no selection, on Back straight from one Downloads to another on a phone', async () => {
    /** The browser's own buttons, and Downloads in the torrent's place, as deleting it on its screen leaves it. */
    function History() {
      const navigate = useNavigate()
      return (
        <>
          <button onClick={() => void navigate(-1)}>History back</button>
          <button onClick={() => void navigate(1)}>History forward</button>
          <button onClick={() => void navigate('/', { replace: true })}>Deleted</button>
        </>
      )
    }
    getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p', state: 'downloading' }), torrent('andor', { name: 'Andor.S02', state: 'uploading' })]))
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const scrolledTo = (y: number) => Object.defineProperty(window, 'scrollY', { value: y, configurable: true })
    onTestFinished(() => void scrolledTo(0))
    renderWithRouter(
      <>
        <App />
        <History />
      </>,
      ['/'],
    )
    const seeding = () => screen.getByRole('button', { name: /^Seeding/ })
    await userEvent.click(await screen.findByRole('button', { name: /^Seeding/ }))
    await userEvent.click(screen.getByRole('link', { name: /Andor/ }))
    await userEvent.click(screen.getByText('Deleted'))
    expect(await screen.findByRole('link', { name: /Dune/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Select' }))
    scrolledTo(900)

    await userEvent.click(screen.getByText('History back'))
    expect(seeding()).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('link', { name: /Dune/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    scrolledTo(0)

    await userEvent.click(screen.getByText('History forward'))
    expect(seeding()).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('link', { name: /Dune/ })).toBeInTheDocument()
    expect(scrollTo).toHaveBeenLastCalledWith(0, 900)
  })

  it('keeps Downloads open on a phone as a sheet opens over it and its own tab is pressed', async () => {
    getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p' }), torrent('andor', { name: 'Andor.S02' })]))
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Filter by name' }))
    const field = screen.getByRole('searchbox', { name: 'Filter by name' })
    await userEvent.type(field, 'dune')
    await userEvent.click(screen.getByRole('button', { name: /^Sort: / }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Sort & filter' })).getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('link', { name: 'Downloads' }))
    // The same field, not one of a screen opened anew.
    expect(screen.getByRole('searchbox', { name: 'Filter by name' })).toBe(field)
    expect(field).toHaveValue('dune')
    expect(screen.queryByRole('link', { name: /Andor/ })).not.toBeInTheDocument()
  })

  it('says an added release once on a phone, and stays as it’s then filtered', async () => {
    getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p' }), torrent('andor', { name: 'Andor.S02' })]))
    renderApp({ pathname: '/', state: { added: 'Dune' } })
    expect(await screen.findAllByRole('status', { name: saying('“Dune” added to downloads') })).toHaveLength(1)
    expect(getMainData).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: 'Filter by name' }))
    const field = screen.getByRole('searchbox', { name: 'Filter by name' })
    await userEvent.type(field, 'dune')
    expect(field).toBeInTheDocument()
    expect(field).toHaveFocus()
    expect(screen.queryByRole('link', { name: /Andor/ })).not.toBeInTheDocument()
  })

  describe('a phone’s screens sliding (#902)', () => {
    /** The app at `path` in the browser's own history, which the slide's direction comes from. */
    function renderInBrowser(path: string, state: unknown = null) {
      history.replaceState({ usr: state, key: 'start', idx: 0 }, '', path)
      onTestFinished(() => history.replaceState(null, '', '/'))
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation((...args: unknown[]) => scrolledTo(args[1] as number))
      onTestFinished(() => scrolledTo(0))
      render(
        <BrowserRouter {...ROUTER_OPTIONS}>
          <App />
        </BrowserRouter>,
      )
      return scrollTo
    }
    const scrolledTo = (y: number) => void Object.defineProperty(window, 'scrollY', { value: y, configurable: true })

    it('keeps Downloads where it is until its picture is taken, opens the torrent at the top, and on Back brings the list to its place', async () => {
      const { slides, update } = stubScreenSlides()
      getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p' })]))
      renderInBrowser('/')
      const link = await screen.findByRole('link', { name: /Dune\.2021/ })
      scrolledTo(900)
      await userEvent.click(link)
      // The list is what the browser takes a picture of, so it's still there, and still at its place.
      expect(link).toBeInTheDocument()
      expect(window.scrollY).toBe(900)
      await update()
      expect(await screen.findByRole('heading', { name: 'Dune.2021.1080p', level: 1 })).toBeInTheDocument()
      expect(window.scrollY).toBe(0)
      scrolledTo(300)

      await userEvent.click(screen.getByRole('button', { name: 'Back' }))
      await waitFor(() => expect(slides).toHaveLength(2))
      expect(window.scrollY).toBe(300)
      await update()
      // The next picture is of the list where it was, with no frame of it at the top.
      expect(window.scrollY).toBe(900)
      expect(screen.getByRole('link', { name: /Dune\.2021/ })).toBeInTheDocument()
      expect(slides.map(({ types }) => types)).toEqual([['forward'], ['back']])
    })

    it.each([
      ['a title’s', '/title/movie/693134', () => vi.mocked(tmdb.getMovie), duneDetails],
      ['its releases’', '/title/movie/693134/releases', () => vi.mocked(prowlarr.searchReleases), []],
      ['a torrent’s', '/torrent/dune', () => getMainData, mainData([torrent('dune', { name: 'Dune.2021.1080p' })])],
    ])('brings %s screen back to its place at once, and again once it has what it shows, not before', async (_, path, request, answer) => {
      stubScreenSlides()
      vi.mocked(tmdb.getMovie).mockResolvedValue(duneDetails)
      const asked = held<unknown>()
      const ask = request() as Mock
      ask.mockReturnValue(asked.promise)
      sessionStorage.setItem(`kinopeer.scroll:start:${path}`, '450')
      const scrollTo = renderInBrowser(path)
      expect((await screen.findAllByRole('button', { name: 'Back' })).length).toBeGreaterThan(0)
      await waitFor(() => expect(ask).toHaveBeenCalled())
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 450)
      scrollTo.mockClear()
      await act(async () => asked.resolve(answer))
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 450)
    })

    it.each([
      ['a title’s', '/title/movie/693134'],
      ['its releases’', '/title/movie/693134/releases'],
    ])('brings %s screen back to its place when TMDB fails, too', async (_, path) => {
      stubScreenSlides()
      const asked = held<never>()
      vi.mocked(tmdb.getMovie).mockReturnValue(asked.promise)
      sessionStorage.setItem(`kinopeer.scroll:start:${path}`, '450')
      const scrollTo = renderInBrowser(path)
      await waitFor(() => expect(tmdb.getMovie).toHaveBeenCalled())
      scrollTo.mockClear()
      await act(async () => asked.reject(new tmdb.TmdbError('TMDB responded 502', 502)))
      await screen.findByRole('button', { name: 'Try again' })
      expect(scrollTo).toHaveBeenCalledWith(0, 450)
    })

    it('gives the layout across the breakpoint its own place, not the other one’s: a torrent’s screen and Downloads under its drawer', async () => {
      const resize = stubDesktop(false)
      stubScreenSlides()
      getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p' })]))
      renderInBrowser('/torrent/dune')
      await screen.findByRole('heading', { name: 'Dune.2021.1080p', level: 1 })
      scrolledTo(300)
      act(() => resize(true))
      expect(await screen.findByRole('dialog', { name: 'Dune.2021.1080p' })).toBeInTheDocument()
      expect(window.scrollY).toBe(0)
      scrolledTo(900)
      act(() => resize(false))
      expect(window.scrollY).toBe(300)
    })

    it('gives the layout across the breakpoint its own place, not the other one’s: a title’s page and its releases’ screen', async () => {
      const resize = stubDesktop()
      stubScreenSlides()
      vi.mocked(tmdb.getMovie).mockResolvedValue(duneDetails)
      renderInBrowser('/title/movie/693134/releases')
      await screen.findByRole('heading', { name: 'Dune: Part Two', level: 1 })
      scrolledTo(1100)
      act(() => resize(false))
      expect(window.scrollY).toBe(0)
    })

    // A torrent's and Downloads' above go to the top or their own place; the title's page has a jump to make.
    it.each([
      ['by their address', '/title/movie/693134/releases'],
      ['from the title', '/title/movie/693134'],
    ])('shows a title’s releases opened %s, not the page’s top, as a phone turns into the desktop’s width', async (_, path) => {
      const resize = stubDesktop(false)
      const { update } = stubScreenSlides()
      vi.mocked(tmdb.getMovie).mockResolvedValue(duneDetails)
      Element.prototype.scrollIntoView = () => scrolledTo(1100)
      onTestFinished(() => void Reflect.deleteProperty(Element.prototype, 'scrollIntoView'))
      renderInBrowser(path)
      await screen.findByRole('heading', { level: 1 })
      if (!path.endsWith('releases')) {
        await userEvent.click(await screen.findByRole('button', { name: 'Find releases' }))
        await update()
      }
      scrolledTo(0)
      act(() => resize(true))
      expect(window.scrollY).toBe(1100)
    })

    it('counts the title opened as the address changes, not once its slide starts', async () => {
      const { update } = stubScreenSlides()
      vi.mocked(tmdb.getMovie).mockResolvedValue(duneDetails)
      vi.mocked(tmdb.discoverTitles).mockResolvedValue({ titles: [{ id: 693134, type: 'movie', title: 'Dune: Part Two', originalTitle: 'Dune: Part Two', year: 2024, posterPath: null, overview: '', backdropPath: null, rating: 0 }], page: 1, totalPages: 1 })
      renderInBrowser('/search')
      await userEvent.click((await screen.findAllByRole('link', { name: /Dune: Part Two/ }))[0]!)
      expect(captureUsage).toHaveBeenCalledWith('title_opened', { type: 'movie', from: 'browse' })
      await update()
    })

    it('counts no title opened again as a torrent’s screen slides in over its page', async () => {
      const { slides, update } = stubScreenSlides()
      const dune = torrent('dune', { name: 'Dune.Part.Two.2024.2160p.WEB-DL', tags: 'tmdb:movie:693134' })
      getMainData.mockResolvedValue(mainData([dune]))
      vi.mocked(tmdb.getMovie).mockResolvedValue(duneDetails)
      renderInBrowser('/title/movie/693134')
      const block = await screen.findByRole('region', { name: 'In downloads' })
      await userEvent.click(within(block).getByRole('link', { name: /Dune\.Part\.Two/ }))
      expect(slides).toHaveLength(1)
      await update()
      const opens = vi.mocked(captureUsage).mock.calls.filter(([event]) => event === 'title_opened')
      expect(opens).toEqual([['title_opened', { type: 'movie', from: 'direct' }]])
    })

    it('counts the screen opened as the address changes, not once its slide starts', async () => {
      const { update } = stubScreenSlides()
      getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p' })]))
      renderInBrowser('/')
      await userEvent.click(await screen.findByRole('link', { name: /Dune\.2021/ }))
      expect(captureUsage).toHaveBeenLastCalledWith('$pageview', expect.objectContaining({ $pathname: '/torrent/:hash', layout: 'phone' }))
      await update()
    })

    it('changes at once on desktop, and brings the page under a torrent’s drawer back to its place', async () => {
      stubDesktop()
      const { slides } = stubScreenSlides()
      vi.mocked(tmdb.getMovie).mockResolvedValue(duneDetails)
      getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p' })]))
      // A torrent opened over a title, then Settings.
      const title = { pathname: '/title/movie/693134', search: '', hash: '', state: null, key: 'title' }
      history.replaceState({ usr: { background: title }, key: 'drawer', idx: 0 }, '', '/torrent/dune')
      history.pushState(null, '', '/')
      const scrollTo = renderInBrowser('/settings')
      history.replaceState({ usr: null, key: 'settings', idx: 1 }, '', '/settings')
      sessionStorage.setItem('kinopeer.scroll:title:/title/movie/693134', '640')
      await screen.findByRole('heading', { name: 'Settings', level: 1 })
      history.back()
      await screen.findByRole('heading', { name: 'Dune: Part Two', level: 1, hidden: true })
      expect(slides).toEqual([])
      expect(window.scrollY).toBe(640)
      expect(captureUsage).toHaveBeenCalledWith('$pageview', expect.objectContaining({ $pathname: '/settings', layout: 'desktop' }))
      expect(scrollTo).not.toHaveBeenCalledWith(0, 0)
    })

    it('opens Downloads at once after a release is added, its message taken out of the address included', async () => {
      const { slides } = stubScreenSlides()
      getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p' })]))
      renderInBrowser('/', { added: 'Dune' })
      expect(await screen.findAllByRole('status', { name: saying('“Dune” added to downloads') })).toHaveLength(1)
      await waitFor(() => expect((history.state as { usr: unknown }).usr).toBeNull())
      expect(screen.getByRole('link', { name: /Dune\.2021/ })).toBeInTheDocument()
      expect(slides).toEqual([])
    })
  })

  it('opens a torrent’s screen from Downloads at the top on a phone', async () => {
    getMainData.mockResolvedValue({
      rid: 1,
      full_update: true,
      torrents: { dune: { name: 'Dune.2021.1080p', state: 'downloading', progress: 0.5, size: 1e9, priority: 1, ratio: 0 } },
      server_state: {},
    })
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    renderApp('/')
    await userEvent.click(await screen.findByRole('link', { name: /Dune\.2021/ }))
    expect(await screen.findByRole('heading', { name: 'Dune.2021.1080p', level: 1 })).toBeInTheDocument()
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
  })

  it('opens Settings at its Privacy section from Downloads’ line about telemetry, after the new screen’s top', async () => {
    getMainData.mockResolvedValue({ rid: 1, full_update: true, torrents: {}, server_state: {} })
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    onTestFinished(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    })
    renderApp('/')
    act(() => takeTelemetry({ errors: { on: true, source: null }, usage: { on: true, source: null }, installId: null, noticed: false, dismissed: false }, telemetryEpoch()))
    await userEvent.click(await screen.findByRole('link', { name: 'Privacy settings' }))
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledOnce())
    expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByRole('heading', { name: 'Privacy' }))
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
    expect(scrollIntoView.mock.invocationCallOrder[0]).toBeGreaterThan(scrollTo.mock.invocationCallOrder.at(-1)!)
  })

  /** One torrent in qBittorrent, and its folders, for the move steps below. */
  const givenDuneToMove = () => {
    getMainData.mockResolvedValue({
      rid: 1,
      full_update: true,
      torrents: {
        dune: { name: 'Dune.2021.1080p', state: 'downloading', progress: 0.5, size: 1e9, priority: 1, ratio: 0, save_path: '/downloads', added_on: 1 },
      },
      server_state: {},
    })
    vi.mocked(api.getSaveLocations).mockResolvedValue({ defaultPath: '/downloads', categories: [], categoryPaths: false, subcategories: false, relocateOnCategoryChange: true, downloadPath: false })
  }

  it('says how a move went after the torrent’s screen was left while it was being sent', async () => {
    givenDuneToMove()
    let fail = (_error: unknown) => {}
    vi.mocked(api.setTorrentLocation).mockReturnValue(new Promise<void>((_resolve, reject) => (fail = reject)))
    renderApp('/torrent/dune')
    await userEvent.click(await screen.findByRole('button', { name: /^More actions/ }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move files…' }))
    const sheet = screen.getByRole('dialog', { name: 'Move files' })
    const field = within(sheet).getByRole('textbox', { name: 'Folder' })
    await userEvent.clear(field)
    await userEvent.type(field, '/media/new')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Move' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    fail(new api.QbittorrentError('conflict', 409))
    expect(await screen.findByRole('status', { name: saying('qBittorrent couldn’t create that folder.') })).toBeInTheDocument()
  })

  it('shows a move sent from the torrent’s screen busy in Downloads’ sheet for that torrent, so it isn’t sent twice', async () => {
    givenDuneToMove()
    vi.mocked(api.setTorrentLocation).mockReturnValue(new Promise<void>(() => {}))
    renderApp('/torrent/dune')
    await userEvent.click(await screen.findByRole('button', { name: /^More actions/ }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move files…' }))
    const sheet = screen.getByRole('dialog', { name: 'Move files' })
    const field = within(sheet).getByRole('textbox', { name: 'Folder' })
    await userEvent.clear(field)
    await userEvent.type(field, '/media/new')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Move' }))
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))

    // Downloads, another screen, shares the move through App's requests.
    await userEvent.click(await screen.findByRole('button', { name: /^More actions/ }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move files…' }))
    const again = screen.getByRole('dialog', { name: 'Move files' })
    expect(within(again).getByRole('textbox', { name: 'Folder' })).toHaveValue('/media/new')
    expect(within(again).getByRole('button', { name: /Move/ })).toBeDisabled()
    expect(api.setTorrentLocation).toHaveBeenCalledOnce()
  })

  it('shows a torrent paused as soon as qBittorrent took the pause, before the poll it asks for answers', async () => {
    givenDuneToMove()
    vi.mocked(api.stopTorrents).mockResolvedValue()
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: /^More actions/ }))
    getMainData.mockReturnValue(new Promise(() => {}))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pause' }))
    // App's requests are linked to its poll: they asked it again and show the state meanwhile.
    expect(await within(screen.getByRole('listitem')).findByText('Paused')).toBeInTheDocument()
    expect(getMainData).toHaveBeenCalledTimes(2)
  })

  it('follows the deletion of a torrent’s files with its poll, on any screen (#875)', async () => {
    vi.mocked(api.getTorrentFiles).mockResolvedValue([{ index: 0, name: 'Show/E1.mkv', size: 1e9, progress: 0, priority: 0, piece_range: [0, 9] }])
    const listed = (state: api.Torrent['state']) => mainData([torrent('show', { state })])
    getMainData.mockResolvedValueOnce(listed('checkingDL')).mockResolvedValue(listed('stoppedDL'))
    recheckAfterDeletion.deleted('show', [{ index: 0 }])
    renderApp('/')
    expect(await screen.findByText('Checking')).toBeInTheDocument()
    // Polls right away.
    act(() => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(api.getTorrentFiles).toHaveBeenCalledExactlyOnceWith('show'))
  })

  it('asks for the TMDB key when the server has none, then goes in', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ tmdb: { configured: false, source: null, fallback: null }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null })
    vi.mocked(serverSettings.saveTmdbKey).mockResolvedValue({ tmdb: { configured: true, source: 'saved', fallback: null }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null })
    renderApp()

    expect(await screen.findByRole('heading', { name: 'Connect TMDB' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open TMDB API settings' })).toHaveAttribute(
      'href',
      'https://www.themoviedb.org/settings/api',
    )
    await userEvent.type(screen.getByLabelText('API key or read access token'), ' abc123 ')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(serverSettings.saveTmdbKey).toHaveBeenCalledWith('abc123')
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('shows why a TMDB key was refused', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ tmdb: { configured: false, source: null, fallback: null }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null })
    vi.mocked(serverSettings.saveTmdbKey).mockRejectedValue(new serverSettings.SettingsError(422, 'invalid-key'))
    renderApp()

    await userEvent.type(await screen.findByLabelText('API key or read access token'), 'wrong')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('TMDB didn’t accept this key')).toBeInTheDocument()
    expect(screen.getByLabelText('API key or read access token')).toHaveAttribute('aria-invalid', 'true')
  })

  it('lets the TMDB key wait', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ tmdb: { configured: false, source: null, fallback: null }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null })
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('counts the screen opened in usage statistics once the app’s screens show, not onboarding’s steps before them', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ tmdb: { configured: false, source: null, fallback: null }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null })
    renderApp()
    expect(await screen.findByRole('heading', { name: 'Connect TMDB' })).toBeInTheDocument()
    expect(captureUsage).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', expect.objectContaining({ $pathname: '/' }))
  })

  it('counts no screen in usage statistics while qBittorrent’s connection screen shows in their place', async () => {
    const fromApp: serverSettings.ServerSettings = {
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'saved', address: { source: 'saved', url: 'http://192.168.1.10:8080' } },
      downloads: null,
      auth: { enabled: true, source: 'saved' },
    }
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp)
    vi.mocked(serverSettings.saveQbittorrentLogin).mockResolvedValue(fromApp)
    // An address change from outside the screen shown, as going Back would be.
    renderWithRouter(
      <>
        <App />
        <Link to="/search">Search</Link>
      </>,
      ['/settings'],
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Change qBittorrent address and login' }))
    getAppVersion.mockResolvedValue('4.5.5')
    await userEvent.click(within(screen.getByRole('dialog', { name: 'qBittorrent connection' })).getByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('heading', { name: 'qBittorrent 4.5.5 is too old' })).toBeInTheDocument()
    vi.mocked(captureUsage).mockClear()

    await userEvent.click(screen.getByRole('link', { name: 'Search' }))
    expect(screen.getByRole('heading', { name: 'qBittorrent 4.5.5 is too old' })).toBeInTheDocument()
    expect(captureUsage).not.toHaveBeenCalled()
  })

  it('asks for qBittorrent’s address when the server has none, then for the TMDB key and Prowlarr, each skippable, then goes in', async () => {
    const nothing: serverSettings.ServerSettings = {
      tmdb: { configured: false, source: null, fallback: null },
      prowlarr: { configured: false, source: null, serverKey: false, address: { source: null } },
      qbittorrent: { configured: false, source: null, address: { source: null } },
      downloads: null,
      auth: { enabled: true, source: 'saved' },
    }
    getAppVersion.mockRejectedValueOnce(new api.NoAddressError())
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(nothing)
    vi.mocked(serverSettings.saveQbittorrentLogin).mockResolvedValue(nothing)
    vi.mocked(serverSettings.saveProwlarrKey).mockResolvedValue(nothing)
    renderApp()

    await userEvent.type(await screen.findByLabelText('qBittorrent address'), 'http://qbt.test:8080')
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(serverSettings.saveQbittorrentLogin).toHaveBeenCalledWith('', '', 'http://qbt.test:8080')

    // TMDB first, as before; Prowlarr next.
    await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }))
    expect(await screen.findByRole('heading', { name: 'Connect Prowlarr' })).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Prowlarr address'), 'http://prowlarr.test:9696')
    await userEvent.type(screen.getByLabelText('Prowlarr API key'), 'abc123')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(serverSettings.saveProwlarrKey).toHaveBeenCalledWith('abc123', 'http://prowlarr.test:9696')
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('lets Prowlarr wait', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: false, source: null, serverKey: false, address: { source: null } },
      qbittorrent: { configured: true, source: 'saved', address: { source: 'saved', url: 'http://qbt.test:8080' } },
      downloads: null,
      auth: { enabled: true, source: 'saved' },
    })
    renderApp()
    await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('asks the server for onboarding’s steps only once qBittorrent connects, and waits for them', async () => {
    let connect: (version: string) => void = () => {}
    getAppVersion.mockReturnValue(new Promise((resolve) => (connect = resolve)))
    vi.mocked(serverSettings.getServerSettings).mockReturnValue(new Promise(() => {}))
    renderApp()
    await act(() => Promise.resolve())
    expect(serverSettings.getServerSettings).not.toHaveBeenCalled()

    await act(async () => connect('5.2.4'))
    await waitFor(() => expect(serverSettings.getServerSettings).toHaveBeenCalled())
    expect(screen.getByText('Connecting to qBittorrent…')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Downloads' })).not.toBeInTheDocument()
  })

  describe('a start after a visit that ended connected and set up (#906)', () => {
    const kept = () => localStorage.getItem(LAST_START_KEY)
    /** An answer the test gives later. */
    function pending<T>() {
      let resolve!: (value: T) => void
      let reject!: (error: unknown) => void
      const promise = new Promise<T>((yes, no) => ([resolve, reject] = [yes, no]))
      return { promise, resolve, reject }
    }
    const SET: serverSettings.ServerSettings = {
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'saved', address: { source: 'env' } },
      downloads: null,
      auth: { enabled: true, source: 'saved' },
    }
    const NO_PROWLARR: serverSettings.ServerSettings = { ...SET, prowlarr: { configured: false, source: null, serverKey: false, address: { source: null } } }

    beforeEach(() => {
      localStorage.setItem(LAST_START_KEY, '1')
      // A page whose download defaults and title matches haven't been loaded yet.
      resetSettings()
      resetServerMatches()
    })

    it.each([['the server build', false], ['the WebUI build', true]])('opens on the tabs and the list’s skeleton in %s, the checks and the poll sent side by side, and stays there as they answer', async (_build, isWebui) => {
      vi.stubGlobal('__WEBUI__', isWebui)
      const version = pending<string>()
      const settings = pending<serverSettings.ServerSettings>()
      const list = pending<api.MainData>()
      getAppVersion.mockReturnValue(version.promise)
      vi.mocked(serverSettings.getServerSettings).mockReturnValue(settings.promise)
      getMainData.mockReturnValueOnce(list.promise)
      renderApp()
      const nav = screen.getByRole('navigation', { name: 'Main' })
      const heading = screen.getByRole('heading', { name: 'Downloads' })
      expect(screen.getByText('Loading downloads')).toBeInTheDocument()
      expect(screen.queryByText('Connecting to qBittorrent…')).not.toBeInTheDocument()
      await act(async () => {})
      expect(getAppVersion).toHaveBeenCalledTimes(1)
      expect(serverSettings.getServerSettings).toHaveBeenCalledTimes(1)
      expect(getMainData).toHaveBeenCalledTimes(1)
      // Nothing is counted or sent for a visit whose checks haven't passed.
      expect(captureUsage).not.toHaveBeenCalled()
      expect(startWebuiHeartbeat).not.toHaveBeenCalled()

      await act(async () => list.resolve(mainData([torrent('dune', { name: 'Dune.2021.1080p' })])))
      expect(await screen.findByText('Dune.2021.1080p')).toBeInTheDocument()
      await act(async () => version.resolve('5.2.4'))
      expect(screen.getByRole('heading', { name: 'Downloads' })).toBe(heading)
      expect(captureUsage).not.toHaveBeenCalled()
      expect(startWebuiHeartbeat).not.toHaveBeenCalled()
      await act(async () => settings.resolve(SET))
      // The same screen all along: nothing was mounted again, and nothing asked twice.
      expect(screen.getByRole('heading', { name: 'Downloads' })).toBe(heading)
      expect(screen.getByRole('navigation', { name: 'Main' })).toBe(nav)
      expect(getAppVersion).toHaveBeenCalledTimes(1)
      expect(serverSettings.getServerSettings).toHaveBeenCalledTimes(1)
      expect(captureUsage).toHaveBeenCalledExactlyOnceWith('$pageview', expect.objectContaining({ $pathname: '/' }))
      if (isWebui) expect(startWebuiHeartbeat).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ qbittorrentVersion: '5.2.4' }))
      expect(kept()).toBe('1')
    })

    it('waits for the checks on the first visit, asking nothing but the first, and keeps that it ended connected', async () => {
      localStorage.removeItem(LAST_START_KEY)
      const version = pending<string>()
      getAppVersion.mockReturnValue(version.promise)
      renderApp()
      await act(async () => {})
      expect(screen.getByText('Connecting to qBittorrent…')).toBeInTheDocument()
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
      expect(getMainData).not.toHaveBeenCalled()
      await act(async () => version.resolve('5.2.4'))
      expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
      expect(kept()).toBe('1')
    })

    it.each<[string, (version: { resolve: (value: string) => void; reject: (error: unknown) => void }) => void, string]>([
      ['qBittorrent wants a login', ({ reject }) => reject(new api.UnauthorizedError()), 'Connect qBittorrent'],
      ['the server has no address', ({ reject }) => reject(new api.NoAddressError()), 'Connect qBittorrent'],
      ['qBittorrent is too old', ({ resolve }) => resolve('4.5.5'), 'qBittorrent 4.5.5 is too old'],
      ['nothing answers', ({ reject }) => reject(new TypeError('Failed to fetch')), 'Kinopeer isn’t answering'],
    ])('gives way to the screen it leads to when %s, and the next visit waits', async (_case, answer, title) => {
      const version = pending<string>()
      getAppVersion.mockReturnValue(version.promise)
      getMainData.mockRejectedValue(new TypeError('Failed to fetch'))
      renderApp()
      expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
      await act(async () => answer(version))
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
      expect(kept()).toBeNull()
    })

    it('gives way to a setup step the server asks for: one skipped keeps the next visit waiting, one done doesn’t', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(NO_PROWLARR)
      vi.mocked(serverSettings.saveProwlarrKey).mockResolvedValue(SET)
      const skipping = renderApp()
      await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }))
      expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
      expect(kept()).toBeNull()
      skipping.unmount()

      renderApp()
      await userEvent.type(await screen.findByLabelText('Prowlarr address'), 'http://prowlarr.test:9696')
      await userEvent.type(screen.getByLabelText('Prowlarr API key'), 'abc123')
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))
      expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
      expect(kept()).toBe('1')
    })

    it('goes to Kinopeer’s sign-in when any of its requests is held back, then waits for the checks after it', async () => {
      const held = pending<string>()
      getAppVersion.mockReturnValueOnce(held.promise)
      vi.mocked(serverSettings.getServerSettings).mockImplementationOnce(async () => {
        authApi.setSignInNeed('sign-in')
        throw new SignInRequiredError('sign-in')
      })
      vi.mocked(authApi.signIn).mockImplementation(async () => authApi.setSignInNeed(null))
      renderApp()
      expect(await screen.findByRole('heading', { name: 'Sign in to Kinopeer' })).toBeInTheDocument()
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
      expect(kept()).toBeNull()

      held.reject(new SignInRequiredError('sign-in'))
      const version = pending<string>()
      getAppVersion.mockReturnValueOnce(version.promise)
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ ...SET, downloads: { startPaused: true } })
      await userEvent.type(screen.getByLabelText('Password'), 'correct horse')
      await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
      expect(screen.getByText('Connecting to qBittorrent…')).toBeInTheDocument()
      await act(async () => version.resolve('5.2.4'))
      expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
      // What was held back is asked again at once, not a minute after it failed.
      await waitFor(() => expect(getSettings().startPaused).toBe(true))
    })

    it('checks the session anew when the poll is refused before the first check answers, however long that one takes', async () => {
      const first = pending<string>()
      const second = pending<string>()
      getAppVersion.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      getMainData.mockRejectedValueOnce(new api.UnauthorizedError())
      renderApp()
      expect(await screen.findByText('Connecting to qBittorrent…')).toBeInTheDocument()
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
      await act(async () => second.resolve('5.2.4'))
      // A poll of its own: the one refused has stopped for good.
      expect(await screen.findByText('No downloads yet')).toBeInTheDocument()
      expect(getMainData).toHaveBeenCalledTimes(2)
      await act(async () => first.reject(new api.UnauthorizedError()))
      expect(screen.getByText('No downloads yet')).toBeInTheDocument()
      expect(getAppVersion).toHaveBeenCalledTimes(2)
    })

    it('keeps the list qBittorrent gave when the first check gets no answer at last, and checks again under it', async () => {
      const stalled = pending<string>()
      const again = pending<string>()
      getAppVersion.mockReturnValueOnce(stalled.promise).mockReturnValueOnce(again.promise)
      getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p' })]))
      renderApp()
      const row = await screen.findByText('Dune.2021.1080p')
      await act(async () => stalled.reject(new TypeError('Failed to fetch')))
      expect(screen.getByText('Dune.2021.1080p')).toBe(row)
      await act(async () => again.resolve('5.2.4'))
      expect(screen.getByText('Dune.2021.1080p')).toBe(row)
      expect(getAppVersion).toHaveBeenCalledTimes(2)
      await waitFor(() => expect(captureUsage).toHaveBeenCalled())
      expect(kept()).toBe('1')
    })

    it('asks again, under the same screen, for what failed before the session connected', async () => {
      const version = pending<string>()
      getAppVersion.mockReturnValue(version.promise)
      vi.mocked(serverSettings.getServerSettings).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ ...SET, downloads: { startPaused: true } })
      vi.mocked(matchesApi.getMatches).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({})
      getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p' })]))
      renderApp()
      const heading = screen.getByRole('heading', { name: 'Downloads' })
      await waitFor(() => expect(matchesApi.getMatches).toHaveBeenCalledTimes(1))
      await act(async () => version.resolve('5.2.4'))
      await waitFor(() => expect(getSettings().startPaused).toBe(true))
      expect(matchesApi.getMatches).toHaveBeenCalledTimes(2)
      expect(screen.getByRole('heading', { name: 'Downloads' })).toBe(heading)
    })

    it('checks the session again when the poll is refused after the check passed, the settings still on their way', async () => {
      const refused = pending<api.MainData>()
      getMainData.mockReturnValueOnce(refused.promise)
      getAppVersion.mockResolvedValueOnce('5.2.4').mockRejectedValue(new api.UnauthorizedError())
      vi.mocked(serverSettings.getServerSettings).mockReturnValue(new Promise(() => {}))
      renderApp()
      await act(async () => {})
      await act(async () => refused.reject(new api.UnauthorizedError()))
      expect(await screen.findByRole('heading', { name: 'Connect qBittorrent' })).toBeInTheDocument()
      expect(getAppVersion).toHaveBeenCalledTimes(2)
    })

    it('waits as on a first visit when a failed start is tried again', async () => {
      const again = pending<string>()
      getAppVersion.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockReturnValueOnce(again.promise)
      getMainData.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      renderApp()
      // The connect screen's, not the list's.
      await waitFor(() => expect(screen.queryByRole('navigation')).not.toBeInTheDocument())
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(screen.getByText('Connecting to qBittorrent…')).toBeInTheDocument()
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
      await act(async () => again.resolve('5.2.4'))
      expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    })

    it('counts a title it opens on only once the checks have passed', async () => {
      const version = pending<string>()
      getAppVersion.mockReturnValue(version.promise)
      vi.mocked(tmdb.getMovie).mockResolvedValue({ ...duneDetails, genres: null } as unknown as tmdb.MovieDetails)
      renderApp('/title/movie/693134')
      expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
      await act(async () => {})
      expect(captureUsage).not.toHaveBeenCalled()
      await act(async () => version.resolve('5.2.4'))
      await waitFor(() => expect(captureUsage).toHaveBeenCalledWith('title_opened', expect.anything()))
    })

    it('says who isn’t answering in place of the skeleton once a poll has waited its ten seconds, the checks still on their way', async () => {
      vi.useFakeTimers()
      onTestFinished(() => void vi.useRealTimers())
      const silent = <T,>(signal?: AbortSignal) => new Promise<T>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
      getAppVersion.mockReturnValue(silent())
      vi.mocked(serverSettings.getServerSettings).mockReturnValue(silent())
      getMainData.mockImplementation((_rid, signal) => silent(signal))
      renderApp()
      await act(() => vi.advanceTimersByTimeAsync(9_900))
      expect(screen.getByText('Loading downloads')).toBeInTheDocument()
      await act(() => vi.advanceTimersByTimeAsync(200))
      expect(screen.getByRole('heading', { name: /isn’t answering$/ })).toBeInTheDocument()
      expect(screen.queryByText('Loading downloads')).not.toBeInTheDocument()
    })

    it.each<[string, (sent: { resolve: () => void; reject: (error: unknown) => void }) => void, number]>([
      ['is taken', ({ resolve }) => resolve(), 0],
      ['fails', ({ reject }) => reject(new TypeError('Failed to fetch')), 1],
    ])('sends a Pause tapped before the check once, and leaves no sheet over the screen a qBittorrent too old gets, when it %s after that', async (_outcome, settle, toasts) => {
      const version = pending<string>()
      const pause = pending<void>()
      getAppVersion.mockReturnValue(version.promise)
      vi.mocked(api.stopTorrents).mockReturnValue(pause.promise)
      getMainData.mockResolvedValue(mainData([torrent('dune', { name: 'Dune.2021.1080p' })]))
      renderApp()
      await userEvent.click(await screen.findByRole('button', { name: /^More actions/ }))
      await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pause' }))
      // The menu waits for the answer.
      expect(screen.getByRole('dialog')).toBeInTheDocument()

      await act(async () => version.resolve('4.5.5'))
      expect(screen.getByRole('heading', { name: 'qBittorrent 4.5.5 is too old' })).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await act(async () => settle({ resolve: () => pause.resolve(), reject: pause.reject }))
      // The outcome is the app's to say, as after any move between screens.
      expect(screen.queryAllByText('Couldn’t reach Kinopeer. Try again.')).toHaveLength(toasts)
      expect(api.stopTorrents).toHaveBeenCalledExactlyOnceWith(['dune'])
    })

    it('leaves what the last visit ended on when the page closes before the checks answer', async () => {
      getAppVersion.mockReturnValue(new Promise(() => {}))
      const { unmount } = renderApp()
      await act(async () => {})
      unmount()
      expect(kept()).toBe('1')
    })

    it('loads the server’s download defaults as soon as a Retry connects, though they failed with the check', async () => {
      getAppVersion.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      vi.mocked(serverSettings.getServerSettings).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ ...SET, downloads: { startPaused: true } })
      getMainData.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      renderApp()
      // The connect screen's, not the list's.
      await waitFor(() => expect(screen.queryByRole('navigation')).not.toBeInTheDocument())
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
      await waitFor(() => expect(getSettings().startPaused).toBe(true))
    })

    it('asks qBittorrent’s version once with Settings open from the start', async () => {
      renderApp('/settings')
      expect(screen.getByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument()
      expect(await screen.findByText('5.2.4')).toBeInTheDocument()
      await act(async () => {})
      expect(getAppVersion).toHaveBeenCalledTimes(1)
      expect(serverSettings.getServerSettings).toHaveBeenCalledTimes(1)
    })

    it('shows the update dot once the settings asked again as the session connects say so, their first load failed', async () => {
      const version = pending<string>()
      getAppVersion.mockReturnValue(version.promise)
      vi.mocked(serverSettings.getServerSettings)
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValue({ ...SET, updates: { check: { on: true, source: null }, install: 'docker', available: '9.0.0' } })
      renderApp()
      await act(async () => {})
      expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument()
      await act(async () => version.resolve('5.2.4'))
      expect(await screen.findByRole('link', { name: 'Settings, a new version is available' })).toBeInTheDocument()
    })

    it('says in Settings that qBittorrent is connected once the check asked again under it connects', async () => {
      stubDesktop()
      const stalled = pending<string>()
      const again = pending<string>()
      getAppVersion.mockReturnValueOnce(stalled.promise).mockReturnValueOnce(again.promise)
      renderApp('/settings')
      await waitFor(() => expect(getMainData).toHaveBeenCalled())
      await act(async () => stalled.reject(new TypeError('Failed to fetch')))
      const card = within(screen.getByRole('region', { name: 'Connections' })).getByText('qBittorrent').closest('li')!
      expect(within(card).getByRole('status', { name: saying('Kinopeer isn’t answering') })).toBeInTheDocument()
      await act(async () => again.resolve('5.2.4'))
      expect(within(card).getByRole('status', { name: saying('Connected') })).toBeInTheDocument()
      expect(getAppVersion).toHaveBeenCalledTimes(2)
    })

    it('takes Ctrl+K before the checks answer, and leaves the cursor and what’s typed in Search as they do (#909)', async () => {
      stubDesktop()
      const version = pending<string>()
      const settings = pending<serverSettings.ServerSettings>()
      getAppVersion.mockReturnValue(version.promise)
      vi.mocked(serverSettings.getServerSettings).mockReturnValue(settings.promise)
      renderApp()
      fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true })
      const field = screen.getByRole('searchbox', { name: 'Search' })
      expect(field).toHaveFocus()
      fireEvent.change(field, { target: { value: 'dune' } })
      await act(async () => version.resolve('5.2.4'))
      await act(async () => settings.resolve(SET))
      expect(field).toHaveFocus()
      expect(field).toHaveValue('dune')
    })

    it('names qBittorrent in the desktop’s sidebar without a version until the check says it', async () => {
      stubDesktop()
      const version = pending<string>()
      getAppVersion.mockReturnValue(version.promise)
      renderApp()
      const status = screen.getByRole('region', { name: 'qBittorrent' })
      expect(within(status).getAllByText('qBittorrent')[0]!.textContent).toBe('qBittorrent')
      await act(async () => version.resolve('5.2.4'))
      expect(within(status).getAllByText('qBittorrent 5.2.4')[0]).toBeInTheDocument()
    })
  })

  it('goes in when the server can’t say whether it has a TMDB key', async () => {
    vi.mocked(serverSettings.getServerSettings).mockRejectedValue(new serverSettings.SettingsError(404))
    renderApp()
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('sets Kinopeer’s password when the server has none, then opens the app afresh', async () => {
    // As fetchKinopeer answers for a request the server's login holds back.
    getAppVersion.mockImplementationOnce(async () => {
      authApi.setSignInNeed('set-up')
      throw new SignInRequiredError('set-up')
    })
    vi.mocked(authApi.setUpPassword).mockImplementation(async () => authApi.setSignInNeed(null))
    renderApp('/settings')
    await userEvent.type(await screen.findByLabelText('New password'), 'correct horse')
    await userEvent.type(screen.getByLabelText('Repeat the password'), 'correct horse')
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))

    // The screen it was opened at, its session checked again.
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument()
    expect(getAppVersion).toHaveBeenCalledTimes(2)
    expect(where()).toBe('/settings')
  })

  it('goes to the sign-in in place of any screen once the server asks for it, and back after signing in', async () => {
    vi.mocked(authApi.signIn).mockImplementation(async () => authApi.setSignInNeed(null))
    renderApp()
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()

    act(() => authApi.setSignInNeed('sign-in'))
    expect(screen.queryByRole('heading', { name: 'Downloads' })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(authApi.signIn).toHaveBeenCalledWith('correct horse')
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('sends unknown paths to downloads', async () => {
    renderApp('/nowhere')
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('returns to sign-in when the session expires while polling', async () => {
    getAppVersion.mockReset().mockResolvedValueOnce('5.2.4').mockRejectedValue(new api.UnauthorizedError())
    getMainData.mockRejectedValue(new api.UnauthorizedError())
    renderApp()
    expect(await screen.findByRole('heading', { name: 'Connect qBittorrent' })).toBeInTheDocument()
  })

  it('says Kinopeer isn’t answering when the session check gets no answer from it', async () => {
    getAppVersion.mockRejectedValue(new TypeError('Failed to fetch'))
    renderApp()
    expect(await screen.findByRole('heading', { name: 'Kinopeer isn’t answering' })).toBeInTheDocument()
  })

  it('says why qBittorrent didn’t answer the session check, on the connect screen', async () => {
    getAppVersion.mockRejectedValue(new api.QbittorrentError('qBittorrent responded 502', 502, 'refused'))
    renderApp()
    expect(await screen.findByText(/Nothing listens on this port/)).toBeInTheDocument()
  })

  it('says where qBittorrent sees Kinopeer when the session check is asked for a login (#509)', async () => {
    getAppVersion.mockRejectedValue(new api.UnauthorizedError({ address: '172.18.0.5', subnet: '172.18.0.0/16' }))
    renderApp()
    expect(await screen.findByRole('status', { name: saying(/qBittorrent sees Kinopeer at 172\.18\.0\.5/) })).toBeInTheDocument()
  })

  it('shows qBittorrent’s own login in the WebUI build when its session expires while polling, and comes back after signing in', async () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.mocked(webui.logIn).mockResolvedValue('ok')
    getAppVersion.mockReset().mockResolvedValueOnce('5.3.0').mockRejectedValueOnce(new api.UnauthorizedError()).mockResolvedValue('5.3.0')
    getMainData.mockRejectedValueOnce(new api.UnauthorizedError())
    renderApp()

    expect(await screen.findByRole('heading', { name: 'Sign in to qBittorrent' })).toBeInTheDocument()
    expect(screen.queryByLabelText('qBittorrent address')).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Username' }), 'admin')
    await userEvent.type(screen.getByLabelText('Password'), 'secret')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(webui.logIn).toHaveBeenCalledWith('admin', 'secret')
    // A login typed here may be qBittorrent's temporary password: the offer comes first (#800).
    expect(await screen.findByRole('heading', { name: 'Set qBittorrent’s password' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'It’s permanent already' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('offers a permanent password after qBittorrent’s login in the WebUI build once in this browser, though that login comes back with every session (#800)', async () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.mocked(webui.logIn).mockResolvedValue('ok')
    getAppVersion.mockReset().mockRejectedValueOnce(new api.UnauthorizedError()).mockResolvedValueOnce('5.3.0').mockRejectedValueOnce(new api.UnauthorizedError()).mockResolvedValue('5.3.0')
    getMainData.mockResolvedValueOnce({ rid: 1, full_update: true, torrents: {}, server_state: {} }).mockRejectedValueOnce(new api.UnauthorizedError())
    renderApp()

    const signIn = async () => {
      await userEvent.type(await screen.findByRole('textbox', { name: 'Username' }), 'admin')
      await userEvent.type(screen.getByLabelText('Password'), 'secret')
      await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    }
    await signIn()
    await userEvent.click(await screen.findByRole('button', { name: 'It’s permanent already' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()

    // qBittorrent's session ends while polling: its login comes back, and the offer doesn't.
    expect(await screen.findByRole('heading', { name: 'Sign in to qBittorrent' })).toBeInTheDocument()
    await signIn()
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Set qBittorrent’s password' })).not.toBeInTheDocument()
  })

  /** The server behind its own login, with qBittorrent's login saved from the app: where the offer shows (#800). */
  const SAVED_LOGIN: serverSettings.ServerSettings = {
    tmdb: { configured: true, source: 'saved', fallback: null },
    prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
    qbittorrent: { configured: true, source: 'saved', address: { source: 'env' } },
    downloads: null,
    auth: { enabled: true, source: 'saved' },
  }

  /** The offer answered in another tab, whose save reaches this one as a storage event. */
  function answerInAnotherTab() {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ passwordOfferAnswered: true }))
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: SETTINGS_STORAGE_KEY, storageArea: localStorage })))
  }

  /** This browser's storage cleared in another tab. */
  function clearInAnotherTab() {
    localStorage.clear()
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage })))
    expect(getSettings().passwordOfferAnswered).toBe(false)
  }

  it('brings qBittorrent’s login back when its session ends under the offer in the WebUI build, and the offer after it (#800)', async () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.mocked(webui.logIn).mockResolvedValue('ok')
    // Signed out, signed in, the session gone under the offer, signed in again.
    getAppVersion.mockReset().mockRejectedValueOnce(new api.UnauthorizedError()).mockResolvedValueOnce('5.3.0').mockRejectedValueOnce(new api.UnauthorizedError()).mockResolvedValue('5.3.0')
    vi.mocked(serverSettings.setQbittorrentPassword).mockRejectedValueOnce(new api.UnauthorizedError())
    renderApp()

    const signIn = async (password: string) => {
      await userEvent.type(await screen.findByRole('textbox', { name: 'Username' }), 'admin')
      await userEvent.type(screen.getByLabelText('Password'), password)
      await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    }
    await signIn('tmpPass1')
    await userEvent.type(await screen.findByLabelText('New password'), 'battery staple')
    await userEvent.type(screen.getByLabelText('Repeat the password'), 'battery staple')
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))

    // No poll runs under the step: the step itself hands the session back to be checked.
    expect(await screen.findByRole('heading', { name: 'Sign in to qBittorrent' })).toBeInTheDocument()
    // The offer wasn't answered: it shows again after the login.
    await signIn('tmpPass2')
    expect(await screen.findByRole('heading', { name: 'Set qBittorrent’s password' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'It’s permanent already' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('offers a permanent password once, after a login typed on the connect screen, with the password just typed as the current one (#800)', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(SAVED_LOGIN)
    vi.mocked(serverSettings.saveQbittorrentLogin).mockResolvedValue(SAVED_LOGIN)
    vi.mocked(serverSettings.setQbittorrentPassword).mockResolvedValue()
    const signInTyped = async () => {
      getAppVersion.mockRejectedValueOnce(new api.UnauthorizedError())
      const rendered = renderApp()
      await userEvent.type(await screen.findByRole('textbox', { name: 'Username' }), 'admin')
      await userEvent.type(screen.getByLabelText('Password'), 'tmpPass1')
      await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
      return rendered
    }

    const first = await signInTyped()
    expect(serverSettings.saveQbittorrentLogin).toHaveBeenCalledWith('admin', 'tmpPass1', undefined)
    expect(await screen.findByRole('heading', { name: 'Set qBittorrent’s password' })).toBeInTheDocument()
    // The page holds the password just typed: it isn't asked again.
    expect(screen.queryByLabelText('Current qBittorrent password')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('New password'), 'battery staple')
    await userEvent.type(screen.getByLabelText('Repeat the password'), 'battery staple')
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
    expect(serverSettings.setQbittorrentPassword).toHaveBeenCalledExactlyOnceWith('tmpPass1', 'battery staple')
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    first.unmount()

    // A later login in this browser: Kinopeer can't tell a temporary password from a permanent one, so it doesn't ask again.
    const later = await signInTyped()
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Set qBittorrent’s password' })).not.toBeInTheDocument()
    later.unmount()
  })

  it('takes the offer after a typed login back once another tab answered it (#830)', async () => {
    onTestFinished(initSettingsSync())
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(SAVED_LOGIN)
    vi.mocked(serverSettings.saveQbittorrentLogin).mockResolvedValue(SAVED_LOGIN)
    getAppVersion.mockRejectedValueOnce(new api.UnauthorizedError())
    renderApp()
    await userEvent.type(await screen.findByRole('textbox', { name: 'Username' }), 'admin')
    await userEvent.type(screen.getByLabelText('Password'), 'tmpPass1')
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('heading', { name: 'Set qBittorrent’s password' })).toBeInTheDocument()
    answerInAnotherTab()
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('offers the password with the login typed again after qBittorrent refused the one Kinopeer has, and not after a sign-in with no password (#830)', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(SAVED_LOGIN)
    vi.mocked(serverSettings.saveQbittorrentLogin).mockResolvedValue(SAVED_LOGIN)
    vi.mocked(serverSettings.setQbittorrentPassword).mockRejectedValue(new serverSettings.SettingsError(409, 'login-rejected'))
    getAppVersion.mockRejectedValueOnce(new api.UnauthorizedError())
    const signIn = async (password: string) => {
      await userEvent.type(await screen.findByRole('textbox', { name: 'Username' }), 'admin')
      await userEvent.type(screen.getByLabelText('Password'), password)
      await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    }
    const setPassword = async () => {
      await userEvent.type(await screen.findByLabelText('New password'), 'battery staple')
      await userEvent.type(screen.getByLabelText('Repeat the password'), 'battery staple')
      await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
    }
    renderApp()
    await signIn('tmpPass1')
    await setPassword()
    await signIn('tmpPass2')
    await setPassword()
    expect(serverSettings.setQbittorrentPassword).toHaveBeenLastCalledWith('tmpPass2', 'battery staple')

    // Let in without a login: no password to change, so the app goes on, the offer still unanswered.
    await userEvent.click(await screen.findByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    expect(getSettings().passwordOfferAnswered).toBe(false)
  })

  it('keeps an answered offer away for the page when another tab clears the browser’s storage (#830)', async () => {
    onTestFinished(initSettingsSync())
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(SAVED_LOGIN)
    vi.mocked(serverSettings.saveQbittorrentLogin).mockResolvedValue(SAVED_LOGIN)
    getAppVersion.mockRejectedValueOnce(new api.UnauthorizedError())
    renderApp()
    await userEvent.type(await screen.findByRole('textbox', { name: 'Username' }), 'admin')
    await userEvent.type(screen.getByLabelText('Password'), 'tmpPass1')
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await userEvent.click(await screen.findByRole('button', { name: 'It’s permanent already' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    clearInAnotherTab()
    expect(screen.getByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it('offers a permanent password again after the next login when the page was closed with the offer unanswered (#830)', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(SAVED_LOGIN)
    vi.mocked(serverSettings.saveQbittorrentLogin).mockResolvedValue(SAVED_LOGIN)
    const signInTyped = async () => {
      getAppVersion.mockRejectedValueOnce(new api.UnauthorizedError())
      const rendered = renderApp()
      await userEvent.type(await screen.findByRole('textbox', { name: 'Username' }), 'admin')
      await userEvent.type(screen.getByLabelText('Password'), 'tmpPass1')
      await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
      return rendered
    }
    const { unmount } = await signInTyped()
    expect(await screen.findByRole('heading', { name: 'Set qBittorrent’s password' })).toBeInTheDocument()
    expect(getSettings().passwordOfferAnswered).toBe(false)
    unmount()

    await signInTyped()
    await userEvent.click(await screen.findByRole('button', { name: 'It’s permanent already' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    expect(getSettings().passwordOfferAnswered).toBe(true)
  })

  describe('the WebUI build’s first setup on a session the browser already had (#830)', () => {
    // What a fresh qBittorrent keeps: no address for Prowlarr. Kinopeer's TMDB proxy answers the page.
    const NOTHING_KEPT = asServerSettings({ tmdbKey: null, prowlarr: null, downloads: {}, telemetry: {}, installId: null, telemetryNoticed: false, telemetryDismissed: false }, true)
    const offer = () => screen.findByRole('heading', { name: 'Set qBittorrent’s password' })

    beforeEach(() => {
      vi.stubGlobal('__WEBUI__', true)
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(NOTHING_KEPT)
      vi.mocked(serverSettings.setQbittorrentPassword).mockResolvedValue()
    })

    it('offers a permanent password before Prowlarr, with no login typed here, and not again in this browser', async () => {
      const first = renderApp()
      expect(await offer()).toBeInTheDocument()
      expect(webui.logIn).not.toHaveBeenCalled()
      await userEvent.type(screen.getByLabelText('New password'), 'battery staple')
      await userEvent.type(screen.getByLabelText('Repeat the password'), 'battery staple')
      await userEvent.click(screen.getByRole('button', { name: 'Set password' }))
      expect(serverSettings.setQbittorrentPassword).toHaveBeenCalledExactlyOnceWith('', 'battery staple')
      expect(await screen.findByRole('heading', { name: 'Connect Prowlarr' })).toBeInTheDocument()
      first.unmount()

      // The next visit, Prowlarr still not set up: its step comes at once.
      renderApp()
      expect(await screen.findByRole('heading', { name: 'Connect Prowlarr' })).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Set qBittorrent’s password' })).not.toBeInTheDocument()
    })

    it('offers it again after a reload in the middle of the step, until it’s answered', async () => {
      const first = renderApp()
      await userEvent.type(await screen.findByLabelText('New password'), 'batt')
      first.unmount()

      const reloaded = renderApp()
      await userEvent.click(await screen.findByRole('button', { name: 'It’s permanent already' }))
      expect(await screen.findByRole('heading', { name: 'Connect Prowlarr' })).toBeInTheDocument()
      reloaded.unmount()

      renderApp()
      expect(await screen.findByRole('heading', { name: 'Connect Prowlarr' })).toBeInTheDocument()
    })

    it('goes on in this tab once another tab answered it', async () => {
      onTestFinished(initSettingsSync())
      renderApp()
      expect(await offer()).toBeInTheDocument()
      answerInAnotherTab()
      expect(await screen.findByRole('heading', { name: 'Connect Prowlarr' })).toBeInTheDocument()
      // Answered for the page: the browser's storage cleared meanwhile brings no step back.
      clearInAnotherTab()
      expect(screen.getByRole('heading', { name: 'Connect Prowlarr' })).toBeInTheDocument()
    })
  })

  it('offers it under the username as saved, counting no screen while it shows, and not for a login without a password (#800)', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(SAVED_LOGIN)
    vi.mocked(serverSettings.saveQbittorrentLogin).mockResolvedValue(SAVED_LOGIN)

    // qBittorrent's auth bypass: no login, so no password qBittorrent made up.
    getAppVersion.mockRejectedValueOnce(new api.UnauthorizedError())
    const bypass = renderApp()
    await userEvent.click(await screen.findByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Set qBittorrent’s password' })).not.toBeInTheDocument()
    expect(getSettings().passwordOfferAnswered).toBe(false)
    bypass.unmount()

    vi.mocked(captureUsage).mockClear()
    getAppVersion.mockRejectedValueOnce(new api.UnauthorizedError())
    const { container } = renderApp()
    await userEvent.type(await screen.findByRole('textbox', { name: 'Username' }), ' admin ')
    await userEvent.type(screen.getByLabelText('Password'), 'tmpPass1')
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('heading', { name: 'Set qBittorrent’s password' })).toBeInTheDocument()
    // The password manager files the new one under the username the server saved, without its spaces.
    expect(container.querySelector('input[autocomplete="username"]')).toHaveValue('admin')
    expect(captureUsage).not.toHaveBeenCalledWith('$pageview', expect.anything())
    await userEvent.click(screen.getByRole('button', { name: 'It’s permanent already' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    expect(captureUsage).toHaveBeenCalledWith('$pageview', expect.objectContaining({ $pathname: '/' }))
  })

  it('offers no password where the server’s environment sets qBittorrent’s login (#800)', async () => {
    // A password set here would leave the environment's login wrong.
    const fromEnv: serverSettings.ServerSettings = { ...SAVED_LOGIN, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } } }
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromEnv)
    vi.mocked(serverSettings.saveQbittorrentLogin).mockResolvedValue(fromEnv)
    getAppVersion.mockRejectedValueOnce(new api.UnauthorizedError())
    renderApp()
    await userEvent.type(await screen.findByRole('textbox', { name: 'Username' }), 'admin')
    await userEvent.type(screen.getByLabelText('Password'), 'tmpPass1')
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Set qBittorrent’s password' })).not.toBeInTheDocument()
    // Not counted as shown: it would still be offered once the login is one saved from the app.
    expect(getSettings().passwordOfferAnswered).toBe(false)
  })

  it('says in the WebUI build when qBittorrent doesn’t answer the session check, and when it’s too old for that build', async () => {
    vi.stubGlobal('__WEBUI__', true)
    getAppVersion.mockReset().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue('5.1.4')
    renderApp()
    // qBittorrent serves the page: there's no Kinopeer server to blame.
    expect(await screen.findByRole('heading', { name: 'qBittorrent isn’t answering' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Username' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'qBittorrent 5.1.4 is too old' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Username' })).not.toBeInTheDocument()
  })

  it("asks in the WebUI build for a TMDB key where Kinopeer's isn't served, then for Prowlarr as the browser reaches it, each kept in qBittorrent", async () => {
    vi.stubGlobal('__WEBUI__', true)
    // Nothing kept in qBittorrent yet, on an origin the TMDB proxy doesn't answer.
    const nothing = asServerSettings({ tmdbKey: null, prowlarr: null, downloads: {}, telemetry: {}, installId: null, telemetryNoticed: false, telemetryDismissed: false }, false)
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(nothing)
    vi.mocked(serverSettings.saveTmdbKey).mockResolvedValue(asServerSettings({ tmdbKey: 'abc123', prowlarr: null, downloads: {}, telemetry: {}, installId: null, telemetryNoticed: false, telemetryDismissed: false }, false))
    vi.mocked(serverSettings.saveProwlarrKey).mockResolvedValue(nothing)
    renderApp()

    // The page opened with qBittorrent's session: the offer of a permanent password comes first (#830).
    await userEvent.click(await screen.findByRole('button', { name: 'It’s permanent already' }))
    expect(await screen.findByRole('heading', { name: 'Connect TMDB' })).toBeInTheDocument()
    expect(screen.getByText(/Kinopeer’s own key works only when qBittorrent is opened at a local address/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('API key or read access token'), 'abc123')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(serverSettings.saveTmdbKey).toHaveBeenCalledWith('abc123')

    expect(await screen.findByRole('heading', { name: 'Connect Prowlarr' })).toBeInTheDocument()
    expect(screen.getByText(/Enter its address as this browser reaches it/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Prowlarr address'), 'http://192.168.1.20:9696')
    await userEvent.type(screen.getByLabelText('Prowlarr API key'), 'def456')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(serverSettings.saveProwlarrKey).toHaveBeenCalledWith('def456', 'http://192.168.1.20:9696')
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
  })

  it("starts the WebUI build's daily heartbeat with qBittorrent's version once the app's screens show", async () => {
    vi.stubGlobal('__WEBUI__', true)
    renderApp()
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    // It starts in an effect, which may run after the commit that shows the heading, as in a slow run (#675).
    await waitFor(() => expect(startWebuiHeartbeat).toHaveBeenCalled())
    expect(startWebuiHeartbeat).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ qbittorrentVersion: '5.2.4' }))
  })

  it('never shows Kinopeer’s own login in the WebUI build, which has no Kinopeer server', async () => {
    vi.stubGlobal('__WEBUI__', true)
    renderApp()
    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    act(() => authApi.setSignInNeed('sign-in'))
    expect(screen.getByRole('heading', { name: 'Downloads' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Sign in to Kinopeer' })).not.toBeInTheDocument()
  })

  it('shows the sign-in form without a session', async () => {
    getAppVersion.mockRejectedValue(new api.UnauthorizedError())
    renderApp()
    expect(await screen.findByRole('heading', { name: 'Connect qBittorrent' })).toBeInTheDocument()
  })

  it('switches the theme on the root element', async () => {
    renderApp('/settings')
    await userEvent.click(await screen.findByRole('radio', { name: 'Light' }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(screen.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true')

    await userEvent.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('switches the language and remembers it', async () => {
    renderApp('/settings')
    expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument()

    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Language' })).getByRole('radio', { name: 'Русский' }))
    expect(screen.getByRole('heading', { name: 'Настройки', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Светлая' })).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('ru')
    expect(localStorage.getItem('kinopeer.language')).toBe('ru')
  })
})
