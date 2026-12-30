import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, Route, Routes, matchPath, useLocation, useNavigationType } from 'react-router'
import { onSignInNeed, signInNeed } from './api/auth'
import { Sidebar, SidebarStatus, type SidebarItem } from './components/Sidebar'
import { TabBar, type TabBarItem } from './components/TabBar'
import { ToastProvider, useToast } from './components/Toast'
import { backgroundOf } from './lib/background'
import { useIsDesktop } from './lib/useIsDesktop'
import { useNewScreenAtTop } from './lib/useScrollRestoration'
import { useSlidingLocation } from './lib/useSlidingLocation'
import { takeJustUpdated } from './pwa/updates'
import { ConnectScreen } from './screens/ConnectScreen'
import { DownloadsScreen } from './screens/DownloadsScreen'
import { DownloadsWithDrawer } from './screens/DownloadsWithDrawer'
import { ErrorBoundary } from './screens/ErrorBoundary'
import { PollRing } from './screens/PollRing'
import { ProwlarrSetupScreen } from './screens/ProwlarrSetupScreen'
import { canSetQbittorrentPassword } from './screens/qbittorrentPassword'
import { QbittorrentPasswordScreen } from './screens/QbittorrentPasswordScreen'
import { SearchScreen } from './screens/SearchScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { SignInScreen } from './screens/SignInScreen'
import { RELEASES_PATH, TITLE_PATH, TitleRoute } from './screens/TitleScreen'
import { TmdbKeyScreen } from './screens/TmdbKeyScreen'
import { TorrentDrawerOverPage } from './screens/TorrentDrawer'
import { TorrentScreen } from './screens/TorrentScreen'
import { WebuiConnectScreen } from './screens/WebuiConnectScreen'
import { useAltSpeedSwitch } from './screens/useAltSpeedSwitch'
import { endedConnected, keepConnected } from './session/lastStart'
import { useQbitSession } from './session/useQbitSession'
import { useSetupSteps } from './session/useSetupSteps'
import { freeSpace } from './torrents/freeSpace'
import { downloadStatus } from './torrents/status'
import { RecheckAfterDeletion } from './screens/RecheckAfterDeletion'
import { MainDataProvider } from './torrents/MainDataProvider'
import { TorrentRequestsProvider } from './torrents/TorrentRequestsProvider'
import { useMainData } from './torrents/useMainData'
import { updateSettings, usePasswordOfferAnswered } from './settings/settings'
import { useSearchShortcut } from './screens/useSearchShortcut'
import { useNoIncoming } from './screens/useNoIncoming'
import { useUpdateAvailable } from './screens/useUpdateAvailable'
import { usePageviews } from './telemetry/usePageviews'
import { useTitleOpens } from './telemetry/useTitleOpens'
import { useWebuiHeartbeat } from './telemetry/useWebuiHeartbeat'
import './App.css'

/**
 * Kinopeer's own login, when the server has it on, in place of everything else until it lets the
 * browser in: any request it holds back sets `signInNeed` (src/api/fetchKinopeer.ts). Signing in
 * mounts the app afresh, so every screen asks again what the server held back.
 */
function App() {
  const need = useSyncExternalStore(onSignInNeed, signInNeed)
  // Signed out, or a session that ended: the next visit starts from the sign-in's answer.
  useEffect(() => {
    if (need) keepConnected(false)
  }, [need])
  // Toasts for every screen, the sign-in and the connect screen included: their language switch
  // says when a language can't be loaded. The WebUI build has no Kinopeer server, so no login of its own.
  return <ToastProvider>{need && !__WEBUI__ ? <SignInScreen need={need} /> : <SignedIn />}</ToastProvider>
}

/**
 * The app once Kinopeer's server answers it: qBittorrent's connection first, then onboarding's steps,
 * then the screens. Where this browser's last visit ended on the screens, they open at once (`early`),
 * their own requests beside the checks, until a check says otherwise (#906).
 */
function SignedIn() {
  const { t } = useTranslation()
  const { session, recheck, signIn, notePolled } = useQbitSession()
  const setup = useSetupSteps(session.status === 'connected')
  const address = useLocation()
  const navigationType = useNavigationType()
  const isDesktop = useIsDesktop()
  // What the screens show: the address, but for the moment before a phone's screens slide.
  const location = useSlidingLocation(!isDesktop)
  // Selecting downloads puts the selection's actions in place of the tab bar. The sidebar stays.
  const [selecting, setSelecting] = useState(false)
  // On desktop a torrent opened from a page (a link's background state) opens in a drawer over
  // that page, which the routes keep rendering. Without one, it opens over Downloads.
  const background = isDesktop && isTorrentPath(location.pathname) ? backgroundOf(location) : undefined
  const page = background ?? location
  const screenKey = screenKeyOf(page.pathname, isDesktop)
  useNewScreenAtTop(screenKey, page)
  // The last login with a password typed on the connect screen, perhaps qBittorrent's temporary one
  // (#800), for the offer to set a permanent password, before onboarding's steps. Kinopeer can't
  // tell a temporary password from a permanent one, so the offer is made until it's answered once in
  // this browser (`passwordOfferAnswered`), and Settings has it after that.
  const [typedLogin, setTypedLogin] = useState<{ username: string; password: string }>()
  const passwordAnswered = usePasswordOfferAnswered()
  // Answered, the offer is over for the page, and the password isn't kept in it any longer.
  if (passwordAnswered && typedLogin) setTypedLogin(undefined)
  // No password, as with qBittorrent's auth bypass: none qBittorrent made up, nothing to change.
  const offerPassword = (username: string, password: string) => setTypedLogin(password ? { username: username.trim(), password } : undefined)
  // The WebUI build's first setup offers it without a login typed here too (`setupSteps`, #830).
  const offering = setup.step === 'password' || typedLogin !== undefined
  const signInFromConnect = (username: string, password: string, url?: string) =>
    signIn(username, password, url, (settings) => {
      if (canSetQbittorrentPassword(settings)) offerPassword(username, password)
    })
  const checking = session.status === 'checking' || (session.status === 'connected' && setup.step === 'checking')
  const screensShowing = session.status === 'connected' && setup.step === 'done' && !offering
  // Only for the page's start: once the checks have answered, a later one waits as on a first visit.
  const [early, setEarly] = useState(endedConnected)
  if (early && !checking) setEarly(false)
  // What the visit ends on so far; a step skipped is asked again on the next one, so it isn't set up.
  const connected = screensShowing && !setup.skipped
  useEffect(() => {
    if (!checking) keepConnected(connected)
  }, [checking, connected])
  usePageviews(address.pathname, screensShowing)
  // The page a torrent was opened over, on a phone too (the drawer's page on desktop), so closing it
  // or crossing the breakpoint opens no title again.
  const under = isTorrentPath(address.pathname) ? backgroundOf(address)?.pathname : undefined
  useTitleOpens(address.pathname, address.search, under, screensShowing, navigationType === 'POP')

  if (checking && !early) return (
    <main className="screen home" aria-busy="true">
      <span className="screen-spinner" aria-hidden="true" />
      <p className="t-body c2">{t('app.connecting')}</p>
    </main>
  )

  switch (session.status) {
    case 'checking':
    case 'connected': {
      if (offering) return (
          <QbittorrentPasswordScreen
            username={typedLogin?.username}
            password={typedLogin?.password}
            signIn={signInFromConnect}
            onDone={() => updateSettings({ passwordOfferAnswered: true })}
            // The step stays as it is under qBittorrent's login, and shows again after it.
            onSessionEnded={() => void recheck()}
          />
        )
      if (setup.step === 'tmdb') return <TmdbKeyScreen onDone={() => setup.finish('tmdb')} onSkip={() => setup.skip('tmdb')} />
      if (setup.step === 'prowlarr') return <ProwlarrSetupScreen onDone={() => setup.finish('prowlarr')} onSkip={() => setup.skip('prowlarr')} />
      const tabs: TabBarItem[] = [
        { to: '/', icon: 'download', label: t('nav.downloads'), also: ['/torrent/'] },
        { to: '/search', icon: 'search', label: t('nav.search') },
        { to: '/settings', icon: 'settings', label: t('nav.settings') },
      ]
      const version = session.status === 'connected' ? session.version : undefined
      const onSessionLost = () => {
        setEarly(false)
        void recheck()
      }
      return (
        <MainDataProvider onUnauthorized={onSessionLost} onAnswered={notePolled}>
          <UpdatedToast />
          {screensShowing && version && <WebuiHeartbeat version={version} />}
          <TorrentRequestsProvider>
            <RecheckAfterDeletion />
            <div className="app-shell">
              {/* Keyed by screen, so a crash on one screen goes away when the user switches tabs. */}
              <ErrorBoundary key={screenKey}>
                {/* Always given a location, so the screens stay mounted when a drawer opens over them. */}
                <Routes location={page}>
                  {isDesktop ? (
                    <Route element={<DownloadsWithDrawer onSessionLost={onSessionLost} onSelectingChange={setSelecting} />}>
                      <Route index />
                      <Route path={TORRENT_PATH} />
                    </Route>
                  ) : (
                    <>
                      {/* A screen for each history entry, whose filters, scroll and selection are its own, also on Back straight from one to another. */}
                      <Route index element={<DownloadsScreen key={page.key} onSessionLost={onSessionLost} onSelectingChange={setSelecting} />} />
                      <Route path={TORRENT_PATH} element={<TorrentScreen onSessionLost={onSessionLost} />} />
                    </>
                  )}
                  <Route path="search" element={<SearchScreen />} />
                  <Route path={TITLE_PATH} element={<TitleRoute onSessionLost={onSessionLost} />} />
                  <Route path={RELEASES_PATH} element={<TitleRoute onSessionLost={onSessionLost} />} />
                  <Route path="settings" element={<SettingsScreen signIn={signIn} />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </ErrorBoundary>
              {background && (
                <Routes>
                  <Route
                    path={TORRENT_PATH}
                    element={<TorrentDrawerOverPage background={background} onSessionLost={onSessionLost} />}
                  />
                </Routes>
              )}
              {isDesktop ? (
                <AppSidebar items={tabs} version={version} pathname={background?.pathname} />
              ) : (
                !selecting && <AppTabBar items={tabs} />
              )}
            </div>
          </TorrentRequestsProvider>
        </MainDataProvider>
      )
    }
    default:
      // Served by qBittorrent itself: its own login, with no address to set.
      if (__WEBUI__) {
        return (
          <WebuiConnectScreen
            unreachable={session.status === 'unreachable' ? session.who : undefined}
            unsupported={session.status === 'unsupported' ? session.version : undefined}
            onRetry={() => void recheck()}
            onSignedIn={(username, password) => {
              offerPassword(username, password)
              void recheck()
            }}
          />
        )
      }
      return (
        <ConnectScreen
          unreachable={session.status === 'unreachable' ? session.who : undefined}
          failure={session.status === 'unreachable' ? session.failure : undefined}
          unsupported={session.status === 'unsupported' ? session.version : undefined}
          noAddress={session.status === 'no-address'}
          source={session.status === 'signed-out' ? session.source : undefined}
          onRetry={() => void recheck()}
          onSignIn={signInFromConnect}
        />
      )
  }
}

/** Says the app was updated when this page is the reload `startUpdateChecks` did for a new version. */
function UpdatedToast() {
  const { t } = useTranslation()
  const toast = useToast()
  useEffect(() => {
    if (takeJustUpdated()) toast.show(t('app.updated', { version: __APP_VERSION__ }), { icon: 'check' })
  }, [t, toast])
  return null
}

/** The WebUI build's daily heartbeat, from the shared poll (`useWebuiHeartbeat`); nothing in the server build. */
function WebuiHeartbeat({ version }: { version: string }) {
  useWebuiHeartbeat(version)
  return null
}

const TORRENT_PATH = '/torrent/:hash'
const isTorrentPath = (pathname: string) => matchPath(TORRENT_PATH, pathname) !== null

/**
 * The screen shown: what the error boundary is keyed by, so a crash on one screen goes away on the
 * next, and what opens at the top when a forward navigation changes it. A torrent's drawer over
 * Downloads is part of that screen, and on desktop a title's releases are part of its page (a phone
 * shows them on a screen of their own).
 */
function screenKeyOf(pathname: string, isDesktop: boolean): string {
  if (!isDesktop) return pathname
  if (isTorrentPath(pathname)) return '/'
  const title = matchPath(TITLE_PATH, pathname) ?? matchPath(RELEASES_PATH, pathname)
  return title ? `/title/${title.params.type}/${title.params.id}` : pathname
}

/**
 * The tabs with a dot on Settings while something there is worth a look: a new version (#715), or
 * no peer connecting to qBittorrent, until its card was seen (#799). One dot, whose text says each.
 */
function useWithDot(items: TabBarItem[]): TabBarItem[] {
  const { t } = useTranslation()
  const update = useUpdateAvailable()
  const { dot: noIncoming } = useNoIncoming()
  const dot = [noIncoming && t('nav.noIncoming'), update && t('nav.updateAvailable')].filter(Boolean).join(', ')
  return dot ? items.map((item) => (item.to === '/settings' ? { ...item, dot } : item)) : items
}

/** The phone's tab bar. */
function AppTabBar({ items }: { items: TabBarItem[] }) {
  const { t } = useTranslation()
  return <TabBar items={useWithDot(items)} label={t('nav.label')} />
}

/** The desktop sidebar with how many torrents are downloading and qBittorrent's status, from the shared poll, and the desktop's shortcut to Search. */
function AppSidebar({ items: tabs, version, pathname }: { items: TabBarItem[]; version?: string; pathname?: string }) {
  const { t } = useTranslation()
  const items = useWithDot(tabs)
  useSearchShortcut()
  const main = useMainData()
  const { data, offline, unreachable } = main
  const altSpeed = useAltSpeedSwitch(main)
  const downloading = data
    ? Object.values(data.torrents).filter((torrent) => downloadStatus(torrent) === 'downloading').length
    : 0
  const withCount: SidebarItem[] = items.map((item) =>
    item.to === '/' && downloading > 0
      ? { ...item, count: { value: downloading, label: t('nav.downloading', { count: downloading }) } }
      : item,
  )
  return (
    <Sidebar
      items={withCount}
      label={t('nav.label')}
      pathname={pathname}
      footer={
        <SidebarStatus
          version={version}
          offline={offline}
          unreachable={unreachable}
          downloadSpeed={data?.server.dl_info_speed}
          uploadSpeed={data?.server.up_info_speed}
          freeSpace={freeSpace(data?.server.free_space_on_disk)}
          altSpeedLimits={altSpeed.on}
          altSpeedDisabled={altSpeed.disabled}
          onToggleAltSpeed={altSpeed.toggle}
          indicator={(status) => <PollRing poll={main.poll} context={status} />}
        />
      }
    />
  )
}

export default App
