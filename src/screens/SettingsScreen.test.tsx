import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as auth from '../api/auth'
import * as matches from '../api/matches'
import * as prowlarr from '../api/prowlarr'
import * as pushApi from '../api/push'
import * as qbt from '../api/qbittorrent'
import * as serverSettings from '../api/settings'
import * as tmdb from '../api/tmdb'
import i18n from '../i18n'
import { BUG_REPORT_URL, IDEAS_URL, REPO_URL } from '../lib/links'
import { TAB_RETURN, forgetTabPlaces, saveTabPlace } from '../lib/tabPlaces'
import { connectionChecks, type Checked } from '../logic/connectionChecks'
import { sharedRequests } from '../logic/sharedRequests'
import { held } from '../test/held'
import * as push from '../pwa/push'
import { getSettings, resetSettings } from '../settings/settings'
import { stubOnScreen } from '../lib/stubOnScreen'
import { noIncoming } from '../test/noIncoming'
import { useIncoming } from '../torrents/useIncoming'
import { namesTheFailedLink } from '../test/failedLinks'
import { SERVER_SETTINGS, TELEGRAM_TOKEN, UPDATE_FOUND } from '../test/fixtures'
import { russianUnreachable } from '../test/languages'
import { findToastOnPage, renderWithRouter, saying } from '../test/render'
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router'
import { SettingsScreen, type SettingsLocationState } from './SettingsScreen'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof qbt>()),
  getAppVersion: vi.fn(),
  getCategories: vi.fn(),
  getFolders: vi.fn(),
  getSpeedAndQueue: vi.fn(),
  getListenPort: vi.fn(),
  createCategory: vi.fn(),
}))
vi.mock('../api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof auth>()),
  signOut: vi.fn(),
  changePassword: vi.fn(),
}))
vi.mock('../api/matches', async (importOriginal) => ({
  ...(await importOriginal<typeof matches>()),
  clearGuesses: vi.fn(),
}))
vi.mock('../api/prowlarr', async (importOriginal) => ({
  ...(await importOriginal<typeof prowlarr>()),
  getProwlarrStatus: vi.fn(),
}))
vi.mock('../api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof serverSettings>()),
  getServerSettings: vi.fn(),
  saveTmdbKey: vi.fn(),
  saveProwlarrKey: vi.fn(),
  saveQbittorrentLogin: vi.fn(),
  forgetProwlarrKey: vi.fn(),
  forgetTmdbKey: vi.fn(),
  saveDownloadDefaults: vi.fn(),
  checkTelegram: vi.fn(),
  saveTelegramToken: vi.fn(),
  testTelegram: vi.fn(),
  forgetTelegram: vi.fn(),
  findTelegramChat: vi.fn(),
  saveTelegramChat: vi.fn(),
  saveLiveActivity: vi.fn(),
  testLiveActivity: vi.fn(),
  forgetLiveActivity: vi.fn(),
  setQbittorrentPassword: vi.fn(),
}))

vi.mock('../api/qbittorrent/webui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/qbittorrent/webui')>()),
  getWebuiUsername: vi.fn(async () => 'admin'),
  getWebuiSessionTimeout: vi.fn(async () => 3600),
}))
vi.mock('../pwa/push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../pwa/push')>()),
  pushState: vi.fn(),
  turnOnPush: vi.fn(),
  turnOffPush: vi.fn(),
  testPushDevice: vi.fn(),
}))
vi.mock('../api/tmdb', async (importOriginal) => ({
  ...(await importOriginal<typeof tmdb>()),
  checkTmdb: vi.fn(),
}))

/**
 * An answer kept as the page's settings as it comes, as the settings client keeps a save's (`saved`),
 * which has the connection whose address or key it `replaced` checked again (`replacing`).
 */
function kept(answer: Promise<serverSettings.ServerSettings>, replaced?: Checked) {
  return answer.then((settings) => {
    sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, settings)
    if (replaced) connectionChecks.replaced(replaced)
    return settings
  })
}

/** Answers with these settings, kept as the page's as they come. */
function keeps(settings: serverSettings.ServerSettings, replaced?: Checked) {
  return () => kept(Promise.resolve(settings), replaced)
}

/** Back and Forward through the router's history, as the browser's buttons. */
function HistoryButtons() {
  const navigate = useNavigate()
  return (
    <>
      <button type="button" onClick={() => void navigate(-1)}>
        Back
      </button>
      <button type="button" onClick={() => void navigate(1)}>
        Forward
      </button>
    </>
  )
}

/** The current history entry's state, which a reload keeps. */
function EntryState() {
  return <output aria-label="Entry state">{JSON.stringify(useLocation().state)}</output>
}

function renderScreen(state?: unknown) {
  return renderWithRouter(<SettingsScreen signIn={serverSettings.saveQbittorrentLogin} />, [{ pathname: '/settings', state }])
}

function connection(name: string, region = 'Connections') {
  return within(screen.getByRole('region', { name: region }))
    .getByText(name)
    .closest('li') as HTMLElement
}

function aboutRow(label: string) {
  return within(screen.getByRole('region', { name: 'About' }))
    .getByText(label)
    .closest('li') as HTMLElement
}

beforeEach(() => {
  vi.resetAllMocks()
  resetSettings()
  vi.mocked(qbt.getAppVersion).mockResolvedValue('5.3.0')
  vi.mocked(qbt.getCategories).mockResolvedValue([
    { name: 'TV Shows', savePath: '/data/tv' },
    { name: 'Movies', savePath: '/data/movies' },
    { name: 'Anime', savePath: '' },
  ])
  vi.mocked(prowlarr.getProwlarrStatus).mockResolvedValue({ version: '1.24.3', indexers: 2 })
  vi.mocked(tmdb.checkTmdb).mockResolvedValue()
  vi.mocked(push.pushState).mockResolvedValue({ kind: 'off' })
  vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
    tmdb: { configured: true, source: 'saved', fallback: null },
    prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
    qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
    downloads: null,
  })
  vi.mocked(serverSettings.saveDownloadDefaults).mockResolvedValue({
    tmdb: { configured: true, source: 'saved', fallback: null },
    prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
    qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
    downloads: {},
  })
})

describe('SettingsScreen', () => {
  it('checks every connection when it opens', async () => {
    renderScreen()
    for (const name of ['qBittorrent', 'Prowlarr', 'TMDB']) {
      expect(await within(connection(name)).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    }
  })

  it('takes the page’s fresh answers for the server’s settings and qBittorrent’s check, which Test asks again (#382)', async () => {
    sharedRequests.set(qbt.APP_VERSION_KEY, '5.2.0')
    sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, {
      tmdb: { configured: true, source: 'shared', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: null,
    } satisfies serverSettings.ServerSettings)
    renderScreen()
    // From the first render, with nothing asked.
    expect(within(connection('qBittorrent')).getByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    expect(aboutRow('qBittorrent version')).toHaveTextContent(/5\.2\.0$/)
    // The kept settings say TMDB's key is Kinopeer's.
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected · Kinopeer’s key') })).toBeInTheDocument()
    // The categories follow the check that was in.
    expect(await within(screen.getByRole('combobox', { name: 'Movies category' })).findByRole('option', { name: 'Anime' })).toBeInTheDocument()
    expect(qbt.getAppVersion).not.toHaveBeenCalled()
    expect(serverSettings.getServerSettings).not.toHaveBeenCalled()

    await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: 'Test' }))
    await waitFor(() => expect(aboutRow('qBittorrent version')).toHaveTextContent(/5\.3\.0$/))
    expect(qbt.getAppVersion).toHaveBeenCalledTimes(1)
  })

  it('asks the server’s settings itself once the page’s answer is a minute old', async () => {
    const shared: serverSettings.ServerSettings = {
      tmdb: { configured: true, source: 'shared', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: null,
    }
    const first = renderScreen()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    first.unmount()

    vi.mocked(serverSettings.getServerSettings).mockClear().mockResolvedValue(shared)
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + serverSettings.SERVER_SETTINGS_FRESH_MS)
    renderScreen()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected · Kinopeer’s key') })).toBeInTheDocument()
    expect(serverSettings.getServerSettings).toHaveBeenCalledTimes(1)
  })

  it('keeps the loaded categories through a Test, asking for them only once', async () => {
    renderScreen()
    const movies = screen.getByRole('combobox', { name: 'Movies category' })
    expect(await within(movies).findByRole('option', { name: 'Anime' })).toBeInTheDocument()

    await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: 'Test' }))
    expect(await within(connection('qBittorrent')).findByRole('status', { name: saying(/^Connected/) })).toBeInTheDocument()
    expect(within(movies).getByRole('option', { name: 'Anime' })).toBeInTheDocument()
    expect(qbt.getCategories).toHaveBeenCalledTimes(1)
  })

  it('opens qBittorrent’s folders from Download defaults, asking for them only then', async () => {
    vi.mocked(qbt.getFolders).mockResolvedValue({
      defaultPath: '/downloads',
      categories: [],
      categoryPaths: false,
      subcategories: true,
      relocateOnCategoryChange: true,
      downloadPath: false,
      relocateOnDefaultPathChange: false,
      relocateOnCategoryPathChange: false,
      autoTmm: false,
      categoryPathsInManualMode: false,
      subcategoryTree: true,
      incompleteFolder: '/downloads/temp',
    })
    renderScreen()
    // The page has loaded all it asks for when it opens: the categories, after qBittorrent's check.
    expect(await within(screen.getByRole('combobox', { name: 'Movies category' })).findByRole('option', { name: 'Anime' })).toBeInTheDocument()
    expect(qbt.getFolders).not.toHaveBeenCalled()
    const defaults = screen.getByRole('region', { name: 'Download defaults' })
    const row = within(defaults).getByRole('button', { name: /^qBittorrent folders/ })
    expect(row).toHaveTextContent('qBittorrent foldersWhere qBittorrent saves downloads, and each category’s folder')
    await userEvent.click(row)
    expect(qbt.getFolders).toHaveBeenCalledTimes(1)
    const sheet = screen.getByRole('dialog', { name: 'qBittorrent folders' })
    expect(await within(sheet).findByRole('button', { name: 'Default folder/downloads' })).toBeInTheDocument()

    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'qBittorrent folders' })).not.toBeInTheDocument()
  })

  it('opens qBittorrent’s speed and queue from their row in the download defaults, asking for them only then', async () => {
    vi.mocked(qbt.getSpeedAndQueue).mockResolvedValue({ download: 0, upload: 0, altDownload: 10_240, altUpload: 10_240, queueing: true, activeDownloads: 3, activeUploads: 3, activeTorrents: 5 })
    renderScreen()
    expect(await within(screen.getByRole('combobox', { name: 'Movies category' })).findByRole('option', { name: 'Anime' })).toBeInTheDocument()
    expect(qbt.getSpeedAndQueue).not.toHaveBeenCalled()
    const row = within(screen.getByRole('region', { name: 'Download defaults' })).getByRole('button', { name: saying('Speed and queueSpeed limits and the queue') })
    await userEvent.click(row)
    expect(qbt.getSpeedAndQueue).toHaveBeenCalledTimes(1)
    const sheet = screen.getByRole('dialog', { name: 'Speed and queue' })
    expect(await within(sheet).findByRole('group', { name: 'Alternative' })).toBeInTheDocument()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Speed and queue' })).not.toBeInTheDocument()
  })

  it('lists the categories in the download defaults by name, whatever order qBittorrent answers in', async () => {
    renderScreen()
    const movies = screen.getByRole('combobox', { name: 'Movies category' })
    await within(movies).findByRole('option', { name: 'Anime' })
    expect(within(movies).getAllByRole('option').map((option) => option.textContent).slice(-3)).toEqual(['Anime', 'Movies', 'TV Shows'])
  })

  it.each([
    ['on its way', () => new Promise<never>(() => {})],
    ['failed', () => Promise.reject(new qbt.QbittorrentError('qBittorrent responded 500', 500))],
  ])('keeps the download defaults’ categories while their reload after a create is %s', async (_, reload) => {
    vi.mocked(qbt.getFolders).mockResolvedValue({
      defaultPath: '/downloads',
      categories: [],
      categoryPaths: false,
      subcategories: true,
      relocateOnCategoryChange: true,
      downloadPath: false,
      relocateOnDefaultPathChange: false,
      relocateOnCategoryPathChange: false,
      autoTmm: true,
      categoryPathsInManualMode: false,
      subcategoryTree: true,
      incompleteFolder: '/downloads/temp',
    })
    vi.mocked(qbt.createCategory).mockResolvedValue()
    renderScreen()
    const movies = screen.getByRole('combobox', { name: 'Movies category' })
    expect(await within(movies).findByRole('option', { name: 'Anime' })).toBeInTheDocument()
    vi.mocked(qbt.getCategories).mockImplementation(reload)
    await userEvent.click(screen.getByRole('button', { name: /^qBittorrent folders/ }))
    const sheet = screen.getByRole('dialog', { name: 'qBittorrent folders' })
    await userEvent.click(await within(sheet).findByRole('button', { name: 'New category' }))
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Name' }), 'Films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }))
    await within(sheet).findByRole('button', { name: 'New category' })
    await act(async () => {})
    const select = screen.getByRole('combobox', { name: 'Movies category', hidden: true })
    expect(select).toBeEnabled()
    expect(within(select).getByRole('option', { name: 'Anime', hidden: true })).toBeInTheDocument()
  })

  it('lists each category created in qBittorrent’s folders in the download defaults', async () => {
    vi.mocked(qbt.getFolders).mockResolvedValue({
      defaultPath: '/downloads',
      categories: [],
      categoryPaths: false,
      subcategories: true,
      relocateOnCategoryChange: true,
      downloadPath: false,
      relocateOnDefaultPathChange: false,
      relocateOnCategoryPathChange: false,
      autoTmm: true,
      categoryPathsInManualMode: false,
      subcategoryTree: true,
      incompleteFolder: '/downloads/temp',
    })
    vi.mocked(qbt.createCategory).mockResolvedValue()
    renderScreen()
    const movies = screen.getByRole('combobox', { name: 'Movies category' })
    expect(await within(movies).findByRole('option', { name: 'Anime' })).toBeInTheDocument()
    vi.mocked(qbt.getCategories).mockResolvedValue([{ name: 'Anime', savePath: '' }, { name: 'Films', savePath: '' }])
    await userEvent.click(screen.getByRole('button', { name: /^qBittorrent folders/ }))
    const sheet = screen.getByRole('dialog', { name: 'qBittorrent folders' })
    await userEvent.click(await within(sheet).findByRole('button', { name: 'New category' }))
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Name' }), 'Films')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }))
    expect(await within(screen.getByRole('combobox', { name: 'Movies category', hidden: true })).findByRole('option', { name: 'Films', hidden: true })).toBeInTheDocument()

    // And again for the next one.
    vi.mocked(qbt.getCategories).mockResolvedValue([{ name: 'Anime', savePath: '' }, { name: 'Films', savePath: '' }, { name: 'Cartoons', savePath: '' }])
    await userEvent.click(await within(sheet).findByRole('button', { name: 'New category' }))
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Name' }), 'Cartoons')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }))
    expect(await within(screen.getByRole('combobox', { name: 'Movies category', hidden: true })).findByRole('option', { name: 'Cartoons', hidden: true })).toBeInTheDocument()
  })

  it('comes back through the Settings tab to where the tab was left at once with the server’s settings fresh, without waiting for its checks', () => {
    // Nothing kept for the entry itself, which every test's router calls "default".
    sessionStorage.clear()
    forgetTabPlaces()
    saveTabPlace('/settings', { search: '', y: 500 })
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    vi.mocked(qbt.getAppVersion).mockReturnValue(new Promise(() => {}))
    sharedRequests.set<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY, SERVER_SETTINGS)
    renderScreen(TAB_RETURN)
    expect(scrollTo).toHaveBeenCalledWith(0, 500)
    expect(serverSettings.getServerSettings).not.toHaveBeenCalled()
  })

  type HeldSettings = ReturnType<typeof held<serverSettings.ServerSettings>>
  it.each([
    ['come', (answer: HeldSettings, settings: serverSettings.ServerSettings) => answer.resolve(settings)],
    ['failed', (answer: HeldSettings) => answer.reject(new Error('down'))],
  ])('comes back to where the tab was left at once, and again once the server’s settings asked again have %s (#667)', async (_, settle) => {
    sessionStorage.clear()
    forgetTabPlaces()
    saveTabPlace('/settings', { search: '', y: 500 })
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    // The page's answer, gone stale, as a minute on Downloads leaves it.
    vi.useFakeTimers({ toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const settings = SERVER_SETTINGS
    sharedRequests.set<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY, settings)
    vi.setSystemTime(Date.now() + serverSettings.SERVER_SETTINGS_FRESH_MS + 1)
    const answer = held<serverSettings.ServerSettings>()
    vi.mocked(serverSettings.getServerSettings).mockReturnValueOnce(answer.promise)
    renderScreen(TAB_RETURN)
    // The rows and switches that read them (Telegram, push, the Live Activity) come above the place with the answer.
    await act(async () => {})
    expect(scrollTo).toHaveBeenCalledWith(0, 500)
    scrollTo.mockClear()
    await act(async () => settle(answer, settings))
    expect(scrollTo).toHaveBeenCalledWith(0, 500)
  })

  it('warns that Prowlarr has no indexers, since search finds nothing then', async () => {
    vi.mocked(prowlarr.getProwlarrStatus).mockResolvedValue({ version: '1.24.3', indexers: 0 })
    renderScreen()
    expect(await within(connection('Prowlarr')).findByRole('status', { name: saying('Connected · no indexers') })).toBeInTheDocument()
    expect(aboutRow('Prowlarr indexers')).toHaveTextContent(/0$/)
  })

  describe('no peer connecting to qBittorrent (#799)', () => {
    const NONE = saying('Connected · no incoming connections')
    let page: ReturnType<typeof stubOnScreen>

    beforeEach(() => {
      page = stubOnScreen()
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ ...SERVER_SETTINGS, incoming: { hidden: false, publishedPort: 6881 } })
      noIncoming()
    })

    /** What the browser keeps of it, as the navigation's dot reads it. */
    const kept = () => renderHook(() => useIncoming()).result.current

    it('warns in qBittorrent’s card, whose link opens what to do on this install', async () => {
      vi.mocked(qbt.getListenPort).mockResolvedValue(6881)
      renderScreen()
      expect(await within(connection('qBittorrent')).findByRole('status', { name: NONE })).toBeInTheDocument()
      expect(qbt.getListenPort).not.toHaveBeenCalled()
      await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: 'What to do' }))
      const sheet = screen.getByRole('dialog', { name: 'Incoming connections' })
      expect(await within(sheet).findByText(/forward port 6881/)).toBeInTheDocument()
      // The package publishes the port, so only the router is left.
      expect(within(sheet).queryByText(/runs in a container/)).not.toBeInTheDocument()
      await userEvent.click(within(sheet).getByRole('button', { name: 'Got it' }))
      expect(screen.queryByRole('dialog', { name: 'Incoming connections' })).not.toBeInTheDocument()
    })

    it('says to open the port in the container too where the package doesn’t publish it', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ ...SERVER_SETTINGS, incoming: { hidden: false, publishedPort: null } })
      vi.mocked(qbt.getListenPort).mockResolvedValue(6881)
      renderScreen()
      await userEvent.click(await within(connection('qBittorrent')).findByRole('button', { name: 'What to do' }))
      expect(within(screen.getByRole('dialog', { name: 'Incoming connections' })).getByText(/runs in a container/)).toBeInTheDocument()
    })

    // Either answer may be the last the warning waits for.
    it.each(['qBittorrent’s check', 'the server’s settings'])('counts as seen once the whole warning was in view, not as the page opens, with %s in last', async (last) => {
      const { promise, resolve } = held()
      if (last === 'qBittorrent’s check') vi.mocked(qbt.getAppVersion).mockReturnValue(promise.then(() => '5.3.0'))
      else {
        const settings = await serverSettings.getServerSettings()
        vi.mocked(serverSettings.getServerSettings).mockReturnValue(promise.then(() => settings))
      }
      renderScreen()
      await act(async () => {})
      expect(screen.queryByRole('button', { name: 'What to do' })).not.toBeInTheDocument()
      resolve()
      const link = await within(connection('qBittorrent')).findByRole('button', { name: 'What to do' })
      expect(kept().seen).toBe(false)
      page.show(link, 1)
      expect(kept()).toEqual({ none: true, seen: true })
    })

    it('counts as seen while qBittorrent is checked again too, since the card goes on warning (#828)', async () => {
      renderScreen()
      await within(connection('qBittorrent')).findByRole('button', { name: 'What to do' })
      vi.mocked(qbt.getAppVersion).mockReturnValue(new Promise(() => {}))
      await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: 'Test' }))
      expect(kept().seen).toBe(false)
      page.show(within(connection('qBittorrent')).getByRole('button', { name: 'What to do' }), 1)
      expect(kept().seen).toBe(true)
    })

    it('keeps the warning the dot led to while the page’s stale settings are asked again, and when that fails', async () => {
      sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, await serverSettings.getServerSettings())
      const now = Date.now()
      vi.spyOn(Date, 'now').mockReturnValue(now + serverSettings.SERVER_SETTINGS_FRESH_MS)
      vi.mocked(serverSettings.getServerSettings).mockClear().mockRejectedValue(new TypeError('Failed to fetch'))
      renderScreen()
      expect(await within(connection('qBittorrent')).findByRole('status', { name: NONE })).toBeInTheDocument()
      await act(async () => {})
      expect(serverSettings.getServerSettings).toHaveBeenCalled()
      expect(within(connection('qBittorrent')).getByRole('status', { name: NONE })).toBeInTheDocument()
    })

    it('says why the check failed rather than warn, and isn’t seen by it', async () => {
      vi.mocked(qbt.getAppVersion).mockRejectedValue(new qbt.QbittorrentError('down', 502, 'certificate'))
      renderScreen()
      expect(await within(connection('qBittorrent')).findByRole('status', { name: saying(/certificate/) })).toBeInTheDocument()
      expect(within(connection('qBittorrent')).queryByRole('button', { name: 'What to do' })).not.toBeInTheDocument()
      expect(kept().seen).toBe(false)
    })

    it('says only Connected where the install can’t tell', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ ...SERVER_SETTINGS, incoming: { hidden: true, publishedPort: 6881 } })
      renderScreen()
      expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
      expect(await within(connection('qBittorrent')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'What to do' })).not.toBeInTheDocument()
    })
  })

  it('says why qBittorrent or Prowlarr didn’t answer its check, where the server could tell (#508)', async () => {
    vi.mocked(qbt.getAppVersion).mockRejectedValue(new qbt.QbittorrentError('down', 502, 'certificate'))
    vi.mocked(prowlarr.getProwlarrStatus).mockRejectedValue(new prowlarr.ProwlarrError('down', 502, 'unreachable', 'closed'))
    renderScreen()
    const qbittorrentWhy = 'Kinopeer’s server doesn’t trust qBittorrent’s certificate. Use its http:// address.'
    expect(await within(connection('qBittorrent')).findByRole('status', { name: saying(qbittorrentWhy) })).toBeInTheDocument()
    const prowlarrWhy = 'The connection closed without an answer: check the port, and http:// or https:// at the start.'
    expect(await within(connection('Prowlarr')).findByRole('status', { name: saying(prowlarrWhy) })).toBeInTheDocument()
  })

  it('explains failures and shows the service connected after Test', async () => {
    vi.mocked(prowlarr.getProwlarrStatus).mockRejectedValue(new prowlarr.ProwlarrSetupError(502, 'unauthorized'))
    vi.mocked(tmdb.checkTmdb).mockRejectedValue(new tmdb.TmdbKeyError(401))
    renderScreen()
    expect(await within(connection('Prowlarr')).findByRole('status', { name: saying('Not set up, or the API key was rejected') })).toBeInTheDocument()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('The API key is missing or invalid') })).toBeInTheDocument()

    // About has nothing to show for a service that fails, and says nothing of why.
    expect(aboutRow('Prowlarr version')).toHaveTextContent(/^Prowlarr version—Unknown$/)
    expect(aboutRow('Prowlarr indexers')).toHaveTextContent(/^Prowlarr indexers—Unknown$/)

    vi.mocked(prowlarr.getProwlarrStatus).mockResolvedValue({ version: '1.24.3', indexers: 1 })
    await userEvent.click(within(connection('Prowlarr')).getByRole('button', { name: 'Test' }))
    expect(await within(connection('Prowlarr')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    // About shows what Test's check answered.
    expect(aboutRow('Prowlarr version')).toHaveTextContent(/1\.24\.3$/)
    expect(aboutRow('Prowlarr indexers')).toHaveTextContent(/1$/)
  })

  it.each([
    { name: 'qBittorrent', called: [qbt.getAppVersion] },
    { name: 'Prowlarr', called: [prowlarr.getProwlarrStatus] },
    { name: 'TMDB', called: [tmdb.checkTmdb] },
  ])('checks only $name again on its Test', async ({ name, called }) => {
    // Loaded categories aren't asked again either, so the selects don't empty for a moment.
    const checks = [qbt.getAppVersion, qbt.getCategories, prowlarr.getProwlarrStatus, tmdb.checkTmdb]
    renderScreen()
    for (const row of ['qBittorrent', 'Prowlarr', 'TMDB']) {
      expect(await within(connection(row)).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    }
    expect(await within(screen.getByRole('combobox', { name: 'Movies category' })).findByRole('option', { name: 'Anime' })).toBeInTheDocument()
    for (const fn of checks) vi.mocked(fn).mockClear()

    await userEvent.click(within(connection(name)).getByRole('button', { name: 'Test' }))
    expect(await within(connection(name)).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    for (const fn of checks) expect(fn).toHaveBeenCalledTimes(called.some((c) => c === fn) ? 1 : 0)
  })

  describe('checked again (#828)', () => {
    const never = () => new Promise<never>(() => {})
    const icon = (name: string) => connection(name).querySelector('.ks-spin')

    it('keeps what each card said while Settings opened again checks it, only the icon turning, until the answer comes', async () => {
      const answer = held<prowlarr.ProwlarrStatus>()
      vi.mocked(prowlarr.getProwlarrStatus).mockResolvedValueOnce({ version: '1.24.3', indexers: 0 }).mockReturnValueOnce(answer.promise)
      vi.mocked(tmdb.checkTmdb).mockRejectedValueOnce(new Error('down')).mockImplementation(never)
      const first = renderScreen()
      const warned = (await within(connection('Prowlarr')).findByRole('status', { name: saying(/^Connected/) })).textContent!
      const failed = await within(connection('TMDB')).findByRole('status', { name: saying('TMDB isn’t answering') })
      expect(failed).toHaveClass('c-err')
      first.unmount()

      renderScreen()
      const card = connection('Prowlarr')
      expect(card).toHaveClass('is-warn')
      expect(within(card).getByText(warned)).toBeInTheDocument()
      expect(icon('Prowlarr')).toBeInTheDocument()
      expect(within(card).getByRole('button', { name: 'Test' })).toBeDisabled()
      expect(connection('TMDB')).toHaveClass('is-err')
      expect(within(connection('TMDB')).getByText('TMDB isn’t answering')).toBeInTheDocument()
      expect(icon('TMDB')).toBeInTheDocument()
      expect(within(connection('TMDB')).getByRole('button', { name: 'Test' })).toBeDisabled()

      await act(async () => answer.resolve({ version: '1.24.3', indexers: 2 }))
      expect(within(card).getByRole('status')).toHaveTextContent(/^Connected$/)
      expect(icon('Prowlarr')).not.toBeInTheDocument()
      expect(within(card).getByRole('button', { name: 'Test' })).toBeEnabled()
    })

    it('has a screen reader hear that it’s checking on Test, then the answer again though it’s the same', async () => {
      renderScreen()
      const status = await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })
      const before = status.firstElementChild
      const answer = held<void>()
      vi.mocked(tmdb.checkTmdb).mockReturnValueOnce(answer.promise)
      await userEvent.click(within(connection('TMDB')).getByRole('button', { name: 'Test' }))
      expect(within(status).getByText('Connected')).toHaveAttribute('aria-hidden', 'true')
      expect(within(status).getByText('Checking…')).toHaveClass('sr-only')

      await act(async () => answer.resolve())
      expect(status).toHaveTextContent(/^Connected$/)
      expect(within(status).getByText('Connected')).not.toHaveAttribute('aria-hidden')
      // An element of its own, so the live region reads it as new.
      expect(status.firstElementChild).not.toBe(before)
    })

    it('says a failure in place of a good answer', async () => {
      renderScreen()
      await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })
      vi.mocked(tmdb.checkTmdb).mockRejectedValueOnce(new Error('down'))
      await userEvent.click(within(connection('TMDB')).getByRole('button', { name: 'Test' }))
      expect(await within(connection('TMDB')).findByRole('status', { name: saying('TMDB isn’t answering') })).toBeInTheDocument()
      expect(icon('TMDB')).not.toBeInTheDocument()
    })

    it('has the rows the server’s settings bring from the first render, and when they don’t come', async () => {
      const settings: serverSettings.ServerSettings = {
        ...SERVER_SETTINGS,
        auth: { enabled: true, source: 'saved' },
        notifications: true,
        telegram: { bot: 'kinopeer_home_bot', chat: { name: 'Alex', type: 'private' }, refused: null },
        liveActivity: { device: 'KP7Q2M', refused: null },
      }
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings)
      vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
      const first = renderScreen()
      await screen.findByRole('status', { name: saying(/^Sends to/) })
      first.unmount()

      const now = Date.now()
      vi.spyOn(Date, 'now').mockReturnValue(now + serverSettings.SERVER_SETTINGS_FRESH_MS)
      const again = held<serverSettings.ServerSettings>()
      vi.mocked(serverSettings.getServerSettings).mockReturnValue(again.promise)
      renderScreen()
      const shown = () => {
        expect(within(connection('Telegram')).getByText(/^Sends to/)).toBeInTheDocument()
        expect(connection('Live Activity')).toBeInTheDocument()
        expect(screen.getByRole('switch', { name: 'Notify when finished' })).toBeInTheDocument()
        expect(screen.getByRole('region', { name: 'Sign-in' })).toBeInTheDocument()
      }
      shown()
      await act(async () => again.reject(new Error('down')))
      shown()
    })
  })

  it("can't Test a service while it is being checked", async () => {
    vi.mocked(prowlarr.getProwlarrStatus).mockReturnValue(new Promise(() => {}))
    renderScreen()
    expect(await within(connection('qBittorrent')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    expect(within(connection('Prowlarr')).getByRole('status', { name: saying('Checking…') })).toBeInTheDocument()
    expect(within(connection('Prowlarr')).getByRole('button', { name: 'Test' })).toBeDisabled()
    expect(within(connection('qBittorrent')).getByRole('button', { name: 'Test' })).toBeEnabled()
  })

  it('cancels the checks still running when the screen closes', async () => {
    const running = new Promise<never>(() => {})
    vi.mocked(qbt.getAppVersion).mockReturnValue(running)
    vi.mocked(prowlarr.getProwlarrStatus).mockReturnValue(running)
    vi.mocked(tmdb.checkTmdb).mockReturnValue(running)
    const { unmount } = renderScreen()
    const checks = [qbt.getAppVersion, prowlarr.getProwlarrStatus, tmdb.checkTmdb]
    await waitFor(() => {
      for (const check of checks) expect(vi.mocked(check).mock.lastCall?.[0]?.aborted).toBe(false)
    })

    unmount()
    for (const check of checks) expect(vi.mocked(check).mock.lastCall?.[0]?.aborted).toBe(true)
  })

  it('cancels loading the categories when the screen closes', async () => {
    vi.mocked(qbt.getCategories).mockReturnValue(new Promise(() => {}))
    const { unmount } = renderScreen()
    await waitFor(() => expect(vi.mocked(qbt.getCategories).mock.lastCall?.[0]?.aborted).toBe(false))

    unmount()
    expect(vi.mocked(qbt.getCategories).mock.lastCall?.[0]?.aborted).toBe(true)
  })

  it('says Kinopeer’s key is used, offers the user’s own, and drops the mention once it’s saved', async () => {
    const shared = { tmdb: { configured: true, source: 'shared', fallback: 'shared' }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null } as const
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(shared)
    vi.mocked(serverSettings.saveTmdbKey).mockImplementation(keeps({ ...shared, tmdb: { configured: true, source: 'saved', fallback: null } }, 'tmdb'))
    renderScreen()

    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected · Kinopeer’s key') })).toBeInTheDocument()
    await userEvent.click(within(connection('TMDB')).getByRole('button', { name: 'Use your own TMDB key' }))
    const sheet = screen.getByRole('dialog', { name: 'TMDB key' })
    await userEvent.type(within(sheet).getByLabelText('API key or read access token'), 'abc123')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    expect(within(connection('TMDB')).getByRole('button', { name: 'Change TMDB key' })).toBeInTheDocument()
  })

  it('goes back from a saved TMDB key to Kinopeer’s and checks the connection again', async () => {
    const saved = { tmdb: { configured: true, source: 'saved', fallback: 'shared' }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null } as const
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(saved)
    vi.mocked(serverSettings.forgetTmdbKey).mockImplementation(keeps({ ...saved, tmdb: { configured: true, source: 'shared', fallback: 'shared' } }, 'tmdb'))
    renderScreen()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    vi.mocked(tmdb.checkTmdb).mockClear()

    await userEvent.click(within(connection('TMDB')).getByRole('button', { name: 'Change TMDB key' }))
    const sheet = screen.getByRole('dialog', { name: 'TMDB key' })
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Use Kinopeer’s key' }))

    expect(await findToastOnPage('Using Kinopeer’s TMDB key')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: saying('TMDB key saved') })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'TMDB key' })).not.toBeInTheDocument()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected · Kinopeer’s key') })).toBeInTheDocument()
    expect(within(connection('TMDB')).getByRole('button', { name: 'Use your own TMDB key' })).toBeInTheDocument()
    expect(tmdb.checkTmdb).toHaveBeenCalledTimes(1)
  })

  it('goes back to Kinopeer’s TMDB key when the sheet was closed before the answer', async () => {
    const saved = { tmdb: { configured: true, source: 'saved', fallback: 'shared' }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null } as const
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(saved)
    let finish = (_settings: serverSettings.ServerSettings) => {}
    vi.mocked(serverSettings.forgetTmdbKey).mockReturnValue(kept(new Promise((resolve) => (finish = resolve)), 'tmdb'))
    renderScreen()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()

    await userEvent.click(within(connection('TMDB')).getByRole('button', { name: 'Change TMDB key' }))
    const sheet = screen.getByRole('dialog', { name: 'TMDB key' })
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Use Kinopeer’s key' }))
    // Escape: the browser cancels the modal <dialog>, which jsdom doesn't do on a key press.
    fireEvent(sheet, new Event('cancel', { cancelable: true }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'TMDB key' })).not.toBeInTheDocument())

    act(() => finish({ ...saved, tmdb: { configured: true, source: 'shared', fallback: 'shared' } }))

    expect(await findToastOnPage('Using Kinopeer’s TMDB key')).toBeInTheDocument()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected · Kinopeer’s key') })).toBeInTheDocument()
  })

  it('goes back to the server’s TMDB key when it has TMDB_API_KEY', async () => {
    const saved = { tmdb: { configured: true, source: 'saved', fallback: 'env' }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null } as const
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(saved)
    vi.mocked(serverSettings.forgetTmdbKey).mockImplementation(keeps({ ...saved, tmdb: { configured: true, source: 'env', fallback: 'env' } }, 'tmdb'))
    renderScreen()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()

    await userEvent.click(within(connection('TMDB')).getByRole('button', { name: 'Change TMDB key' }))
    await userEvent.click(await within(screen.getByRole('dialog', { name: 'TMDB key' })).findByRole('button', { name: 'Use the server’s key' }))

    expect(await findToastOnPage('Using the server’s TMDB key')).toBeInTheDocument()
    expect(within(connection('TMDB')).getByRole('button', { name: 'Change TMDB key' })).toBeInTheDocument()
  })

  it.each([
    ['nothing to fall back on', { configured: true, source: 'saved', fallback: null }],
    ['the key in use is the server’s', { configured: true, source: 'env', fallback: 'env' }],
  ] as const)('doesn’t offer to forget the TMDB key with %s', async (_name, status) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ tmdb: status, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null })
    renderScreen()
    // Let the settings load, so the button's absence isn't only the moment before they arrive.
    await waitFor(() => expect(serverSettings.getServerSettings).toHaveBeenCalled())
    await act(() => Promise.all(vi.mocked(serverSettings.getServerSettings).mock.results.map((result) => result.value)))

    await userEvent.click(within(connection('TMDB')).getByRole('button', { name: 'Change TMDB key' }))
    const sheet = screen.getByRole('dialog', { name: 'TMDB key' })
    expect(within(sheet).getByLabelText('API key or read access token')).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: /^Use .* key$/ })).not.toBeInTheDocument()
  })

  it('changes the TMDB key and checks the connection again', async () => {
    vi.mocked(tmdb.checkTmdb).mockRejectedValue(new tmdb.TmdbKeyError(401))
    vi.mocked(serverSettings.saveTmdbKey).mockImplementation(keeps({ tmdb: { configured: true, source: 'saved', fallback: null }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null }, 'tmdb'))
    renderScreen()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('The API key is missing or invalid') })).toBeInTheDocument()
    expect(await within(connection('Prowlarr')).findByRole('status', { name: saying(/^Connected/) })).toBeInTheDocument()
    expect(await within(connection('qBittorrent')).findByRole('status', { name: saying(/^Connected/) })).toBeInTheDocument()
    vi.mocked(qbt.getAppVersion).mockClear()
    vi.mocked(prowlarr.getProwlarrStatus).mockClear()

    vi.mocked(tmdb.checkTmdb).mockResolvedValue()
    await userEvent.click(within(connection('TMDB')).getByRole('button', { name: 'Change TMDB key' }))
    const sheet = screen.getByRole('dialog', { name: 'TMDB key' })
    await userEvent.type(within(sheet).getByLabelText('API key or read access token'), 'abc123')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(serverSettings.saveTmdbKey).toHaveBeenCalledWith('abc123')
    expect(await findToastOnPage('TMDB key saved')).toBeInTheDocument()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    expect(qbt.getAppVersion).not.toHaveBeenCalled()
    expect(prowlarr.getProwlarrStatus).not.toHaveBeenCalled()
  })

  it('changes the Prowlarr key and checks the connection again', async () => {
    vi.mocked(prowlarr.getProwlarrStatus).mockRejectedValue(new prowlarr.ProwlarrSetupError(503, 'not-configured'))
    vi.mocked(serverSettings.saveProwlarrKey).mockImplementation(keeps({ tmdb: { configured: true, source: 'saved', fallback: null }, prowlarr: { configured: true, source: 'saved', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null }, 'prowlarr'))
    renderScreen()
    expect(await within(connection('Prowlarr')).findByRole('status', { name: saying('Not set up, or the API key was rejected') })).toBeInTheDocument()

    vi.mocked(prowlarr.getProwlarrStatus).mockResolvedValue({ version: '1.24.3', indexers: 2 })
    await userEvent.click(within(connection('Prowlarr')).getByRole('button', { name: 'Change Prowlarr key' }))
    const sheet = screen.getByRole('dialog', { name: 'Prowlarr key' })
    await userEvent.type(within(sheet).getByLabelText('Prowlarr API key'), 'abc123')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(await findToastOnPage('Prowlarr key saved')).toBeInTheDocument()
    expect(await within(connection('Prowlarr')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()

    // The settings the save answered with are what the sheet goes by now, without loading them again.
    await userEvent.click(within(connection('Prowlarr')).getByRole('button', { name: 'Change Prowlarr key' }))
    expect(within(screen.getByRole('dialog', { name: 'Prowlarr key' })).getByRole('button', { name: 'Use the server’s key' })).toBeInTheDocument()
  })

  it.each([
    ['the address saved from the app', { source: 'saved', url: 'http://prowlarr.test:9696' }, 'Prowlarr’s address answers, but not like Prowlarr. Check the address and its port.'],
    ['PROWLARR_URL', { source: 'env' }, 'The Prowlarr address on the Kinopeer server answers, but not like Prowlarr. Check PROWLARR_URL.'],
  ] as const)('names %s when it answers but isn’t Prowlarr', async (_name, address, message) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ tmdb: { configured: true, source: 'saved', fallback: null }, prowlarr: { configured: true, source: 'saved', serverKey: false, address }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null })
    vi.mocked(serverSettings.saveProwlarrKey).mockRejectedValue(new serverSettings.SettingsError(502, 'not-prowlarr'))
    renderScreen()
    await userEvent.click(await within(connection('Prowlarr')).findByRole('button', { name: 'Change Prowlarr key' }))
    const sheet = screen.getByRole('dialog', { name: 'Prowlarr key' })
    await userEvent.type(within(sheet).getByLabelText('Prowlarr API key'), 'abc123')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await within(sheet).findByRole('alert', { name: saying(message) })).toBeInTheDocument()
  })

  it("goes back from a saved Prowlarr key to the server's and checks the connection again", async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'saved', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: null,
    })
    vi.mocked(serverSettings.forgetProwlarrKey).mockImplementation(keeps({
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: null,
    }, 'prowlarr'))
    renderScreen()
    expect(await within(connection('Prowlarr')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    expect(aboutRow('Prowlarr indexers')).toHaveTextContent(/2$/)

    vi.mocked(prowlarr.getProwlarrStatus).mockResolvedValue({ version: '1.24.3', indexers: 1 })
    await userEvent.click(within(connection('Prowlarr')).getByRole('button', { name: 'Change Prowlarr key' }))
    const sheet = screen.getByRole('dialog', { name: 'Prowlarr key' })
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Use the server’s key' }))

    expect(await findToastOnPage('Using the server’s Prowlarr key')).toBeInTheDocument()
    expect(screen.queryByText('Prowlarr key saved')).not.toBeInTheDocument()
    // Checked again with the server's key, which sees another set of indexers.
    await waitFor(() => expect(aboutRow('Prowlarr indexers')).toHaveTextContent(/1$/))
    expect(within(connection('Prowlarr')).getByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    // The settings it answered with say the server's key is in use, so the sheet opened again doesn't offer it.
    await userEvent.click(within(connection('Prowlarr')).getByRole('button', { name: 'Change Prowlarr key' }))
    expect(within(screen.getByRole('dialog', { name: 'Prowlarr key' })).queryByRole('button', { name: 'Use the server’s key' })).not.toBeInTheDocument()
  })

  // Each change bumps its check's key; the same change twice in a row bumps it twice, so a counter that only
  // left 0 once (a key that changed for the first change alone) can't pass.
  it('checks TMDB again after each change of its key, two saves in a row after a forget too', async () => {
    const saved = { tmdb: { configured: true, source: 'saved', fallback: 'shared' }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null } as const
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(saved)
    vi.mocked(serverSettings.forgetTmdbKey).mockImplementation(keeps({ ...saved, tmdb: { configured: true, source: 'shared', fallback: 'shared' } }, 'tmdb'))
    vi.mocked(serverSettings.saveTmdbKey).mockImplementation(keeps(saved, 'tmdb'))
    renderScreen()
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    vi.mocked(tmdb.checkTmdb).mockClear()

    await userEvent.click(within(connection('TMDB')).getByRole('button', { name: 'Change TMDB key' }))
    await userEvent.click(await within(screen.getByRole('dialog', { name: 'TMDB key' })).findByRole('button', { name: 'Use Kinopeer’s key' }))
    await waitFor(() => expect(tmdb.checkTmdb).toHaveBeenCalledTimes(1))
    const save = async (row: string, checks: number) => {
      await userEvent.click(await within(connection('TMDB')).findByRole('button', { name: row }))
      const sheet = screen.getByRole('dialog', { name: 'TMDB key' })
      await userEvent.type(within(sheet).getByLabelText('API key or read access token'), 'abc123')
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(tmdb.checkTmdb).toHaveBeenCalledTimes(checks))
    }
    await save('Use your own TMDB key', 2)
    await save('Change TMDB key', 3)
  })

  it('checks Prowlarr again after each change of its key, two saves in a row after a forget too', async () => {
    const saved = { tmdb: { configured: true, source: 'saved', fallback: null }, prowlarr: { configured: true, source: 'saved', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads: null } as const
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(saved)
    vi.mocked(serverSettings.forgetProwlarrKey).mockImplementation(keeps({ ...saved, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } } }, 'prowlarr'))
    vi.mocked(serverSettings.saveProwlarrKey).mockImplementation(keeps(saved, 'prowlarr'))
    renderScreen()
    expect(await within(connection('Prowlarr')).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    vi.mocked(prowlarr.getProwlarrStatus).mockClear()

    await userEvent.click(within(connection('Prowlarr')).getByRole('button', { name: 'Change Prowlarr key' }))
    await userEvent.click(await within(screen.getByRole('dialog', { name: 'Prowlarr key' })).findByRole('button', { name: 'Use the server’s key' }))
    await waitFor(() => expect(prowlarr.getProwlarrStatus).toHaveBeenCalledTimes(1))
    for (const checks of [2, 3]) {
      await userEvent.click(await within(connection('Prowlarr')).findByRole('button', { name: 'Change Prowlarr key' }))
      const sheet = screen.getByRole('dialog', { name: 'Prowlarr key' })
      await userEvent.type(within(sheet).getByLabelText('Prowlarr API key'), 'abc123')
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(prowlarr.getProwlarrStatus).toHaveBeenCalledTimes(checks))
    }
  })

  it("doesn't offer the server's Prowlarr key when the server has none", async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'saved', serverKey: false, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: null,
    })
    renderScreen()
    // Let the settings load, so the button's absence isn't only the moment before they arrive.
    await waitFor(() => expect(serverSettings.getServerSettings).toHaveBeenCalled())
    await act(() => Promise.all(vi.mocked(serverSettings.getServerSettings).mock.results.map((result) => result.value)))

    await userEvent.click(within(connection('Prowlarr')).getByRole('button', { name: 'Change Prowlarr key' }))
    const sheet = screen.getByRole('dialog', { name: 'Prowlarr key' })
    expect(within(sheet).getByLabelText('Prowlarr API key')).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: 'Use the server’s key' })).not.toBeInTheDocument()
  })

  it("shows the versions of Kinopeer, qBittorrent and Prowlarr and Prowlarr's indexers from the connection checks", async () => {
    renderScreen()
    expect(aboutRow('Kinopeer version')).toHaveTextContent(__APP_VERSION__)
    await waitFor(() => expect(aboutRow('qBittorrent version')).toHaveTextContent(/^qBittorrent version5\.3\.0$/))
    await waitFor(() => expect(aboutRow('Prowlarr version')).toHaveTextContent(/^Prowlarr version1\.24\.3$/))
    expect(aboutRow('Prowlarr indexers')).toHaveTextContent(/^Prowlarr indexers2$/)
    // Asked once, by Connections: About starts no checks of its own.
    expect(qbt.getAppVersion).toHaveBeenCalledTimes(1)
    expect(prowlarr.getProwlarrStatus).toHaveBeenCalledTimes(1)
  })

  describe('the allowed addresses (#745)', () => {
    const HOSTS: serverSettings.AllowedHostsStatus = { any: false, env: [], saved: ['.tail1234.ts.net'], refused: [] }
    const section = () => screen.queryByRole('region', { name: 'Allowed addresses' })

    it('shows them from the page’s answer, before it’s asked again', () => {
      sharedRequests.set<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY, { ...SERVER_SETTINGS, allowedHosts: HOSTS })
      renderScreen()
      expect(within(section()!).getByText('.tail1234.ts.net')).toBeInTheDocument()
    })

    it('shows the section from the first render with the page’s answer gone stale, while it asks again', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      onTestFinished(() => {
        vi.useRealTimers()
      })
      sharedRequests.set<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY, { ...SERVER_SETTINGS, allowedHosts: HOSTS })
      vi.setSystemTime(Date.now() + serverSettings.SERVER_SETTINGS_FRESH_MS + 1)
      vi.mocked(serverSettings.getServerSettings).mockReturnValue(new Promise(() => {}))
      renderScreen()
      expect(section()).toBeInTheDocument()
      await waitFor(() => expect(serverSettings.getServerSettings).toHaveBeenCalled())
    })

    it('leaves the section out where the server lets every address in, as Umbrel’s package does', () => {
      sharedRequests.set<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY, { ...SERVER_SETTINGS, allowedHosts: { ...HOSTS, any: true } })
      renderScreen()
      expect(screen.getByRole('region', { name: 'Privacy' })).toBeInTheDocument()
      expect(section()).not.toBeInTheDocument()
    })

    it('leaves it out once the server answers without them, as one that can’t read settings.json does, though the page’s answer had them', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      onTestFinished(() => {
        vi.useRealTimers()
      })
      sharedRequests.set<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY, { ...SERVER_SETTINGS, allowedHosts: HOSTS })
      vi.setSystemTime(Date.now() + serverSettings.SERVER_SETTINGS_FRESH_MS + 1)
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(SERVER_SETTINGS)
      renderScreen()
      expect(section()).toBeInTheDocument()
      await waitFor(() => expect(section()).not.toBeInTheDocument())
    })

    it('leaves it out in the WebUI build, which has no server of its own', () => {
      vi.stubGlobal('__WEBUI__', true)
      sharedRequests.set<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY, { ...SERVER_SETTINGS, allowedHosts: HOSTS })
      renderScreen()
      expect(section()).not.toBeInTheDocument()
    })
  })

  describe('the update check (#715)', () => {
    const about = () => within(screen.getByRole('region', { name: 'About' }))
    const privacy = () => within(screen.getByRole('region', { name: 'Privacy' }))

    it('says the newer version in About and offers its switch in Privacy, from the page’s answer before it’s asked again', () => {
      sharedRequests.set<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY, { ...SERVER_SETTINGS, updates: UPDATE_FOUND })
      renderScreen()
      expect(about().getByText('Version 1.5.0 is available')).toBeInTheDocument()
      expect(about().getByText('docker compose pull && docker compose up -d')).toBeInTheDocument()
      expect(privacy().getByRole('switch', { name: 'Check for new versions' })).toBeChecked()
    })

    // Whether the server checks is its environment's, so an older answer still says it, and the
    // switch isn't added under the telemetry's once the new one comes (a layout shift).
    it('shows the switch and the version from the first render with the page’s answer gone stale, while it asks again', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      onTestFinished(() => {
        vi.useRealTimers()
      })
      sharedRequests.set<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY, { ...SERVER_SETTINGS, updates: UPDATE_FOUND })
      vi.setSystemTime(Date.now() + serverSettings.SERVER_SETTINGS_FRESH_MS + 1)
      vi.mocked(serverSettings.getServerSettings).mockReturnValue(new Promise(() => {}))
      renderScreen()
      expect(privacy().getByRole('switch', { name: 'Check for new versions' })).toBeInTheDocument()
      expect(about().getByText('Version 1.5.0 is available')).toBeInTheDocument()
      await waitFor(() => expect(serverSettings.getServerSettings).toHaveBeenCalled())
    })

    it('says no version while none is newer, keeping the switch', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ ...SERVER_SETTINGS, updates: { ...UPDATE_FOUND, available: null } })
      renderScreen()
      expect(await privacy().findByRole('switch', { name: 'Check for new versions' })).toBeInTheDocument()
      expect(about().queryByText(/is available/)).not.toBeInTheDocument()
    })

    it('offers neither where the server checks for no updates', async () => {
      renderScreen()
      await waitFor(() => expect(serverSettings.getServerSettings).toHaveBeenCalled())
      expect(await privacy().findByRole('switch', { name: 'Usage statistics' })).toBeInTheDocument()
      expect(privacy().queryByRole('switch', { name: 'Check for new versions' })).not.toBeInTheDocument()
      expect(about().queryByText(/is available/)).not.toBeInTheDocument()
    })

    it('offers both in the WebUI build, with its own way to update (#716)', () => {
      vi.stubGlobal('__WEBUI__', true)
      sharedRequests.set<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY, { ...SERVER_SETTINGS, updates: { ...UPDATE_FOUND, install: 'webui' } })
      renderScreen()
      expect(privacy().getByRole('switch', { name: 'Check for new versions' })).toBeChecked()
      expect(about().getByText('Version 1.5.0 is available')).toBeInTheDocument()
      expect(about().getByText(/download kinopeer-webui.zip from the release/)).toBeInTheDocument()
      expect(about().getByText('unzip -o kinopeer-webui.zip')).toBeInTheDocument()
    })
  })

  it('shows no versions in About while the services are being checked', async () => {
    const running = new Promise<never>(() => {})
    vi.mocked(qbt.getAppVersion).mockReturnValue(running)
    vi.mocked(prowlarr.getProwlarrStatus).mockReturnValue(running)
    renderScreen()
    expect(await within(connection('Prowlarr')).findByRole('status', { name: saying('Checking…') })).toBeInTheDocument()
    for (const label of ['qBittorrent version', 'Prowlarr version', 'Prowlarr indexers']) {
      expect(aboutRow(label)).toHaveTextContent(new RegExp(`^${label}—Unknown$`))
    }
  })

  it.each([
    ['as on Umbrel', { auth: { enabled: false } }],
    ['with a server before it', {}],
  ] as const)('has no sign-in section without Kinopeer’s own login, %s', async (_, login) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
      tmdb: { configured: true, source: 'shared', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: null,
      ...login,
    })
    renderScreen()
    // Something only the settings answer shows: it's in.
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected · Kinopeer’s key') })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Sign-in' })).not.toBeInTheDocument()
  })

  it('shows its sign-in section from the first render with the page’s answer gone stale, while it asks again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, {
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: null,
      auth: { enabled: true, source: 'saved' },
    } satisfies serverSettings.ServerSettings)
    vi.setSystemTime(Date.now() + serverSettings.SERVER_SETTINGS_FRESH_MS + 1)
    vi.mocked(serverSettings.getServerSettings).mockReturnValue(new Promise(() => {}))
    renderScreen()
    // Whether the login is on is the server's environment's, so an older answer still says it,
    // and the section isn't added under the rows once the new one comes (a layout shift).
    expect(screen.getByRole('region', { name: 'Sign-in' })).toBeInTheDocument()
    await waitFor(() => expect(serverSettings.getServerSettings).toHaveBeenCalled())
  })

  it('changes Kinopeer’s password in a sheet and says the other devices are signed out', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ ...(await serverSettings.getServerSettings()), auth: { enabled: true, source: 'saved' } })
    vi.mocked(auth.changePassword).mockResolvedValue()
    renderScreen()
    const section = await screen.findByRole('region', { name: 'Sign-in' })
    expect(within(section).queryByText(/KINOPEER_PASSWORD/)).not.toBeInTheDocument()
    const change = within(section).getByRole('button', { name: /^Change password/ })
    expect(within(section).queryByRole('button', { name: /^Sign out when idle/ })).not.toBeInTheDocument()
    expect(within(change).getByText('Change password')).toBeInTheDocument()
    expect(within(change).getByText('Other devices will need to sign in again')).toBeInTheDocument()
    // Closed without changing anything.
    await userEvent.click(change)
    fireEvent(screen.getByRole('dialog', { name: 'Change password' }), new Event('cancel', { cancelable: true }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change password' })).not.toBeInTheDocument())
    expect(auth.changePassword).not.toHaveBeenCalled()

    await userEvent.click(change)

    const sheet = screen.getByRole('dialog', { name: 'Change password' })
    await userEvent.type(within(sheet).getByLabelText('Current password'), 'correct horse')
    await userEvent.type(within(sheet).getByLabelText('New password'), 'battery staple')
    await userEvent.type(within(sheet).getByLabelText('Repeat the password'), 'battery staple')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Change password' }))

    expect(auth.changePassword).toHaveBeenCalledExactlyOnceWith('correct horse', 'battery staple')
    expect(await findToastOnPage('Password changed. Other devices will need to sign in again.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change password' })).not.toBeInTheDocument())
  })

  it('says a password from KINOPEER_PASSWORD is changed on the server, and still signs out', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ ...(await serverSettings.getServerSettings()), auth: { enabled: true, source: 'env' } })
    vi.mocked(auth.signOut).mockResolvedValue()
    renderScreen()
    const section = await screen.findByRole('region', { name: 'Sign-in' })
    expect(within(section).queryByRole('button', { name: /^Change password/ })).not.toBeInTheDocument()
    expect(within(section).getByText('The password is set on the server (KINOPEER_PASSWORD), so it’s changed there.')).toBeInTheDocument()

    const signOut = within(section).getByRole('button', { name: /^Sign out/ })
    expect(within(signOut).getByText('Sign out')).toBeInTheDocument()
    expect(within(signOut).getByText('On this device')).toBeInTheDocument()
    await userEvent.click(signOut)
    expect(auth.signOut).toHaveBeenCalledOnce()
  })

  it('says when signing out failed', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ ...(await serverSettings.getServerSettings()), auth: { enabled: true, source: 'saved' } })
    vi.mocked(auth.signOut).mockRejectedValue(new auth.AuthError(502))
    renderScreen()
    const section = await screen.findByRole('region', { name: 'Sign-in' })
    await userEvent.click(within(section).getByRole('button', { name: /^Sign out/ }))
    expect(await findToastOnPage('Couldn’t sign out. Try again.')).toBeInTheDocument()
  })

  it.each([
    ['changing the password', async (section: HTMLElement) => {
      vi.mocked(auth.changePassword).mockRejectedValue(new auth.AuthError(409, 'auth-off'))
      await userEvent.click(within(section).getByRole('button', { name: /^Change password/ }))
      const sheet = screen.getByRole('dialog', { name: 'Change password' })
      await userEvent.type(within(sheet).getByLabelText('Current password'), 'correct horse')
      await userEvent.type(within(sheet).getByLabelText('New password'), 'battery staple')
      await userEvent.type(within(sheet).getByLabelText('Repeat the password'), 'battery staple')
      await userEvent.click(within(sheet).getByRole('button', { name: 'Change password' }))
    }],
    ['signing out', async (section: HTMLElement) => {
      vi.mocked(auth.signOut).mockRejectedValue(new auth.AuthError(409, 'auth-off'))
      await userEvent.click(within(section).getByRole('button', { name: /^Sign out/ }))
    }],
  ])('drops the Sign-in section when the server turned its login off since Settings opened (%s)', async (_, use) => {
    const settings = { ...(await serverSettings.getServerSettings()), auth: { enabled: true, source: 'saved' } as const }
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings)
    renderScreen()
    await use(await screen.findByRole('region', { name: 'Sign-in' }))

    expect(await findToastOnPage('Kinopeer’s sign-in was turned off on the server.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Sign-in' })).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog', { name: 'Change password' })).not.toBeInTheDocument()
    expect(screen.queryByText('Couldn’t sign out. Try again.')).not.toBeInTheDocument()
    // The page's answer says so too, so Settings opened again doesn't offer the section.
    expect(sharedRequests.peek(serverSettings.SERVER_SETTINGS_KEY, Infinity)?.data).toEqual({ ...settings, auth: { enabled: false } })
  })

  it('keeps a save that landed while signing out was on its way when the server answers its login is off', async () => {
    const settings = { ...(await serverSettings.getServerSettings()), auth: { enabled: true, source: 'saved' } as const }
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings)
    let refuse = () => {}
    vi.mocked(auth.signOut).mockReturnValue(new Promise((_, reject) => (refuse = () => reject(new auth.AuthError(409, 'auth-off')))))
    renderScreen()
    await userEvent.click(within(await screen.findByRole('region', { name: 'Sign-in' })).getByRole('button', { name: /^Sign out/ }))
    // A save from an earlier visit lands meanwhile: TMDB is on Kinopeer's key now.
    const saved = { ...settings, tmdb: { configured: true, source: 'shared', fallback: null } } satisfies serverSettings.ServerSettings
    act(() => sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, saved))
    await act(async () => refuse())

    await waitFor(() => expect(screen.queryByRole('region', { name: 'Sign-in' })).not.toBeInTheDocument())
    expect(sharedRequests.peek(serverSettings.SERVER_SETTINGS_KEY, Infinity)?.data).toEqual({ ...saved, auth: { enabled: false } })
    expect(await within(connection('TMDB')).findByRole('status', { name: saying('Connected · Kinopeer’s key') })).toBeInTheDocument()
  })

  it('keeps no answer of its own when the login was turned off while the page’s next answer is on its way', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const stale = {
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: null,
      auth: { enabled: true, source: 'saved' },
    } satisfies serverSettings.ServerSettings
    sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, stale)
    vi.setSystemTime(Date.now() + serverSettings.SERVER_SETTINGS_FRESH_MS + 1)
    let answer: (settings: serverSettings.ServerSettings) => void = () => {}
    vi.mocked(serverSettings.getServerSettings).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    vi.mocked(auth.signOut).mockRejectedValue(new auth.AuthError(409, 'auth-off'))
    renderScreen()
    await userEvent.click(within(screen.getByRole('region', { name: 'Sign-in' })).getByRole('button', { name: /^Sign out/ }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Sign-in' })).not.toBeInTheDocument())

    // The answer on its way says the login is off itself, and becomes the page's.
    const fresh = { ...stale, auth: { enabled: false } } satisfies serverSettings.ServerSettings
    await act(async () => answer(fresh))
    expect(sharedRequests.peek(serverSettings.SERVER_SETTINGS_KEY, Infinity)?.data).toBe(fresh)
    expect(screen.queryByRole('region', { name: 'Sign-in' })).not.toBeInTheDocument()
  })

  it('confirms clearing the cache', async () => {
    vi.mocked(matches.clearGuesses).mockResolvedValue({})
    renderScreen()
    await userEvent.click(screen.getByRole('button', { name: /Clear cache/ }))
    expect(await screen.findByRole('status', { name: saying('Cache cleared') })).toBeInTheDocument()
    // Beside it only in the WebUI build: Kinopeer's server has no qBittorrent interface to switch to.
    expect(screen.queryByRole('button', { name: /Switch to qBittorrent’s interface/ })).not.toBeInTheDocument()
  })

  it('opens at its Privacy section when sent from Downloads’ line about telemetry, once the server’s settings have come, and not when come back to', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    onTestFinished(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    })
    const answer = held<serverSettings.ServerSettings>()
    const settings = await serverSettings.getServerSettings()
    vi.mocked(serverSettings.getServerSettings).mockReturnValueOnce(answer.promise)
    renderWithRouter(
      <>
        <HistoryButtons />
        <EntryState />
        <Routes>
          <Route
            path="/"
            element={
              <>
                <Link to="/settings">Settings</Link>
                <Link to="/settings" state={{ privacy: true } satisfies SettingsLocationState}>
                  Privacy settings
                </Link>
              </>
            }
          />
          <Route path="/settings" element={<SettingsScreen signIn={serverSettings.saveQbittorrentLogin} />} />
        </Routes>
      </>,
    )
    await userEvent.click(screen.getByRole('link', { name: 'Privacy settings' }))
    // The rows that read the server's settings, above Privacy, aren't there yet.
    await act(async () => {})
    expect(scrollIntoView).not.toHaveBeenCalled()
    await act(async () => answer.resolve(settings))
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledOnce())
    expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByRole('heading', { name: 'Privacy' }))
    // The entry forgets it, so a reload, which keeps the entry's state, keeps where the page was left.
    expect(screen.getByRole('status', { name: 'Entry state' })).toHaveTextContent('null')
    // Back, then Forward to it, and Settings opened any other way: where the page was left, or the top.
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await userEvent.click(screen.getByRole('button', { name: 'Forward' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await userEvent.click(screen.getByRole('link', { name: 'Settings' }))
    expect(screen.getByRole('heading', { name: 'Privacy' })).toBeInTheDocument()
    await act(async () => {})
    expect(scrollIntoView).toHaveBeenCalledOnce()
  })

  it('opens the TMDB key sheet when sent from a screen that needs the key', async () => {
    renderScreen({ editTmdbKey: true })
    expect(screen.getByRole('dialog', { name: 'TMDB key' })).toBeInTheDocument()
  })

  it('saves download defaults', async () => {
    renderScreen()
    const movies = screen.getByRole('combobox', { name: 'Movies category' })
    expect(await within(movies).findByRole('option', { name: 'Automatic (Movies)' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Series category' })).toHaveDisplayValue('Automatic (TV Shows)')

    await userEvent.selectOptions(movies, 'Anime')
    await userEvent.click(screen.getByRole('switch', { name: 'Start paused' }))
    await userEvent.click(screen.getByRole('switch', { name: 'First and last pieces first' }))
    expect(getSettings()).toMatchObject({ movieCategory: 'Anime', startPaused: true, sequential: false, firstLastPieces: true })
    expect(screen.getByText(/the same on every device/)).toBeInTheDocument()
  })

  it('loads the categories when Test finds qBittorrent back', async () => {
    vi.mocked(qbt.getAppVersion).mockRejectedValue(new Error('offline'))
    vi.mocked(qbt.getCategories).mockRejectedValue(new Error('offline'))
    renderScreen()
    expect(await within(connection('qBittorrent')).findByRole('status', { name: saying('qBittorrent isn’t answering') })).toBeInTheDocument()
    const movies = screen.getByRole('combobox', { name: 'Movies category' })
    expect(movies).toBeDisabled()

    vi.mocked(qbt.getAppVersion).mockResolvedValue('5.3.0')
    vi.mocked(qbt.getCategories).mockResolvedValue([{ name: 'Movies', savePath: '/data/movies' }])
    await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: 'Test' }))
    expect(await within(movies).findByRole('option', { name: 'Automatic (Movies)' })).toBeInTheDocument()
    expect(movies).toBeEnabled()
  })

  it('loads the categories on a Test pressed while they are still loading and then fail', async () => {
    let fail: (error: Error) => void = () => {}
    vi.mocked(qbt.getCategories).mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
    renderScreen()
    expect(await within(connection('qBittorrent')).findByRole('status', { name: saying(/^Connected/) })).toBeInTheDocument()
    await waitFor(() => expect(qbt.getCategories).toHaveBeenCalled())

    await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: 'Test' }))
    expect(await within(connection('qBittorrent')).findByRole('status', { name: saying(/^Connected/) })).toBeInTheDocument()
    await act(async () => fail(new Error('offline')))
    const movies = screen.getByRole('combobox', { name: 'Movies category' })
    expect(await within(movies).findByRole('option', { name: 'Automatic (Movies)' })).toBeInTheDocument()
    expect(movies).toBeEnabled()
  })

  it('says the connections in a new language without checking them again', async () => {
    renderScreen()
    for (const name of ['qBittorrent', 'Prowlarr', 'TMDB']) {
      expect(await within(connection(name)).findByRole('status', { name: saying('Connected') })).toBeInTheDocument()
    }
    const checks = [qbt.getAppVersion, prowlarr.getProwlarrStatus, tmdb.checkTmdb]
    for (const fn of checks) vi.mocked(fn).mockClear()

    const language = screen.getByRole('radiogroup', { name: 'Language' })
    await userEvent.click(within(language).getByRole('radio', { name: 'Русский' }))
    const connections = screen.getByRole('region', { name: 'Подключения' })
    expect(within(connections).getAllByRole('status', { name: saying('Подключено') })).toHaveLength(3)
    // The checks' answers don't depend on the language, so a new one asks nothing again.
    for (const fn of checks) expect(fn).not.toHaveBeenCalled()
  })

  it("shows the download defaults the server keeps, set on another device", async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: { tvCategory: 'Anime', sequential: true, firstLastPieces: true },
    })
    renderScreen()
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Sequential download' })).toBeChecked())
    expect(screen.getByRole('switch', { name: 'First and last pieces first' })).toBeChecked()
    // The categories load once qBittorrent's check passes.
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Series category' })).toHaveDisplayValue('Anime'))
    expect(screen.getByRole('switch', { name: 'Start paused' })).not.toBeChecked()
  })

  it('chooses the TMDB language', async () => {
    renderScreen()
    const group = screen.getByRole('radiogroup', { name: 'Titles and descriptions' })
    expect(within(group).getByRole('radio', { name: 'Auto' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(within(group).getByRole('radio', { name: 'Русский' }))
    expect(getSettings().tmdbLanguage).toBe('ru-RU')
  })

  it("follows the browser's language until another language is chosen, and again after System", async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US'])
    renderScreen()
    const group = () => screen.getByRole('radiogroup', { name: /^(Language|Язык)$/ })
    expect(within(group()).getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true')

    await userEvent.click(within(group()).getByRole('radio', { name: 'Русский' }))
    expect(within(group()).getByRole('radio', { name: 'Русский' })).toHaveAttribute('aria-checked', 'true')

    await userEvent.click(within(group()).getByRole('radio', { name: 'Системный' }))
    expect(screen.getByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument()
    expect(within(group()).getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true')
  })

  it("says when the language chosen can't be loaded, and stays in the one shown", async () => {
    renderScreen()
    russianUnreachable()
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Language' })).getByRole('radio', { name: 'Русский' }))
    expect(await findToastOnPage(/^Couldn’t load this language\./)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument()
  })

  it('explains how to add the app to the Dock in Safari on a Mac', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    )
    renderScreen()
    await userEvent.click(screen.getByRole('button', { name: /Install app/ }))
    expect(screen.getByRole('dialog', { name: 'Add to Dock' })).toHaveTextContent('Choose “Add to Dock”')
  })

  it('links to Ideas, a bug report and the source code, each in a new tab and saying so', () => {
    renderScreen()
    const about = screen.getByRole('region', { name: 'About' })
    const links: [RegExp, string][] = [
      [/Suggest an idea.*\(opens in a new tab\)/, IDEAS_URL],
      [/Report a bug.*\(opens in a new tab\)/, BUG_REPORT_URL],
      [/Kinopeer on GitHub.*\(opens in a new tab\)/, REPO_URL],
    ]
    for (const [name, href] of links) {
      const link = within(about).getByRole('link', { name })
      expect(link).toHaveAttribute('href', href)
      expect(link).toHaveAttribute('target', '_blank')
    }
  })

  it('credits TMDB with its logo, and keeps the notice in English on a Russian screen', async () => {
    await i18n.changeLanguage('ru')
    renderScreen()
    const about = screen.getByRole('region', { name: 'О приложении' })
    expect(within(about).getByRole('img', { name: 'TMDB' })).toBeInTheDocument()
    expect(about).toHaveTextContent('Данные о фильмах и сериалах и постеры берутся из TMDB.')
    // The notice's wording is locales.test.ts's; here, that it's marked as English for screen readers.
    expect(within(about).getByText(i18n.t('settings.tmdbNotice'))).toHaveAttribute('lang', 'en')
  })

  it('says in Privacy that nothing is sent while the server answers without the switches, as it does when it can’t read settings.json', async () => {
    renderScreen()
    const privacy = screen.getByRole('region', { name: 'Privacy' })
    expect(await within(privacy).findByText(/^Kinopeer can’t read its settings file/)).toBeInTheDocument()
  })

  it('says no such thing in Privacy before the settings answer, nor once they say the switches', async () => {
    const answer = held<serverSettings.ServerSettings>()
    vi.mocked(serverSettings.getServerSettings).mockReturnValue(answer.promise)
    renderScreen()
    const privacy = screen.getByRole('region', { name: 'Privacy' })
    expect(within(privacy).getByText(/^Neither tells what you search for/)).toBeInTheDocument()
    await act(async () => answer.resolve({
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
      qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      downloads: null,
      telemetry: { errors: { on: true, source: null }, usage: { on: true, source: null }, installId: null, noticed: true, dismissed: true },
    }))
    expect(within(privacy).getByText(/^Neither tells what you search for/)).toBeInTheDocument()
    expect(within(privacy).queryByText(/can’t read its settings file/)).not.toBeInTheDocument()
  })

  it('has no install row where the app can\'t be installed', () => {
    renderScreen()
    expect(screen.queryByRole('button', { name: /Install app/ })).not.toBeInTheDocument()
  })

  describe('addresses from the app', () => {
    const qbtUrl = 'http://192.168.1.10:8080'
    const prowlarrUrl = 'http://192.168.1.10:9696'
    function fromApp(
      prowlarrAddress: serverSettings.AddressStatus = { source: 'saved', url: prowlarrUrl },
      auth: serverSettings.ServerSettings['auth'] = { enabled: true, source: 'saved' },
    ): serverSettings.ServerSettings {
      return {
        tmdb: { configured: true, source: 'shared', fallback: null },
        prowlarr: { configured: true, source: 'saved', serverKey: false, address: prowlarrAddress },
        qbittorrent: { configured: true, source: 'saved', address: { source: 'saved', url: qbtUrl }, username: 'admin' },
        downloads: null,
        auth,
      }
    }
    const hintFromApp = 'An address set on the Kinopeer server wins and can’t be changed here. One entered here is checked before it’s kept.'
    const hintFromServer = 'Service addresses are set in the Kinopeer server configuration.'
    const changeQbittorrent = 'Change qBittorrent address and login'
    const qbittorrentSheet = 'qBittorrent connection'
    const changeProwlarr = 'Change Prowlarr address and key'
    const prowlarrSheet = 'Prowlarr connection'

    it('changes qBittorrent’s address and login in a sheet that starts at the saved address, then checks it again', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
      const saved = fromApp()
      saved.qbittorrent.address = { source: 'saved', url: 'http://192.168.1.20:8080' }
      vi.mocked(serverSettings.saveQbittorrentLogin).mockImplementation(keeps(saved, 'qbittorrent'))
      renderScreen()
      expect(await screen.findByText(hintFromApp)).toBeInTheDocument()
      await waitFor(() => expect(qbt.getCategories).toHaveBeenCalledOnce())
      await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: changeQbittorrent }))

      const sheet = screen.getByRole('dialog', { name: qbittorrentSheet })
      const address = within(sheet).getByLabelText('qBittorrent address')
      expect(address).toHaveValue(qbtUrl)
      await userEvent.clear(address)
      await userEvent.type(address, 'http://192.168.1.20:8080')
      await userEvent.type(within(sheet).getByLabelText('Username'), 'admin')
      await userEvent.type(within(sheet).getByLabelText('Password'), 'secret')
      // The row's check at the new address is still on its way when the categories are asked.
      vi.mocked(qbt.getAppVersion).mockReturnValue(new Promise(() => {}))
      await userEvent.click(within(sheet).getByRole('button', { name: 'Connect' }))

      expect(serverSettings.saveQbittorrentLogin).toHaveBeenCalledWith('admin', 'secret', 'http://192.168.1.20:8080')
      expect(await findToastOnPage('qBittorrent connection saved')).toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: qbittorrentSheet })).not.toBeInTheDocument()
      // The row and the categories come from the qBittorrent at the new address.
      await waitFor(() => expect(qbt.getAppVersion).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(qbt.getCategories).toHaveBeenCalledTimes(2))

      // And again after the next save, the sheet starting at the address the server now keeps.
      await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: changeQbittorrent }))
      expect(within(screen.getByRole('dialog', { name: qbittorrentSheet })).getByLabelText('qBittorrent address')).toHaveValue('http://192.168.1.20:8080')
      await userEvent.click(within(screen.getByRole('dialog', { name: qbittorrentSheet })).getByRole('button', { name: 'Connect' }))
      await waitFor(() => expect(qbt.getCategories).toHaveBeenCalledTimes(3))
    })

    it('offers none of the old qBittorrent’s categories while the new address’s load is on its way, nor after it fails', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
      vi.mocked(serverSettings.saveQbittorrentLogin).mockImplementation(keeps(fromApp(), 'qbittorrent'))
      renderScreen()
      const movies = screen.getByRole('combobox', { name: 'Movies category' })
      await within(movies).findByRole('option', { name: 'Anime' })
      let fail: (error: unknown) => void = () => {}
      vi.mocked(qbt.getCategories).mockReturnValue(new Promise((_, reject) => (fail = reject)))
      await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: changeQbittorrent }))
      const sheet = screen.getByRole('dialog', { name: qbittorrentSheet })
      await userEvent.click(within(sheet).getByRole('button', { name: 'Connect' }))
      await waitFor(() => expect(vi.mocked(qbt.getCategories).mock.calls.length).toBeGreaterThan(1))
      const select = screen.getByRole('combobox', { name: 'Movies category' })
      expect(select).toBeDisabled()
      expect(within(select).queryByRole('option', { name: 'Anime' })).not.toBeInTheDocument()
      await act(async () => fail(new qbt.QbittorrentError('qBittorrent responded 500', 500)))
      expect(screen.getByRole('combobox', { name: 'Movies category' })).toBeDisabled()
      expect(within(screen.getByRole('combobox', { name: 'Movies category' })).queryByRole('option', { name: 'Anime' })).not.toBeInTheDocument()
    })

    it.each([
      [qbittorrentSheet, 'qBittorrent', changeQbittorrent],
      [prowlarrSheet, 'Prowlarr', changeProwlarr],
    ])('closes the %s sheet on Escape', async (sheetName, row, button) => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
      renderScreen()
      await userEvent.click(await within(connection(row)).findByRole('button', { name: button }))
      // Escape: the browser cancels the modal <dialog>, which jsdom doesn't do on a key press.
      fireEvent(screen.getByRole('dialog', { name: sheetName }), new Event('cancel', { cancelable: true }))
      expect(screen.queryByRole('dialog', { name: sheetName })).not.toBeInTheDocument()
    })

    it('closes the sheet, says so and shows the settings asked again when the environment set qBittorrent’s address meanwhile', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
      vi.mocked(serverSettings.saveQbittorrentLogin)
        .mockImplementationOnce(keeps(fromApp(), 'qbittorrent'))
        .mockRejectedValueOnce(new serverSettings.SettingsError(409, 'env-address'))
      renderScreen()
      const change = async () => {
        await userEvent.click(await within(connection('qBittorrent')).findByRole('button', { name: changeQbittorrent }))
        await userEvent.click(within(screen.getByRole('dialog', { name: qbittorrentSheet })).getByRole('button', { name: 'Connect' }))
      }
      // A save first, whose settings the screen shows until it asks again.
      await change()
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
        ...fromApp(),
        qbittorrent: { configured: true, source: 'saved', address: { source: 'env' } },
      })
      await waitFor(() => expect(qbt.getAppVersion).toHaveBeenCalledTimes(2))
      await change()
      await waitFor(() => expect(screen.queryByRole('dialog', { name: qbittorrentSheet })).not.toBeInTheDocument())
      expect(await findToastOnPage('qBittorrent’s address is now set on the Kinopeer server (QBITTORRENT_URL), which wins over one from the app.')).toBeInTheDocument()
      // The row is checked at the environment's address.
      await waitFor(() => expect(qbt.getAppVersion).toHaveBeenCalledTimes(3))
      await waitFor(() => expect(serverSettings.getServerSettings).toHaveBeenCalledTimes(2))
      await waitFor(() =>
        expect(within(connection('qBittorrent')).queryByRole('button', { name: changeQbittorrent })).not.toBeInTheDocument(),
      )
    })

    it('saves qBittorrent’s address when the sheet was closed before the answer, and says so', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
      let answer = (_settings: serverSettings.ServerSettings) => {}
      vi.mocked(serverSettings.saveQbittorrentLogin).mockReturnValue(kept(new Promise((resolve) => (answer = resolve)), 'qbittorrent'))
      renderScreen()
      await userEvent.click(await within(connection('qBittorrent')).findByRole('button', { name: changeQbittorrent }))
      const sheet = screen.getByRole('dialog', { name: qbittorrentSheet })
      await userEvent.click(within(sheet).getByRole('button', { name: 'Connect' }))
      // Escape: the browser cancels the modal <dialog>, which jsdom doesn't do on a key press.
      fireEvent(sheet, new Event('cancel', { cancelable: true }))
      expect(screen.queryByRole('dialog', { name: qbittorrentSheet })).not.toBeInTheDocument()

      await act(async () => answer(fromApp()))
      expect(await findToastOnPage('qBittorrent connection saved')).toBeInTheDocument()
      await waitFor(() => expect(qbt.getAppVersion).toHaveBeenCalledTimes(2))
    })

    it('shows the qBittorrent address saved while Settings was left and opened again (#545)', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
      const saved = fromApp()
      saved.qbittorrent.address = { source: 'saved', url: 'http://192.168.1.20:8080' }
      let answer = () => {}
      vi.mocked(serverSettings.saveQbittorrentLogin).mockReturnValue(
        new Promise((resolve) => {
          // As the real client does: the save's answer becomes the page's settings.
          answer = () => {
            sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, saved)
            resolve(saved)
          }
        }),
      )
      const first = renderScreen()
      await userEvent.click(await within(connection('qBittorrent')).findByRole('button', { name: changeQbittorrent }))
      const sheet = screen.getByRole('dialog', { name: qbittorrentSheet })
      await userEvent.clear(within(sheet).getByLabelText('qBittorrent address'))
      await userEvent.type(within(sheet).getByLabelText('qBittorrent address'), 'http://192.168.1.20:8080')
      await userEvent.click(within(sheet).getByRole('button', { name: 'Connect' }))
      first.unmount()

      // Opened again within the minute, before the save settles.
      renderScreen()
      await within(connection('qBittorrent')).findByRole('button', { name: changeQbittorrent })
      await act(async () => answer())

      await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: changeQbittorrent }))
      expect(within(screen.getByRole('dialog', { name: qbittorrentSheet })).getByLabelText('qBittorrent address')).toHaveValue('http://192.168.1.20:8080')
    })

    it('changes Prowlarr’s address with its key, the sheet starting at the saved address', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
      vi.mocked(serverSettings.saveProwlarrKey).mockImplementation(keeps(fromApp(), 'prowlarr'))
      renderScreen()
      await userEvent.click(await within(connection('Prowlarr')).findByRole('button', { name: changeProwlarr }))
      const sheet = screen.getByRole('dialog', { name: prowlarrSheet })
      expect(within(sheet).getByLabelText('Prowlarr address')).toHaveValue(prowlarrUrl)
      await userEvent.type(within(sheet).getByLabelText('Prowlarr API key'), 'abc123')
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
      expect(serverSettings.saveProwlarrKey).toHaveBeenCalledWith('abc123', prowlarrUrl)
      expect(await findToastOnPage('Prowlarr address and key saved')).toBeInTheDocument()
    })

    it('says the environment’s address wins and asks the settings again when it set Prowlarr’s meanwhile', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
      vi.mocked(serverSettings.saveProwlarrKey)
        .mockImplementationOnce(keeps(fromApp(), 'prowlarr'))
        .mockRejectedValueOnce(new serverSettings.SettingsError(409, 'env-address'))
      renderScreen()
      const save = async () => {
        await userEvent.click(await within(connection('Prowlarr')).findByRole('button', { name: changeProwlarr }))
        const sheet = screen.getByRole('dialog', { name: prowlarrSheet })
        await userEvent.type(within(sheet).getByLabelText('Prowlarr API key'), 'abc123')
        await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
      }
      // A save first, whose settings the screen shows until it asks again.
      await save()
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp({ source: 'env' }))
      await save()

      const envAddress = saying('Prowlarr’s address is now set on the Kinopeer server (PROWLARR_URL), which wins over one from the app.')
      expect(await screen.findByRole('alert', { name: envAddress })).toBeInTheDocument()
      // The settings asked again: the sheet asks for the key alone, and Prowlarr is checked again.
      expect(await screen.findByRole('dialog', { name: 'Prowlarr key' })).toBeInTheDocument()
      expect(screen.queryByLabelText('Prowlarr address')).not.toBeInTheDocument()
      await waitFor(() => expect(prowlarr.getProwlarrStatus).toHaveBeenCalledTimes(3))
    })

    it('checks Prowlarr again after each save of its key once the environment’s address won, two in a row too', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
      vi.mocked(serverSettings.saveProwlarrKey)
        .mockImplementation(keeps(fromApp({ source: 'env' }), 'prowlarr'))
        .mockRejectedValueOnce(new serverSettings.SettingsError(409, 'env-address'))
      renderScreen()
      await userEvent.click(await within(connection('Prowlarr')).findByRole('button', { name: changeProwlarr }))
      await waitFor(() => expect(prowlarr.getProwlarrStatus).toHaveBeenCalledTimes(1))
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp({ source: 'env' }))
      const sheet = screen.getByRole('dialog', { name: prowlarrSheet })
      await userEvent.type(within(sheet).getByLabelText('Prowlarr API key'), 'abc123')
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(prowlarr.getProwlarrStatus).toHaveBeenCalledTimes(2))

      // The sheet stays, asking for the key alone now; each save from it checks again.
      const keySheet = await screen.findByRole('dialog', { name: 'Prowlarr key' })
      await userEvent.clear(within(keySheet).getByLabelText('Prowlarr API key'))
      await userEvent.type(within(keySheet).getByLabelText('Prowlarr API key'), 'def456')
      await userEvent.click(within(keySheet).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(prowlarr.getProwlarrStatus).toHaveBeenCalledTimes(3))
      await userEvent.click(await within(connection('Prowlarr')).findByRole('button', { name: 'Change Prowlarr key' }))
      const again = screen.getByRole('dialog', { name: 'Prowlarr key' })
      await userEvent.type(within(again).getByLabelText('Prowlarr API key'), 'ghi789')
      await userEvent.click(within(again).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(prowlarr.getProwlarrStatus).toHaveBeenCalledTimes(4))
    })

    it('asks for Prowlarr’s address where the server has none, onboarding’s step having been skipped', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp({ source: null }))
      renderScreen()
      await userEvent.click(await within(connection('Prowlarr')).findByRole('button', { name: changeProwlarr }))
      expect(within(screen.getByRole('dialog', { name: prowlarrSheet })).getByLabelText('Prowlarr address')).toHaveValue('')
    })

    it('changes only Prowlarr’s key, and qBittorrent nothing, where the environment sets their addresses', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
        ...fromApp({ source: 'env' }),
        qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      })
      renderScreen()
      expect(await screen.findByText(hintFromServer)).toBeInTheDocument()
      await userEvent.click(await within(connection('Prowlarr')).findByRole('button', { name: 'Change Prowlarr key' }))
      expect(within(screen.getByRole('dialog', { name: 'Prowlarr key' })).queryByLabelText('Prowlarr address')).not.toBeInTheDocument()
      expect(within(connection('qBittorrent')).queryByRole('button', { name: changeQbittorrent })).not.toBeInTheDocument()
    })

    it('says one is from the app while Prowlarr’s is the environment’s', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp({ source: 'env' }))
      renderScreen()
      expect(await screen.findByText(hintFromApp)).toBeInTheDocument()
      expect(await within(connection('qBittorrent')).findByRole('button', { name: changeQbittorrent })).toBeInTheDocument()
      expect(within(connection('Prowlarr')).getByRole('button', { name: 'Change Prowlarr key' })).toBeInTheDocument()
    })

    it('says one is from the app while qBittorrent’s is the environment’s', async () => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
        ...fromApp(),
        qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
      })
      renderScreen()
      expect(await screen.findByText(hintFromApp)).toBeInTheDocument()
      expect(await within(connection('Prowlarr')).findByRole('button', { name: changeProwlarr })).toBeInTheDocument()
      expect(within(connection('qBittorrent')).queryByRole('button', { name: changeQbittorrent })).not.toBeInTheDocument()
    })

    it.each([
      ['Kinopeer’s own login is off', { enabled: false } as const],
      ['the server is older and says nothing of it', undefined],
    ])('changes no address when %s, since the server would refuse one', async (_name, auth) => {
      vi.mocked(serverSettings.getServerSettings).mockResolvedValue({ ...fromApp(), auth })
      renderScreen()
      expect(await within(connection('Prowlarr')).findByRole('button', { name: 'Change Prowlarr key' })).toBeInTheDocument()
      expect(within(connection('qBittorrent')).queryByRole('button', { name: changeQbittorrent })).not.toBeInTheDocument()
      expect(screen.getByText(hintFromServer)).toBeInTheDocument()
    })

    describe('qBittorrent’s own password (#800)', () => {
      const setPassword = 'Set qBittorrent’s password'
      const passwordSheet = 'qBittorrent password'
      async function fill(sheet: HTMLElement) {
        await userEvent.type(within(sheet).getByLabelText('Current qBittorrent password'), 'tmpPass1')
        await userEvent.type(within(sheet).getByLabelText('New password'), 'battery staple')
        await userEvent.type(within(sheet).getByLabelText('Repeat the password'), 'battery staple')
        await userEvent.click(within(sheet).getByRole('button', { name: 'Set password' }))
      }

      it('sets it from the connection’s sheet, with Back to the login, and says so once it’s set', async () => {
        vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
        vi.mocked(serverSettings.setQbittorrentPassword).mockResolvedValue()
        renderScreen()
        await userEvent.click(await within(connection('qBittorrent')).findByRole('button', { name: changeQbittorrent }))
        await userEvent.click(within(screen.getByRole('dialog', { name: qbittorrentSheet })).getByRole('button', { name: 'Set a permanent password' }))

        const sheet = screen.getByRole('dialog', { name: passwordSheet })
        // For the browser's password manager: qBittorrent's username, so it doesn't fill Kinopeer's own password here.
        expect(sheet.querySelector('input[autocomplete="username"]')).toHaveValue('admin')
        await userEvent.click(within(sheet).getByRole('button', { name: 'Back' }))
        const login = screen.getByRole('dialog', { name: qbittorrentSheet })
        // The login is the sheet's first view: nothing to go back to.
        expect(within(login).queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
        await userEvent.click(within(login).getByRole('button', { name: 'Set a permanent password' }))
        await fill(screen.getByRole('dialog', { name: passwordSheet }))

        expect(serverSettings.setQbittorrentPassword).toHaveBeenCalledExactlyOnceWith('tmpPass1', 'battery staple')
        expect(await findToastOnPage('qBittorrent’s password is set. Kinopeer signs in with it from now on.')).toBeInTheDocument()
        expect(screen.queryByRole('dialog', { name: passwordSheet })).not.toBeInTheDocument()
        // Opened again, the sheet starts at the address and login.
        await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: changeQbittorrent }))
        expect(screen.getByRole('dialog', { name: qbittorrentSheet })).toBeInTheDocument()
      })

      it('opens the form at once where only the login is the app’s, the address the environment’s', async () => {
        const settings = fromApp()
        settings.qbittorrent.address = { source: 'env' }
        vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings)
        renderScreen()
        await userEvent.click(await within(connection('qBittorrent')).findByRole('button', { name: setPassword }))
        const sheet = screen.getByRole('dialog', { name: passwordSheet })
        expect(within(sheet).queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
        expect(within(sheet).getByLabelText('Current qBittorrent password')).toBeInTheDocument()
      })

      it('asks for the login in the sheet when Kinopeer couldn’t keep the new password, without its address where the environment sets it', async () => {
        const settings = fromApp()
        settings.qbittorrent.address = { source: 'env' }
        vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings)
        vi.mocked(serverSettings.setQbittorrentPassword).mockRejectedValue(new serverSettings.SettingsError(500, 'not-kept'))
        vi.mocked(serverSettings.saveQbittorrentLogin).mockImplementation(keeps(settings, 'qbittorrent'))
        renderScreen()
        await userEvent.click(await within(connection('qBittorrent')).findByRole('button', { name: setPassword }))
        await fill(screen.getByRole('dialog', { name: passwordSheet }))

        const sheet = await screen.findByRole('dialog', { name: qbittorrentSheet })
        expect(within(sheet).getByRole('alert', { name: saying(/Kinopeer couldn’t keep it/) })).toBeInTheDocument()
        expect(within(sheet).queryByLabelText('qBittorrent address')).not.toBeInTheDocument()
        // Not offered again until the login works.
        expect(within(sheet).queryByRole('button', { name: 'Set a permanent password' })).not.toBeInTheDocument()
        await userEvent.type(within(sheet).getByLabelText('Username'), 'admin')
        await userEvent.type(within(sheet).getByLabelText('Password'), 'battery staple')
        await userEvent.click(within(sheet).getByRole('button', { name: 'Connect' }))
        expect(serverSettings.saveQbittorrentLogin).toHaveBeenCalledWith('admin', 'battery staple')
        expect(await findToastOnPage('qBittorrent connection saved')).toBeInTheDocument()
      })

      it('says when qBittorrent refused Kinopeer’s login on the way, and forgets it once the sheet opens again', async () => {
        vi.mocked(serverSettings.getServerSettings).mockResolvedValue(fromApp())
        vi.mocked(serverSettings.setQbittorrentPassword).mockRejectedValue(new serverSettings.SettingsError(409, 'login-rejected'))
        renderScreen()
        await userEvent.click(await within(connection('qBittorrent')).findByRole('button', { name: changeQbittorrent }))
        await userEvent.click(within(screen.getByRole('dialog', { name: qbittorrentSheet })).getByRole('button', { name: 'Set a permanent password' }))
        await fill(screen.getByRole('dialog', { name: passwordSheet }))

        const sheet = await screen.findByRole('dialog', { name: qbittorrentSheet })
        expect(within(sheet).getByRole('alert', { name: saying(/didn’t accept the login Kinopeer has, so the password wasn’t changed/) })).toBeInTheDocument()
        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
        await waitFor(() => expect(screen.queryByRole('dialog', { name: qbittorrentSheet })).not.toBeInTheDocument())

        // Opened again: the login as it is, the offer back, the refusal gone with the sheet.
        await userEvent.click(within(connection('qBittorrent')).getByRole('button', { name: changeQbittorrent }))
        const again = screen.getByRole('dialog', { name: qbittorrentSheet })
        expect(within(again).queryByRole('alert')).not.toBeInTheDocument()
        expect(within(again).getByRole('button', { name: 'Set a permanent password' })).toBeInTheDocument()
      })

      it.each([
        ['the environment sets the login', { ...fromApp(), qbittorrent: { configured: true, source: 'env' as const, address: { source: 'env' as const } } }],
        ['Kinopeer’s own login is off', { ...fromApp(), qbittorrent: { configured: true, source: 'saved' as const, address: { source: 'env' as const } }, auth: { enabled: false as const } }],
      ])('isn’t offered where %s', async (_, settings) => {
        vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings)
        renderScreen()
        await within(connection('qBittorrent')).findByRole('status', { name: saying('Connected') })
        // The answer is in: the TMDB card's button reads its shared key, which only the answer says.
        await within(connection('TMDB')).findByRole('button', { name: 'Use your own TMDB key' })
        expect(within(connection('qBittorrent')).queryByRole('button', { name: setPassword })).not.toBeInTheDocument()
      })
    })
  })
})

describe('SettingsScreen: Telegram', () => {
  const chatRefused = 'Telegram didn’t deliver to “Alex”: the bot was blocked or removed from it. Send the bot /start and choose the chat again.'
  const sendTest = async (sheet: HTMLElement) => userEvent.click(within(sheet).getByRole('button', { name: 'Send a test message' }))

  const settings = (telegram?: serverSettings.TelegramStatus): serverSettings.ServerSettings => ({
    tmdb: { configured: true, source: 'saved', fallback: null },
    prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
    qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
    downloads: null,
    telegram,
    notifications: Boolean(telegram?.chat),
  })
  const CONNECTED: serverSettings.TelegramStatus = { bot: 'kinopeer_home_bot', chat: { name: 'Alex', type: 'private' }, refused: null }

  it.each([
    ['set up', CONNECTED, true],
    ['with no chat yet', { ...CONNECTED, chat: null }, false],
  ])('offers Notify when finished among the download defaults only with Telegram %s', async (_name, telegram, offered) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(telegram))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    renderScreen()
    const defaults = screen.getByRole('region', { name: 'Download defaults' })
    await waitFor(() => within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' }))
    expect(within(defaults).getByRole('switch', { name: 'First and last pieces first' })).toBeInTheDocument()
    expect(within(defaults).queryAllByRole('switch', { name: 'Notify when finished' })).toHaveLength(offered ? 1 : 0)
  })

  it('saves Notify when finished as a download default, off until turned on', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    renderScreen()
    const notify = await screen.findByRole('switch', { name: 'Notify when finished' })
    expect(notify).not.toBeChecked()
    await userEvent.click(notify)
    expect(getSettings().notify).toBe(true)
    expect(serverSettings.saveDownloadDefaults).toHaveBeenCalledWith({ notify: true })
  })

  it.each([
    ['with a channel', CONNECTED],
    ['without a channel', undefined],
  ])('saves Name files for a media server as a download default, off until turned on, %s', async (_name, telegram) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(telegram))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    renderScreen()
    const defaults = screen.getByRole('region', { name: 'Download defaults' })
    // Once the server's settings have answered, with a channel's Notify switch beside it or none.
    await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })
    expect(within(defaults).queryAllByRole('switch', { name: 'Notify when finished' })).toHaveLength(telegram ? 1 : 0)
    const names = within(defaults).getByRole('switch', { name: 'Name files for a media server' })
    expect(names).not.toBeChecked()
    await userEvent.click(names)
    expect(getSettings().mediaNames).toBe(true)
    expect(serverSettings.saveDownloadDefaults).toHaveBeenCalledWith({ mediaNames: true })
  })

  it('saves the TMDB id in folder names with the download defaults, off until turned on', async () => {
    renderScreen()
    const defaults = screen.getByRole('region', { name: 'Download defaults' })
    const ids = within(defaults).getByRole('switch', { name: 'Add the TMDB id to folder names' })
    expect(ids).not.toBeChecked()
    expect(ids).toHaveAccessibleDescription('With the id, media servers find the right title more reliably, as in “Dune (2021) {tmdb-438631}”.')
    await userEvent.click(ids)
    expect(ids).toBeChecked()
    expect(getSettings().tmdbIds).toBe(true)
    expect(serverSettings.saveDownloadDefaults).toHaveBeenCalledWith({ tmdbIds: true })
  })

  it('has no Telegram card for a server that doesn’t know Telegram', async () => {
    renderScreen()
    await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })
    const connections = screen.getByRole('region', { name: 'Connections' })
    expect(within(connections).queryByRole('button', { name: 'Set up' })).not.toBeInTheDocument()
    expect(within(connections).queryByRole('button', { name: 'Change Telegram notifications' })).not.toBeInTheDocument()
  })

  it('offers to set Telegram up, asking Telegram nothing, and saves a token from its sheet', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings({ bot: null, chat: null, refused: null }))
    vi.mocked(serverSettings.saveTelegramToken).mockImplementation(keeps(settings({ bot: 'kinopeer_home_bot', chat: null, refused: null }), 'telegram'))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    renderScreen()
    const card = await waitFor(() => connection('Telegram'))
    expect(within(card).getByRole('status')).toHaveTextContent('Not set up. Sends a message when a download finishes.')
    expect(within(card).queryByRole('button', { name: 'Test' })).not.toBeInTheDocument()
    expect(serverSettings.checkTelegram).not.toHaveBeenCalled()

    await userEvent.click(within(card).getByRole('button', { name: 'Set up' }))
    const sheet = screen.getByRole('dialog', { name: 'Telegram notifications' })
    await userEvent.type(within(sheet).getByLabelText('Bot token'), TELEGRAM_TOKEN)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    // The sheet goes on to the chat, and the card checks the new bot.
    expect(await within(sheet).findByRole('button', { name: 'Find chat' })).toBeInTheDocument()
    expect(await within(connection('Telegram')).findByRole('status', { name: saying('Choose the chat to send to') })).toBeInTheDocument()
    expect(serverSettings.checkTelegram).toHaveBeenCalledTimes(1)
  })

  it('says where notifications go once the check passes, and checks again on Test', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    renderScreen()
    const status = await waitFor(() => within(connection('Telegram')).getByRole('status', { name: saying('Sends to “Alex” from @kinopeer_home_bot') }))
    expect(status).toBeInTheDocument()
    await userEvent.click(within(connection('Telegram')).getByRole('button', { name: 'Test' }))
    await waitFor(() => expect(serverSettings.checkTelegram).toHaveBeenCalledTimes(2))
  })

  it.each([
    ['the token Telegram no longer knows', CONNECTED, new serverSettings.SettingsError(422, 'token-rejected'), 'Telegram no longer knows the bot’s token. Get a new one from @BotFather and save it here.'],
    ['that Telegram doesn’t answer', CONNECTED, new serverSettings.SettingsError(502, 'unreachable'), 'Telegram isn’t answering'],
    ['Kinopeer when nothing answered for it (#566)', CONNECTED, new TypeError('Failed to fetch'), 'Kinopeer isn’t answering'],
  ])('names %s', async (_name, telegram, error, message) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(telegram))
    vi.mocked(serverSettings.checkTelegram).mockRejectedValue(error)
    renderScreen()
    expect(await waitFor(() => within(connection('Telegram')).getByRole('status', { name: saying(message) }))).toBeInTheDocument()
  })

  it('checks again each time a renewed token of the same bot is saved', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram)
      .mockRejectedValueOnce(new serverSettings.SettingsError(422, 'token-rejected'))
      .mockResolvedValue({ bot: 'kinopeer_home_bot' })
    vi.mocked(serverSettings.saveTelegramToken).mockImplementation(keeps(settings(CONNECTED), 'telegram'))
    renderScreen()
    const rejected = 'Telegram no longer knows the bot’s token. Get a new one from @BotFather and save it here.'
    await waitFor(() => within(connection('Telegram')).getByRole('status', { name: saying(rejected) }))
    await userEvent.click(within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' }))
    const sheet = screen.getByRole('dialog', { name: 'Telegram notifications' })
    await userEvent.click(within(sheet).getByRole('button', { name: 'Use another bot' }))
    await userEvent.type(within(sheet).getByLabelText('Bot token'), TELEGRAM_TOKEN)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await within(connection('Telegram')).findByRole('status', { name: saying('Sends to “Alex” from @kinopeer_home_bot') })).toBeInTheDocument()
    expect(serverSettings.checkTelegram).toHaveBeenCalledTimes(2)
    // And again on the next one: each save is a check of its own.
    await userEvent.click(within(sheet).getByRole('button', { name: 'Use another bot' }))
    await userEvent.type(within(sheet).getByLabelText('Bot token'), TELEGRAM_TOKEN)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(serverSettings.checkTelegram).toHaveBeenCalledTimes(3))
  })

  it('doesn’t check the bot again after a test message went through', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    vi.mocked(serverSettings.testTelegram).mockImplementation(keeps(settings(CONNECTED)))
    renderScreen()
    await waitFor(() => within(connection('Telegram')).getByRole('status', { name: saying('Sends to “Alex” from @kinopeer_home_bot') }))
    await userEvent.click(within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' }))
    await sendTest(screen.getByRole('dialog', { name: 'Telegram notifications' }))
    // The toast shows in the sheet, the top layer while it's open.
    expect(await screen.findByRole('status', { name: saying('Test message sent') })).toBeInTheDocument()
    expect(serverSettings.checkTelegram).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a test message goes through', sendTest, () => Promise.resolve(settings(CONNECTED)), 'Sends to “Alex” from @kinopeer_home_bot'],
    [
      'a chat is saved',
      async (sheet: HTMLElement) => {
        await userEvent.click(within(sheet).getByRole('button', { name: 'Choose another chat' }))
        await userEvent.click(within(sheet).getByRole('button', { name: 'Find chat' }))
        await userEvent.click(await within(sheet).findByRole('button', { name: 'Use this chat' }))
      },
      () => Promise.resolve(settings(CONNECTED)),
      'Sends to “Alex” from @kinopeer_home_bot',
    ],
    // Telegram answered the bot's check before it said the chat was refused.
    ['a test message is refused for the chat', sendTest, () => Promise.reject(new serverSettings.SettingsError(422, 'chat-rejected')), chatRefused],
  ])('checks the bot again when %s after the card’s check failed', async (_name, save, test, message) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram)
      .mockRejectedValueOnce(new serverSettings.SettingsError(502, 'unreachable'))
      .mockResolvedValue({ bot: 'kinopeer_home_bot' })
    vi.mocked(serverSettings.testTelegram).mockImplementation(test)
    vi.mocked(serverSettings.findTelegramChat).mockResolvedValue({ id: 42, name: 'Alex', type: 'private' })
    vi.mocked(serverSettings.saveTelegramChat).mockImplementation(keeps(settings(CONNECTED)))
    renderScreen()
    await waitFor(() => within(connection('Telegram')).getByRole('status', { name: saying('Telegram isn’t answering') }))
    await userEvent.click(within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' }))
    await save(screen.getByRole('dialog', { name: 'Telegram notifications' }))
    expect(await within(connection('Telegram')).findByRole('status', { name: saying(message) })).toBeInTheDocument()
    expect(serverSettings.checkTelegram).toHaveBeenCalledTimes(2)
  })

  it('checks the bot again when a test message goes through after the card’s check failed while it was on its way', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    let failCheck = (_error: unknown) => {}
    vi.mocked(serverSettings.checkTelegram)
      .mockReturnValueOnce(new Promise((_resolve, reject) => (failCheck = reject)))
      .mockResolvedValue({ bot: 'kinopeer_home_bot' })
    let sent = (_settings: serverSettings.ServerSettings) => {}
    vi.mocked(serverSettings.testTelegram).mockReturnValue(kept(new Promise((resolve) => (sent = resolve))))
    renderScreen()
    await userEvent.click(await waitFor(() => within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' })))
    await sendTest(screen.getByRole('dialog', { name: 'Telegram notifications' }))
    // The card's check, still on its way when the test was sent, fails while the test is on its way.
    failCheck(new serverSettings.SettingsError(502, 'unreachable'))
    await waitFor(() => within(connection('Telegram')).getByRole('status', { name: saying('Telegram isn’t answering') }))
    sent(settings(CONNECTED))
    expect(await within(connection('Telegram')).findByRole('status', { name: saying('Sends to “Alex” from @kinopeer_home_bot') })).toBeInTheDocument()
    expect(serverSettings.checkTelegram).toHaveBeenCalledTimes(2)
  })

  it('names a token Telegram refused a test message for, though the card’s check had passed', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram)
      .mockResolvedValueOnce({ bot: 'kinopeer_home_bot' })
      .mockRejectedValue(new serverSettings.SettingsError(422, 'token-rejected'))
    vi.mocked(serverSettings.testTelegram).mockRejectedValue(new serverSettings.SettingsError(422, 'token-rejected'))
    renderScreen()
    await waitFor(() => within(connection('Telegram')).getByRole('status', { name: saying('Sends to “Alex” from @kinopeer_home_bot') }))
    await userEvent.click(within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' }))
    await sendTest(screen.getByRole('dialog', { name: 'Telegram notifications' }))
    const rejected = 'Telegram no longer knows the bot’s token. Get a new one from @BotFather and save it here.'
    expect(await within(connection('Telegram')).findByRole('status', { name: saying(rejected) })).toBeInTheDocument()
  })

  it('shows in the card what Telegram refused when a test message fails', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    vi.mocked(serverSettings.testTelegram).mockRejectedValue(new serverSettings.SettingsError(422, 'chat-rejected'))
    renderScreen()
    await waitFor(() => within(connection('Telegram')).getByRole('status', { name: saying('Sends to “Alex” from @kinopeer_home_bot') }))
    await userEvent.click(within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' }))
    await sendTest(screen.getByRole('dialog', { name: 'Telegram notifications' }))
    expect(await within(connection('Telegram')).findByRole('status', { name: saying(chatRefused) })).toBeInTheDocument()
    // A refused chat says nothing new about a bot the card's check found answering, so that check isn't asked again.
    expect(serverSettings.checkTelegram).toHaveBeenCalledTimes(1)
  })

  it('keeps a save that came in while the test message was on its way when Telegram refuses it', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    const test = held<serverSettings.ServerSettings>()
    vi.mocked(serverSettings.testTelegram).mockReturnValue(kept(test.promise))
    renderScreen()
    await userEvent.click(await waitFor(() => within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' })))
    await sendTest(screen.getByRole('dialog', { name: 'Telegram notifications' }))
    // Another save meanwhile keeps its answer as the page's settings, as every save does.
    const meanwhile = { ...settings(CONNECTED), downloads: { notify: true } }
    sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, meanwhile)
    await act(async () => test.reject(new serverSettings.SettingsError(422, 'chat-rejected')))
    expect(sharedRequests.peek(serverSettings.SERVER_SETTINGS_KEY, Infinity)?.data).toEqual({ ...meanwhile, telegram: { ...CONNECTED, refused: 'chat' } })
  })

  it('says a refusal at once and leaves the settings’ next answer to take its place when they’re being asked for again as Telegram refuses a test, and checks the token again', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    const test = held<serverSettings.ServerSettings>()
    vi.mocked(serverSettings.testTelegram).mockReturnValue(test.promise)
    renderScreen()
    await userEvent.click(await waitFor(() => within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' })))
    await sendTest(screen.getByRole('dialog', { name: 'Telegram notifications' }))
    expect(serverSettings.checkTelegram).toHaveBeenCalledTimes(1)
    // The page's settings asked for again (by a caller once a minute has passed, say): none counts as kept meanwhile.
    const asked = held<serverSettings.ServerSettings>()
    void sharedRequests.get(serverSettings.SERVER_SETTINGS_KEY, () => asked.promise, { freshFor: 0, renew: true })
    await act(async () => test.reject(new serverSettings.SettingsError(422, 'token-rejected')))
    // The card names a refused token through its own check, asked again.
    await waitFor(() => expect(serverSettings.checkTelegram).toHaveBeenCalledTimes(2))
    // Nothing kept in place of the answer on its way, which then is the page's: one no keep could make from the render's copy.
    expect(sharedRequests.last<serverSettings.ServerSettings>(serverSettings.SERVER_SETTINGS_KEY)?.telegram?.refused).toBe('token')
    expect(sharedRequests.peek(serverSettings.SERVER_SETTINGS_KEY, Infinity)).toBeUndefined()
    const next = { ...settings({ ...CONNECTED, refused: 'token' }), downloads: { notify: true } }
    await act(async () => asked.resolve(next))
    expect(sharedRequests.peek(serverSettings.SERVER_SETTINGS_KEY, Infinity)?.data).toEqual(next)
  })

  it('says nothing of the bot before when another browser set up another one, until that one is checked (#828)', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockRejectedValueOnce(new serverSettings.SettingsError(422, 'token-rejected'))
    const first = renderScreen()
    await waitFor(() => expect(connection('Telegram')).toHaveClass('is-err'))
    first.unmount()
    sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, settings({ ...CONNECTED, bot: 'another_home_bot' }))
    vi.mocked(serverSettings.checkTelegram).mockReturnValue(new Promise(() => {}))
    renderScreen()
    // Checked again it would say Checking… too, only to a screen reader.
    expect(connection('Telegram')).toHaveClass('is-loading')
  })

  describe('refusing a test while the page shows the last settings, the fresh ones not here (#828)', () => {
    const asked = () => {
      sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, settings(CONNECTED))
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + serverSettings.SERVER_SETTINGS_FRESH_MS)
      const fresh = held<serverSettings.ServerSettings>()
      vi.mocked(serverSettings.getServerSettings).mockReturnValue(fresh.promise)
      vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
      const test = held<serverSettings.ServerSettings>()
      vi.mocked(serverSettings.testTelegram).mockReturnValue(test.promise)
      return { fail: () => act(async () => fresh.reject(new Error('down'))), refuse: () => act(async () => test.reject(new serverSettings.SettingsError(422, 'chat-rejected'))) }
    }
    const send = async () => {
      await userEvent.click(await waitFor(() => within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' })))
      await sendTest(screen.getByRole('dialog', { name: 'Telegram notifications' }))
    }
    const warning = () => within(connection('Telegram')).queryByRole('status', { name: saying(chatRefused) })

    it('warns when they were being asked for, and goes on once that fails', async () => {
      const { fail, refuse } = asked()
      renderScreen()
      await send()
      await refuse()
      expect(warning()).toBeInTheDocument()
      await fail()
      expect(warning()).toBeInTheDocument()
    })

    it('warns when they failed after the sheet that sent the test was closed, in Settings opened again too', async () => {
      const { fail, refuse } = asked()
      const first = renderScreen()
      await send()
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Telegram notifications' })).getByRole('button', { name: 'Close' }))
      await fail()
      await refuse()
      expect(warning()).toBeInTheDocument()
      first.unmount()
      vi.mocked(serverSettings.getServerSettings).mockClear()
      renderScreen()
      expect(connection('Telegram')).toHaveClass('is-warn')
      // Not taken for fresh: they're asked for again.
      expect(serverSettings.getServerSettings).toHaveBeenCalledTimes(1)
    })

    it('warns when Settings was left and opened again since the test was sent', async () => {
      const { fail, refuse } = asked()
      const first = renderScreen()
      await send()
      first.unmount()
      renderScreen()
      await fail()
      expect(connection('Telegram')).toHaveClass('is-ok')
      await refuse()
      expect(warning()).toBeInTheDocument()
    })
  })

  it('keeps the chat Telegram refused a test message for in the page’s settings, so Settings opened again within the minute warns of it', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    vi.mocked(serverSettings.testTelegram).mockRejectedValue(new serverSettings.SettingsError(422, 'chat-rejected'))
    const first = renderScreen()
    await userEvent.click(await waitFor(() => within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' })))
    await sendTest(screen.getByRole('dialog', { name: 'Telegram notifications' }))
    await within(connection('Telegram')).findByRole('status', { name: saying(chatRefused) })
    first.unmount()
    renderScreen()
    expect(await within(connection('Telegram')).findByRole('status', { name: saying(chatRefused) })).toBeInTheDocument()
    expect(serverSettings.getServerSettings).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a chat still to choose', { ...CONNECTED, chat: null }, 'Choose the chat to send to'],
    ['a chat Telegram refused', { ...CONNECTED, refused: 'chat' as const }, chatRefused],
  ])('marks %s as a warning', async (_name, telegram, message) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(telegram))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    renderScreen()
    const status = await waitFor(() => within(connection('Telegram')).getByRole('status', { name: saying(message) }))
    // c-warn is what colors the message as a warning (MESSAGE_CLASS); jsdom has no colors to read.
    expect(status).toHaveClass('c-warn')
  })

  it('doesn’t mark a working chat as a warning', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    renderScreen()
    const status = await waitFor(() => within(connection('Telegram')).getByRole('status', { name: saying('Sends to “Alex” from @kinopeer_home_bot') }))
    // c-warn is what colors the message as a warning (MESSAGE_CLASS); jsdom has no colors to read.
    expect(status).not.toHaveClass('c-warn')
  })

  it('turns notifications off from the sheet: the sheet closes, a toast says so and the card offers to set up again', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    vi.mocked(serverSettings.forgetTelegram).mockImplementation(keeps(settings({ bot: null, chat: null, refused: null }), 'telegram'))
    renderScreen()
    await userEvent.click(await waitFor(() => within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' })))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Telegram notifications' })).getByRole('button', { name: 'Turn off' }))
    expect(await findToastOnPage('Telegram notifications are off')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Telegram notifications' })).not.toBeInTheDocument()
    expect(within(connection('Telegram')).getByRole('status')).toHaveTextContent('Not set up. Sends a message when a download finishes.')
    expect(within(connection('Telegram')).getByRole('button', { name: 'Set up' })).toBeInTheDocument()
  })

  it.each([
    ['saving the token', { bot: null, chat: null, refused: null }, 'Set up', 'Choose the chat to send to'],
    ['saving the chat', { bot: 'kinopeer_home_bot', chat: null, refused: null }, 'Change Telegram notifications', 'Sends to “Alex” from @kinopeer_home_bot'],
    ['sending a test message', { ...CONNECTED, refused: 'chat' }, 'Change Telegram notifications', 'Sends to “Alex” from @kinopeer_home_bot'],
  ] as const)('updates the card when %s settles after the sheet was closed', async (step, telegram, open, message) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(telegram))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    vi.mocked(serverSettings.findTelegramChat).mockResolvedValue({ id: 42, name: 'Alex', type: 'private' })
    let answer!: (saved: serverSettings.ServerSettings) => void
    const answered = kept(new Promise<serverSettings.ServerSettings>((resolve) => (answer = resolve)))
    vi.mocked(serverSettings.saveTelegramToken).mockReturnValue(answered)
    vi.mocked(serverSettings.saveTelegramChat).mockReturnValue(answered)
    vi.mocked(serverSettings.testTelegram).mockReturnValue(answered)
    renderScreen()
    await userEvent.click(await waitFor(() => within(connection('Telegram')).getByRole('button', { name: open })))
    const sheet = screen.getByRole('dialog', { name: 'Telegram notifications' })
    if (step === 'saving the token') {
      await userEvent.type(within(sheet).getByLabelText('Bot token'), TELEGRAM_TOKEN)
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    } else if (step === 'saving the chat') {
      await userEvent.click(within(sheet).getByRole('button', { name: 'Find chat' }))
      await userEvent.click(await within(sheet).findByRole('button', { name: 'Use this chat' }))
    } else {
      await sendTest(sheet)
    }
    await userEvent.click(sheet)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Telegram notifications' })).not.toBeInTheDocument())
    answer(settings(step === 'saving the token' ? { bot: 'kinopeer_home_bot', chat: null, refused: null } : CONNECTED))
    expect(await within(connection('Telegram')).findByRole('status', { name: saying(message) })).toBeInTheDocument()
  })

  it('closes the sheet on a click on its backdrop', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    renderScreen()
    await userEvent.click(await waitFor(() => within(connection('Telegram')).getByRole('button', { name: 'Change Telegram notifications' })))
    const sheet = screen.getByRole('dialog', { name: 'Telegram notifications' })
    await userEvent.click(sheet)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Telegram notifications' })).not.toBeInTheDocument())
  })

  it('gives a card without an edit action no edit button', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.checkTelegram).mockResolvedValue({ bot: 'kinopeer_home_bot' })
    renderScreen()
    await within(connection('qBittorrent')).findByRole('status', { name: saying('Connected') })
    expect(within(connection('qBittorrent')).getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'))).toEqual(['Test'])
  })
})


describe('SettingsScreen: push notifications', () => {
  const settings = (devices = 0): serverSettings.ServerSettings => ({
    tmdb: { configured: true, source: 'saved', fallback: null },
    prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
    qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
    downloads: null,
    push: { devices },
    notifications: devices > 0,
  })
  const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc'

  async function pushCard() {
    return within(await waitFor(() => connection('Push notifications')))
  }

  it('has no push card for a server that doesn’t send push', async () => {
    renderScreen()
    await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })
    expect(within(screen.getByRole('region', { name: 'Connections' })).queryByText('Push notifications')).not.toBeInTheDocument()
  })

  it('says it’s checking, not what an action does, until the browser first answers', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings())
    vi.mocked(push.pushState).mockReturnValue(new Promise(() => {}))
    renderScreen()
    expect((await pushCard()).getByRole('status', { name: saying('Checking…') })).toBeInTheDocument()
  })

  it.each<[string, push.PushState]>([
    ['on', { kind: 'on', endpoint: ENDPOINT }],
    ['off', { kind: 'off' }],
    ['blocked', { kind: 'denied' }],
    ['not over HTTPS', { kind: 'insecure' }],
  ])('turns only its icon while the browser is read again, with push %s (#828)', async (_name, state) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings())
    vi.mocked(push.pushState).mockResolvedValue(state)
    const first = renderScreen()
    const card = () => connection('Push notifications')
    await waitFor(() => expect(card()).not.toHaveClass('is-loading'))
    const said = within(card()).getByRole('status').textContent!
    expect(card().querySelector('.ks-spin')).not.toBeInTheDocument()
    first.unmount()
    vi.mocked(push.pushState).mockReturnValue(new Promise(() => {}))
    renderScreen()
    expect(within(card()).getByText(said)).toBeInTheDocument()
    expect(card()).not.toHaveClass('is-loading')
    expect(card().querySelector('.ks-spin')).toBeInTheDocument()
    // Only the card that's on has Test.
    expect(within(card()).queryAllByRole<HTMLButtonElement>('button', { name: 'Test' }).filter((button) => !button.disabled)).toEqual([])
  })

  it('turns only its icon while a test that failed is sent again (#828)', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(1))
    vi.mocked(push.pushState).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    vi.mocked(push.testPushDevice).mockRejectedValueOnce(new Error('down')).mockReturnValueOnce(new Promise(() => {}))
    renderScreen()
    const card = await pushCard()
    await userEvent.click(await card.findByRole('button', { name: 'Test' }))
    await waitFor(() => expect(connection('Push notifications')).toHaveClass('is-err'))
    await waitFor(() => expect(card.getByRole('button', { name: 'Test' })).toBeEnabled())
    await userEvent.click(card.getByRole('button', { name: 'Test' }))
    expect(connection('Push notifications')).toHaveClass('is-err')
    expect(connection('Push notifications').querySelector('.ks-spin')).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Test' })).toBeDisabled()
  })

  it('reads this device from the browser and turns notifications on in the interface’s language', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings())
    let turnedOn!: (state: push.PushState) => void
    vi.mocked(push.turnOnPush).mockReturnValue(new Promise((resolve) => (turnedOn = resolve)))
    renderScreen()
    const card = await pushCard()
    expect(await card.findByRole('status', { name: saying('Off on this device. Shows a notification when a download finishes.') })).toBeInTheDocument()
    expect(card.queryByRole('button', { name: 'Test' })).not.toBeInTheDocument()

    await userEvent.click(card.getByRole('button', { name: 'Turn on' }))
    expect(push.turnOnPush).toHaveBeenCalledWith('en')
    expect(card.getByRole('status', { name: saying('Turning on…') })).toBeInTheDocument()
    await act(async () => turnedOn({ kind: 'on', endpoint: ENDPOINT }))
    expect(card.getByRole('status', { name: saying('On for this device') })).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Test' })).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Turn off push notifications on this device' })).toBeInTheDocument()
  })

  it('turns them on in Russian with a Russian interface', async () => {
    await i18n.changeLanguage('ru')
    onTestFinished(() => void i18n.changeLanguage('en'))
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings())
    vi.mocked(push.turnOnPush).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    renderScreen()
    const card = within(await waitFor(() => connection('Уведомления', 'Подключения')))
    await userEvent.click(await card.findByRole('button', { name: 'Включить' }))
    expect(push.turnOnPush).toHaveBeenCalledWith('ru')
  })

  it('sends a test notification to this device, and turns them off', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(1))
    vi.mocked(push.pushState).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    vi.mocked(push.testPushDevice).mockResolvedValue()
    vi.mocked(push.turnOffPush).mockResolvedValue({ kind: 'off' })
    renderScreen()
    const card = await pushCard()
    await userEvent.click(await card.findByRole('button', { name: 'Test' }))
    expect(push.testPushDevice).toHaveBeenCalledWith(ENDPOINT)
    expect(await card.findByRole('status', { name: saying('Test notification sent') })).toBeInTheDocument()

    await userEvent.click(card.getByRole('button', { name: 'Turn off push notifications on this device' }))
    expect(push.turnOffPush).toHaveBeenCalledWith(ENDPOINT)
    expect(await card.findByRole('status', { name: saying('Push notifications are off on this device') })).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Turn on' })).toBeInTheDocument()
  })

  it.each([
    ['refused', 'The push service refused the notification'],
    ['unreachable', 'The push service isn’t answering. Kinopeer’s server needs to reach it.'],
    ['storage', 'The Kinopeer server couldn’t save the change. Check that its data folder is writable.'],
    ['bad-request', 'Kinopeer’s server answered with an error. Try again, and if it happens again, update Kinopeer.'],
    ['not-found', 'Kinopeer’s server answered with an error. Try again, and if it happens again, update Kinopeer.'],
    [undefined, 'Kinopeer isn’t answering'],
  ] as const)('says why a test failed (%s), keeping notifications on', async (code, message) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(1))
    vi.mocked(push.pushState).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    vi.mocked(push.testPushDevice).mockRejectedValue(new pushApi.PushError(code ? 502 : 500, code))
    renderScreen()
    const card = await pushCard()
    await userEvent.click(await card.findByRole('button', { name: 'Test' }))
    expect(await card.findByRole('status', { name: saying(message) })).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Test' })).toBeInTheDocument()
  })

  it.each(['unknown-device', 'gone'] as const)('shows notifications off when the server no longer sends to this device (%s)', async (code) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(1))
    vi.mocked(push.pushState).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    vi.mocked(push.testPushDevice).mockRejectedValue(new pushApi.PushError(404, code))
    renderScreen()
    const card = await pushCard()
    await userEvent.click(await card.findByRole('button', { name: 'Test' }))
    expect(await card.findByRole('status', { name: saying('Kinopeer’s server no longer sends to this device. Turn them on again.') })).toHaveClass('c-err')
    expect(card.getByRole('button', { name: 'Turn on' })).toBeInTheDocument()
  })

  it.each([
    ['the browser couldn’t subscribe', new DOMException('push service error', 'AbortError'), 'The browser couldn’t turn them on. Try again.'],
    ['the server sends to no such push service', new pushApi.PushError(400, 'invalid-endpoint'), 'Kinopeer doesn’t send through this browser’s push service'],
    ['Kinopeer didn’t answer', new TypeError('Failed to fetch'), 'Kinopeer isn’t answering'],
  ])('says why turning on failed: %s, with Turn on to try again', async (_name, error, message) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings())
    vi.mocked(push.turnOnPush).mockRejectedValue(error)
    renderScreen()
    const card = await pushCard()
    await userEvent.click(await card.findByRole('button', { name: 'Turn on' }))
    expect(await card.findByRole('status', { name: saying(message) })).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Turn on' })).toBeInTheDocument()
  })

  it.each([
    ['insecure', 'Need Kinopeer opened over HTTPS, with its certificate trusted on this device'],
    ['no-worker', 'Need Kinopeer opened over HTTPS, with its certificate trusted on this device'],
    ['unsupported', 'This browser can’t show push notifications'],
    ['denied', 'Notifications are blocked for Kinopeer. Allow them in the browser’s settings for this site.'],
  ] as const)('says why this device can’t get them (%s), offering nothing', async (kind, message) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings())
    vi.mocked(push.pushState).mockResolvedValue({ kind })
    renderScreen()
    const card = await pushCard()
    expect(await card.findByRole('status', { name: saying(message) })).toBeInTheDocument()
    expect(card.queryByRole('button')).not.toBeInTheDocument()
  })

  it('marks a failure as one, and a test sent as all is well', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(1))
    vi.mocked(push.pushState).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    vi.mocked(push.testPushDevice).mockRejectedValueOnce(new pushApi.PushError(502, 'refused')).mockResolvedValueOnce()
    renderScreen()
    const card = await pushCard()
    await userEvent.click(await card.findByRole('button', { name: 'Test' }))
    expect(await card.findByRole('status', { name: saying('The push service refused the notification') })).toHaveClass('c-err')
    await userEvent.click(card.getByRole('button', { name: 'Test' }))
    expect(await card.findByRole('status', { name: saying('Test notification sent') })).not.toHaveClass('c-err')
  })

  it('says it’s on once turning on works on a second try, rather than the first failure', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings())
    vi.mocked(push.turnOnPush).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({ kind: 'on', endpoint: ENDPOINT })
    renderScreen()
    const card = await pushCard()
    await userEvent.click(await card.findByRole('button', { name: 'Turn on' }))
    await card.findByRole('status', { name: saying('Kinopeer isn’t answering') })
    await userEvent.click(card.getByRole('button', { name: 'Turn on' }))
    expect(await card.findByRole('status', { name: saying('On for this device') })).not.toHaveClass('c-err')
  })

  it('turns them on once: Turn on is disabled while the first tap is on its way', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings())
    vi.mocked(push.turnOnPush).mockReturnValue(new Promise(() => {}))
    renderScreen()
    const card = await pushCard()
    await userEvent.click(await card.findByRole('button', { name: 'Turn on' }))
    expect(card.getByRole('button', { name: 'Turn on' })).toBeDisabled()
    await userEvent.click(card.getByRole('button', { name: 'Turn on' }))
    expect(push.turnOnPush).toHaveBeenCalledTimes(1)
  })

  it('says it’s turning them off, with the buttons disabled, while that’s on its way', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(1))
    vi.mocked(push.pushState).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    vi.mocked(push.turnOffPush).mockReturnValue(new Promise(() => {}))
    renderScreen()
    const card = await pushCard()
    await userEvent.click(await card.findByRole('button', { name: 'Turn off push notifications on this device' }))
    expect(card.getByRole('status', { name: saying('Turning off…') })).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Turn off push notifications on this device' })).toBeDisabled()
    expect(card.getByRole('button', { name: 'Test' })).toBeDisabled()
    await userEvent.click(card.getByRole('button', { name: 'Turn off push notifications on this device' }))
    expect(push.turnOffPush).toHaveBeenCalledTimes(1)
  })

  it('says only that it’s busy while a test is on its way', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(1))
    vi.mocked(push.pushState).mockResolvedValue({ kind: 'on', endpoint: ENDPOINT })
    vi.mocked(push.testPushDevice).mockReturnValue(new Promise(() => {}))
    renderScreen()
    const card = await pushCard()
    await userEvent.click(await card.findByRole('button', { name: 'Test' }))
    expect(card.getByRole('status', { name: saying('Checking…') })).toBeInTheDocument()
    // In sight it goes on saying what it said, so it keeps its height (#828).
    expect(card.getByText('On for this device')).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Turn off push notifications on this device' })).toBeDisabled()
  })

  it('on an iPhone without the Home Screen app, shows how to add it', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings())
    vi.mocked(push.pushState).mockResolvedValue({ kind: 'install' })
    renderScreen()
    const card = await pushCard()
    expect(await card.findByRole('status', { name: saying('On iPhone and iPad, add Kinopeer to the Home Screen and turn them on there') })).toBeInTheDocument()
    await userEvent.click(card.getByRole('button', { name: 'Install' }))
    expect(screen.getByRole('dialog', { name: 'Add to Home Screen' })).toBeInTheDocument()
  })

  it('says it can’t when reading the browser fails', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings())
    vi.mocked(push.pushState).mockRejectedValue(new Error('broken'))
    renderScreen()
    const card = await pushCard()
    expect(await card.findByRole('status', { name: saying('This browser can’t show push notifications') })).toBeInTheDocument()
  })
})

describe('SettingsScreen: Live Activity', () => {
  const DEVICE = 'IOABCDEFGH234567'
  const SHOWS = `Shows downloads on device ${DEVICE}`
  const NOT_SET_UP = 'Not set up. Shows the downloads’ progress on an iPhone’s Lock Screen, through the Notify! app.'
  const TOKEN_REJECTED = 'Notify! doesn’t know this device ID and token any more. Copy them from the Notify! app and save them again.'
  const DEVICE_REFUSED =
    'The iPhone can’t show Live Activities now. Open Notify! on it, and check that Live Activities are on for Notify! in the iPhone’s settings.'
  const NONE: serverSettings.LiveActivityStatus = { device: null, refused: null }
  const CONNECTED: serverSettings.LiveActivityStatus = { device: DEVICE, refused: null }
  const settings = (liveActivity?: serverSettings.LiveActivityStatus): serverSettings.ServerSettings => ({
    tmdb: { configured: true, source: 'saved', fallback: null },
    prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
    qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
    downloads: null,
    liveActivity,
    // The server offers the switch while some channel is set up, a device among them.
    notifications: Boolean(liveActivity?.device),
  })
  const card = () => connection('Live Activity')
  const notifySwitches = () => within(screen.getByRole('region', { name: 'Download defaults' })).queryAllByRole('switch', { name: 'Notify when finished' })
  const openSheet = async (button: string) => {
    await userEvent.click(await waitFor(() => within(card()).getByRole('button', { name: button })))
    return screen.getByRole('dialog', { name: 'Live Activity on iPhone' })
  }

  it('has no card for a server before Live Activities', async () => {
    renderScreen()
    await within(connection('TMDB')).findByRole('status', { name: saying('Connected') })
    expect(within(screen.getByRole('region', { name: 'Connections' })).queryByText('Live Activity')).not.toBeInTheDocument()
  })

  it('offers to set it up, then saves a device from its sheet, which offers Notify when finished among the defaults', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(NONE))
    vi.mocked(serverSettings.saveLiveActivity).mockImplementation(keeps(settings(CONNECTED)))
    renderScreen()
    expect(await within(await waitFor(card)).findByRole('status', { name: saying(NOT_SET_UP) })).toBeInTheDocument()
    expect(within(card()).queryByRole('button', { name: 'Test' })).not.toBeInTheDocument()
    expect(notifySwitches()).toHaveLength(0)

    const sheet = await openSheet('Set up')
    await userEvent.type(within(sheet).getByLabelText('Device ID'), DEVICE)
    await userEvent.type(within(sheet).getByLabelText('Token'), 'Ab3Df6Gh9Jk2Mn5')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await within(sheet).findByRole('button', { name: 'Show a test Live Activity' })).toBeInTheDocument()
    expect(within(card()).getByRole('status', { name: saying(SHOWS) })).toBeInTheDocument()
    expect(within(card()).getByRole('button', { name: 'Change Live Activity' })).toBeInTheDocument()
    expect(notifySwitches()).toHaveLength(1)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Live Activity on iPhone' })).not.toBeInTheDocument()
  })

  it.each([
    ['the device and token Notify! no longer knows as an error', { device: DEVICE, refused: 'token' as const }, TOKEN_REJECTED, 'c-err'],
    ['a device that can’t show them as a warning', { device: DEVICE, refused: 'device' as const }, DEVICE_REFUSED, 'c-warn'],
    ['a device that shows them as working', CONNECTED, SHOWS, 'c2'],
  ])('marks %s, asking Notify! nothing', async (_name, liveActivity, message, tone) => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(liveActivity))
    renderScreen()
    // The message's class is what colors it (MESSAGE_CLASS); jsdom has no colors to read.
    expect(await waitFor(() => within(card()).getByRole('status', { name: saying(message) }))).toHaveClass(tone)
    expect(serverSettings.testLiveActivity).not.toHaveBeenCalled()
  })

  it('keeps what Notify! refused a test for in the page’s settings, beside a save that came in meanwhile', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    const test = held<serverSettings.ServerSettings>()
    vi.mocked(serverSettings.testLiveActivity).mockReturnValue(kept(test.promise))
    renderScreen()
    const sheet = await openSheet('Change Live Activity')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Show a test Live Activity' }))
    const meanwhile = { ...settings(CONNECTED), downloads: { notify: true } }
    sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, meanwhile)
    await act(async () => test.reject(new serverSettings.SettingsError(422, 'device-rejected')))
    expect(await within(card()).findByRole('status', { name: saying(DEVICE_REFUSED) })).toBeInTheDocument()
    expect(sharedRequests.peek(serverSettings.SERVER_SETTINGS_KEY, Infinity)?.data).toEqual({ ...meanwhile, liveActivity: { device: DEVICE, refused: 'device' } })
  })

  it('keeps no refusal for another device saved while the test was on its way', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    const test = held<serverSettings.ServerSettings>()
    vi.mocked(serverSettings.testLiveActivity).mockReturnValue(test.promise)
    renderScreen()
    const sheet = await openSheet('Change Live Activity')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Show a test Live Activity' }))
    // Another browser saved another device, which this page has heard of since.
    const another = settings({ device: 'IOZZZZZZZZ234567', refused: null })
    act(() => sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, another))
    await act(async () => test.reject(new serverSettings.SettingsError(422, 'token-rejected')))
    expect(sharedRequests.peek(serverSettings.SERVER_SETTINGS_KEY, Infinity)?.data).toEqual(another)
    expect(within(card()).getByRole('status', { name: saying('Shows downloads on device IOZZZZZZZZ234567') })).toBeInTheDocument()
  })

  it('says the device was refused while the page shows the last settings, the fresh ones not here (#828)', async () => {
    sharedRequests.set(serverSettings.SERVER_SETTINGS_KEY, settings(CONNECTED))
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + serverSettings.SERVER_SETTINGS_FRESH_MS)
    const fresh = held<serverSettings.ServerSettings>()
    vi.mocked(serverSettings.getServerSettings).mockReturnValue(fresh.promise)
    vi.mocked(serverSettings.testLiveActivity).mockRejectedValue(new serverSettings.SettingsError(422, 'token-rejected'))
    renderScreen()
    const sheet = await openSheet('Change Live Activity')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Show a test Live Activity' }))
    expect(await within(card()).findByRole('status', { name: saying(TOKEN_REJECTED) })).toBeInTheDocument()
    await act(async () => fresh.reject(new Error('down')))
    expect(within(card()).getByRole('status', { name: saying(TOKEN_REJECTED) })).toBeInTheDocument()
  })

  it('says a refusal at once and leaves the settings’ next answer to take its place when they’re being asked for again as Notify! refuses a test', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    const test = held<serverSettings.ServerSettings>()
    vi.mocked(serverSettings.testLiveActivity).mockReturnValue(test.promise)
    renderScreen()
    const sheet = await openSheet('Change Live Activity')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Show a test Live Activity' }))
    // The page's settings asked for again (by a caller once a minute has passed, say): none counts as kept meanwhile.
    const asked = held<serverSettings.ServerSettings>()
    void sharedRequests.get(serverSettings.SERVER_SETTINGS_KEY, () => asked.promise, { freshFor: 0, renew: true })
    await act(async () => test.reject(new serverSettings.SettingsError(422, 'device-rejected')))
    expect(await within(sheet).findByRole('status', { name: saying(DEVICE_REFUSED) })).toBeInTheDocument()
    // Nothing kept in place of the answer on its way, which then is the page's: one no keep could make from the render's copy.
    expect(within(card()).getByRole('status', { name: saying(DEVICE_REFUSED) })).toBeInTheDocument()
    expect(sharedRequests.peek(serverSettings.SERVER_SETTINGS_KEY, Infinity)).toBeUndefined()
    const next = { ...settings({ device: DEVICE, refused: 'device' }), downloads: { notify: true } }
    await act(async () => asked.resolve(next))
    expect(sharedRequests.peek(serverSettings.SERVER_SETTINGS_KEY, Infinity)?.data).toEqual(next)
  })

  it('turns Live Activities off from the sheet: the sheet closes, a toast says so, and the card and the switch follow', async () => {
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue(settings(CONNECTED))
    vi.mocked(serverSettings.forgetLiveActivity).mockImplementation(keeps(settings(NONE)))
    renderScreen()
    const sheet = await openSheet('Change Live Activity')
    expect(notifySwitches()).toHaveLength(1)
    await userEvent.click(within(sheet).getByRole('button', { name: 'Turn off' }))
    expect(await findToastOnPage('Live Activities are off')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Live Activity on iPhone' })).not.toBeInTheDocument()
    expect(within(card()).getByRole('status', { name: saying(NOT_SET_UP) })).toBeInTheDocument()
    expect(within(card()).getByRole('button', { name: 'Set up' })).toBeInTheDocument()
    expect(notifySwitches()).toHaveLength(0)
  })
})

describe('SettingsScreen in the WebUI build', () => {
  it("offers qBittorrent's own interface in About, after a confirmation", async () => {
    vi.stubGlobal('__WEBUI__', true)
    renderScreen()
    const about = screen.getByRole('region', { name: 'About' })
    // Its name holds the hint too, which says it's qBittorrent's setting, for every device.
    await userEvent.click(within(about).getByRole('button', { name: /^Switch to qBittorrent’s interface\s*Turns Kinopeer off in qBittorrent, on every device$/ }))
    const dialog = screen.getByRole('alertdialog', { name: 'Switch to qBittorrent’s interface?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('shows nothing that needs Kinopeer’s server: its login, an address it keeps, its notifications', async () => {
    vi.stubGlobal('__WEBUI__', true)
    // All of them on, as a server would say: the build, not the answer, leaves them out.
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
      tmdb: { configured: true, source: 'saved', fallback: null },
      prowlarr: { configured: true, source: 'saved', serverKey: false, address: { source: 'saved', url: 'http://prowlarr:9696' } },
      qbittorrent: { configured: true, source: 'saved', address: { source: 'saved', url: 'http://qbittorrent:8080' } },
      downloads: null,
      auth: { enabled: true, source: 'saved' },
      telegram: { bot: 'kinopeer_home_bot', chat: { name: 'Alex', type: 'private' }, refused: null },
      push: { devices: 1 },
      liveActivity: { device: 'IOABCDEFGH234567', refused: null },
      notifications: true,
    })
    renderScreen()

    const connections = screen.getByRole('region', { name: 'Connections' })
    await within(connection('qBittorrent')).findByRole('status', { name: saying('Connected') })
    await waitFor(() => expect(serverSettings.getServerSettings).toHaveBeenCalled())
    expect(within(connections).queryByText('Telegram')).not.toBeInTheDocument()
    expect(within(connections).queryByText('Push notifications')).not.toBeInTheDocument()
    expect(within(connections).queryByText('Live Activity')).not.toBeInTheDocument()
    expect(within(connections).queryByRole('button', { name: 'Change qBittorrent address and login' })).not.toBeInTheDocument()
    expect(within(connections).queryByText(/Kinopeer server/)).not.toBeInTheDocument()
    // Its Sign-in section is qBittorrent's login, which is Kinopeer's there (#800): no Sign out of Kinopeer's server.
    const signIn = screen.getByRole('region', { name: 'Sign-in' })
    expect(within(signIn).getByRole('button', { name: /Change password/ })).toBeInTheDocument()
    // How long qBittorrent keeps a browser signed in (#802), which Kinopeer's server needs nobody to set.
    await userEvent.click(within(signIn).getByRole('button', { name: /^Sign out when idle/ }))
    const idle = screen.getByRole('dialog', { name: 'Sign out when idle' })
    await userEvent.click(within(idle).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sign out when idle' })).not.toBeInTheDocument())
    expect(within(signIn).queryByRole('button', { name: /^Sign out(?! when idle)/ })).not.toBeInTheDocument()
    expect(within(connection('qBittorrent')).queryByRole('button', { name: 'Set qBittorrent’s password' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Download defaults' })).queryByRole('switch', { name: 'Notify when finished' })).not.toBeInTheDocument()
  })

  it('sets qBittorrent’s password from Sign-in, as the one this person signs in with (#800)', async () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.mocked(serverSettings.setQbittorrentPassword).mockResolvedValue()
    renderScreen()
    await userEvent.click(within(screen.getByRole('region', { name: 'Sign-in' })).getByRole('button', { name: /Change password/ }))
    const sheet = screen.getByRole('dialog', { name: 'Change password' })
    // The username qBittorrent signs in with, for the browser's password manager.
    await waitFor(() => expect(sheet.querySelector('input[autocomplete="username"]')).toHaveValue('admin'))
    expect(within(sheet).queryByLabelText('Current qBittorrent password')).not.toBeInTheDocument()
    await userEvent.type(within(sheet).getByLabelText('New password'), 'battery staple')
    await userEvent.type(within(sheet).getByLabelText('Repeat the password'), 'battery staple')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Set password' }))
    expect(serverSettings.setQbittorrentPassword).toHaveBeenCalledExactlyOnceWith('', 'battery staple')
    expect(await findToastOnPage('Password changed. Sign in to qBittorrent with it from now on.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Change password' })).not.toBeInTheDocument()
    // Here, not on qBittorrent's card, which has no login of Kinopeer's to change.
    expect(within(connection('qBittorrent')).queryByRole('button', { name: 'Set qBittorrent’s password' })).not.toBeInTheDocument()
  })

  it("changes Prowlarr's address with its key, which qBittorrent keeps", async () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.mocked(serverSettings.getServerSettings).mockResolvedValue({
      tmdb: { configured: true, source: 'shared', fallback: null },
      prowlarr: { configured: true, source: 'saved', serverKey: false, address: { source: 'saved', url: 'http://192.168.1.20:9696' } },
      qbittorrent: { configured: true, source: null, address: { source: null } },
      downloads: {},
    })
    renderScreen()
    await userEvent.click(await within(connection('Prowlarr')).findByRole('button', { name: 'Change Prowlarr address and key' }))
    const sheet = screen.getByRole('dialog', { name: 'Prowlarr connection' })
    expect(within(sheet).getByLabelText('Prowlarr address')).toHaveValue('http://192.168.1.20:9696')
  })

  const DEFAULTS_STORE_FULL =
    'Saved in this browser, not in qBittorrent, whose value may come back when the page is reloaded. qBittorrent’s store for web interfaces is full: it holds 1 MiB for all of them. Another interface used with this qBittorrent may have filled it.'

  it("says a download default stays in this browser when qBittorrent's store has no room for it", async () => {
    vi.stubGlobal('__WEBUI__', true)
    renderScreen()
    // Kept for every device: nothing to say.
    await userEvent.click(screen.getByRole('switch', { name: 'Sequential download' }))
    await waitFor(() => expect(serverSettings.saveDownloadDefaults).toHaveBeenCalledTimes(1))
    await act(async () => {})
    expect(screen.queryByRole('status', { name: saying(DEFAULTS_STORE_FULL) })).not.toBeInTheDocument()

    vi.mocked(serverSettings.saveDownloadDefaults).mockRejectedValue(new serverSettings.SettingsError(409, 'store-full'))
    await userEvent.click(screen.getByRole('switch', { name: 'Start paused' }))
    expect(await findToastOnPage(DEFAULTS_STORE_FULL)).toBeInTheDocument()
    expect(getSettings().startPaused).toBe(true)
  })

  it('says so for the TMDB id in folder names too, which goes through the same save', async () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.mocked(serverSettings.saveDownloadDefaults).mockRejectedValue(new serverSettings.SettingsError(409, 'store-full'))
    renderScreen()
    await userEvent.click(screen.getByRole('switch', { name: 'Add the TMDB id to folder names' }))
    expect(await findToastOnPage(DEFAULTS_STORE_FULL)).toBeInTheDocument()
    expect(getSettings().tmdbIds).toBe(true)
  })

  it("says so for a category too, which goes through the same save", async () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.mocked(serverSettings.saveDownloadDefaults).mockRejectedValue(new serverSettings.SettingsError(409, 'store-full'))
    renderScreen()
    const movies = screen.getByRole('combobox', { name: 'Movies category' })
    await within(movies).findByRole('option', { name: 'Anime' })
    await userEvent.selectOptions(movies, 'Anime')
    expect(await findToastOnPage(DEFAULTS_STORE_FULL)).toBeInTheDocument()
    expect(getSettings().movieCategory).toBe('Anime')
  })
})

/** Settings with `check` failing with `error`: the connection row it shows on, once the check has settled. */
async function failedRow(name: string, check: () => Promise<unknown>, error: unknown) {
  vi.mocked(check).mockRejectedValue(error)
  renderScreen()
  // Test is off while the row's check is on its way.
  await waitFor(() => expect(within(connection(name)).getByRole('button', { name: 'Test' })).toBeEnabled())
  return connection(name)
}

namesTheFailedLink('Settings’ qBittorrent row', {
  service: 'qbittorrent',
  show: (error) => failedRow('qBittorrent', qbt.getAppVersion, error),
  says: { kinopeer: 'Kinopeer isn’t answering', service: 'qBittorrent isn’t answering' },
})

namesTheFailedLink('Settings’ Prowlarr row', {
  service: 'prowlarr',
  show: (error) => failedRow('Prowlarr', prowlarr.getProwlarrStatus, error),
  says: { kinopeer: 'Kinopeer isn’t answering', service: 'Prowlarr isn’t answering', key: 'Not set up, or the API key was rejected', store: 'qBittorrent isn’t answering' },
})

namesTheFailedLink('Settings’ TMDB row', {
  service: 'tmdb',
  show: (error) => failedRow('TMDB', tmdb.checkTmdb, error),
  says: { kinopeer: 'Kinopeer isn’t answering', service: 'TMDB isn’t answering', key: 'The API key is missing or invalid', store: 'qBittorrent isn’t answering' },
})
