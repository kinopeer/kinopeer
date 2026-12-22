import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { AuthError, signOut } from '../api/auth'
import { failureOf } from '../api/connectionFailure'
import { ProwlarrKeyReadError, ProwlarrSetupError, getProwlarrStatus } from '../api/prowlarr'
import { APP_VERSION_FRESH_MS, APP_VERSION_KEY, getAppVersion, getCategories, unreachable } from '../api/qbittorrent'
import { TmdbKeyError, TmdbKeyReadError, checkTmdb } from '../api/tmdb'
import {
  SERVER_SETTINGS_FRESH_MS,
  SERVER_SETTINGS_KEY,
  SettingsError,
  checkTelegram,
  getServerSettings,
  type AddressStatus,
  type ServerSettings,
} from '../api/settings'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Icon, type IconName } from '../components/Icon'
import { IconButton } from '../components/IconButton'
import { Segmented } from '../components/Segmented'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { Toggle } from '../components/Toggle'
import { LANGUAGES, type LanguagePreference } from '../i18n'
import { notifyLanguage } from '../i18n/language'
import { useLanguage } from '../i18n/useLanguage'
import { BUG_REPORT_URL, IDEAS_URL, REPO_URL } from '../lib/links'
import { promptInstall, useInstallMethod, type ManualInstall } from '../pwa/install'
import { useRequest, type RequestState } from '../lib/useRequest'
import { sharedRequests } from '../logic/sharedRequests'
import { useOnScreen } from '../lib/useOnScreen'
import { useScrollRestoration } from '../lib/useScrollRestoration'
import { updateAndShareSettings, useSettings, type Settings } from '../settings/settings'
import type { ThemePreference } from '../theme/theme'
import { useTheme } from '../theme/useTheme'
import { categoryType } from '../torrents/titleLookup'
import { markIncomingSeen } from '../torrents/useIncoming'
import { clearTitleMatches } from '../torrents/useTitleMatches'
import tmdbLogo from '../assets/tmdb-logo.svg'
import { failureText } from '../lib/failureText'
import { unreachableText } from '../lib/unreachable'
import { ChangePasswordForm } from './ChangePasswordForm'
import { FoldersSheet } from './FoldersSheet'
import { SpeedQueueSheet } from './SpeedQueueSheet'
import { IncomingSheet } from './IncomingSheet'
import { InstallSheet } from './InstallSheet'
import { LiveActivityForm } from './LiveActivityForm'
import { ProwlarrKeyForm } from './ProwlarrKeyForm'
import { QbittorrentInterfaceDialog } from './QbittorrentInterfaceDialog'
import { QbittorrentLoginForm } from './QbittorrentLoginForm'
import { QbittorrentPasswordForm } from './QbittorrentPasswordForm'
import { canSetQbittorrentPassword } from './qbittorrentPassword'
import { WebuiPasswordSheet } from './WebuiPasswordSheet'
import { WebuiSessionSheet } from './WebuiSessionSheet'
import { TelegramForm } from './TelegramForm'
import { ActionRow } from './ActionRow'
import { AllowedHostsSettings } from './AllowedHostsSettings'
import { TelemetrySettings } from './TelemetrySettings'
import { UpdateCheckSetting } from './UpdateCheckSetting'
import { UpdateNotice } from './UpdateNotice'
import { useNoIncoming } from './useNoIncoming'
import { usePushDevice } from './usePushDevice'
import { TmdbKeyForm } from './TmdbKeyForm'
import './SettingsScreen.css'

/** Location state from another screen: the TMDB key sheet open (from Search when the key is missing), or the page at its Privacy section. */
export interface SettingsLocationState {
  editTmdbKey?: boolean
  /** Sent from Downloads' sheet about telemetry: the page opens at its Privacy section, where the switches are. */
  privacy?: boolean
}

/**
 * What a connection's card says: still checking, connected (perhaps with a warning), why not, or
 * that an optional one isn't set up.
 */
type ConnectionStatus = { state: 'loading'; message?: string } | { state: 'ok' | 'warn' | 'error' | 'off'; message: string }

/** The status of a check: `ok` describes what it answered, `failed` why it failed. */
function connectionStatus<T>(
  check: RequestState<T>,
  ok: (data: T) => { message: string; warn?: boolean },
  failed: (error: unknown) => string,
): ConnectionStatus {
  if (check.loading) return { state: 'loading' }
  if (check.error !== undefined) return { state: 'error', message: failed(check.error) }
  const { message, warn } = ok(check.data as T)
  return { state: warn ? 'warn' : 'ok', message }
}

const CONNECTION_CLASS = { loading: 'is-loading', ok: 'is-ok', warn: 'is-warn', error: 'is-err', off: '' } as const
const MESSAGE_CLASS = { loading: 'c2', ok: 'c2', warn: 'c-warn', error: 'c-err', off: 'c3' } as const

interface ConnectionRowProps {
  name: string
  icon: IconName
  status: ConnectionStatus
  /** Runs the check again; no Test without it. */
  onTest?: () => void
  /** Accessible name of the edit button, shown only with `onEdit`. */
  editLabel?: string
  onEdit?: () => void
  /** The edit button's icon; a key by default. */
  editIcon?: IconName
  /** Shown in place of the edit button and Test while the status is `off`, or always without Test: the button that sets it up. */
  setUpLabel?: string
  /** Disables the set-up and edit buttons while what they start is in flight; Test is disabled while the status is loading anyway. */
  busy?: boolean
  /** Under the status while it's a warning: a link that opens what to do about it. */
  helpLabel?: string
  onHelp?: () => void
  helpRef?: Ref<HTMLButtonElement>
}

/** One service's connection: its status, and Test to check it again, or Set up while it's `off`. */
function ConnectionRow({ name, icon, status, onTest, editLabel, onEdit, editIcon = 'key', setUpLabel, busy, helpLabel, onHelp, helpRef }: ConnectionRowProps) {
  const { t } = useTranslation()
  const { state } = status
  return (
    <li className={`ks-conn ${CONNECTION_CLASS[state]}`}>
      <span className="ks-conn-ic" aria-hidden="true">
        {state === 'loading' ? (
          <span className="ks-spin" />
        ) : (
          <Icon name={state === 'ok' ? 'check-circle' : state === 'warn' ? 'alert' : icon} />
        )}
      </span>
      <span className="settings-conn-text">
        <span className="settings-conn-name">{name}</span>
        <span className={`t-cap ${MESSAGE_CLASS[state]}`} role="status">
          {status.message ?? t('settings.testing')}
        </span>
        {state === 'warn' && onHelp && (
          <span className="t-cap">
            <button ref={helpRef} type="button" className="text-link touch-line" aria-haspopup="dialog" onClick={onHelp}>
              {helpLabel}
            </button>
          </span>
        )}
      </span>
      {(state === 'off' || !onTest) && setUpLabel && onEdit ? (
        <Button variant="secondary" size="sm" disabled={busy} onClick={onEdit}>
          {setUpLabel}
        </Button>
      ) : (
        <>
          {onEdit && editLabel && <IconButton icon={editIcon} label={editLabel} disabled={busy} onClick={onEdit} />}
          {onTest && (
            <Button variant="secondary" size="sm" disabled={state === 'loading'} onClick={onTest}>
              {t('settings.test')}
            </Button>
          )}
        </>
      )}
    </li>
  )
}

/** The address saved from the app, which a form starts from. */
function savedUrl(address: AddressStatus | undefined): string | undefined {
  return address?.source === 'saved' ? address.url : undefined
}

/** A row in About that shows a value; "—" while it isn't known (Connections says why). */
function AboutValue({ label, value }: { label: string; value: string | number | undefined }) {
  const { t } = useTranslation()
  return (
    <li className="settings-row-static">
      <span className="settings-row-text">{label}</span>
      {value === undefined ? (
        <span className="settings-row-unknown">
          <span aria-hidden="true">—</span>
          <span className="sr-only">{t('settings.versionUnknown')}</span>
        </span>
      ) : (
        <span className="c3 ks-num">{value}</span>
      )}
    </li>
  )
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={`settings-section ${id}`} aria-labelledby={id}>
      <h2 id={id} className="ks-label settings-section-title">
        {title}
      </h2>
      {children}
    </section>
  )
}

/**
 * The download defaults that are on/off switches, in order; each is labelled by `add.<key>`. Notify
 * when finished shows only while a channel is set up, as the switch on a torrent's page.
 */
const DEFAULT_SWITCHES = ['startPaused', 'sequential', 'firstLastPieces', 'mediaNames'] as const satisfies readonly (keyof Settings)[]
const NOTIFY_SWITCHES = ['startPaused', 'sequential', 'firstLastPieces', 'notify', 'mediaNames'] as const satisfies readonly (keyof Settings)[]

export interface SettingsScreenProps {
  /**
   * Saves qBittorrent's login and address and checks the app's session at them (`useQbitSession`'s
   * `signIn`), so the sidebar's version follows, and an old qBittorrent there is said to be too old.
   */
  signIn: (username: string, password: string, url?: string) => Promise<ServerSettings>
}

export function SettingsScreen({ signIn }: SettingsScreenProps) {
  const { t, i18n } = useTranslation()
  const { preference, setPreference } = useTheme()
  const language = useLanguage()
  const [settings, update] = useSettings()
  const [tmdbKeyVersion, setTmdbKeyVersion] = useState(0)
  const installMethod = useInstallMethod()
  const [installSteps, setInstallSteps] = useState<ManualInstall | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const [editingKey, setEditingKey] = useState(
    () => (location.state as SettingsLocationState | null)?.editTmdbKey === true,
  )
  const [editingProwlarrKey, setEditingProwlarrKey] = useState(false)
  const [editingQbittorrent, setEditingQbittorrent] = useState(false)
  // What qBittorrent's sheet shows: its address and login, or its own password (#800), and why a login is asked for again.
  const [qbittorrentView, setQbittorrentView] = useState<'login' | 'password'>('login')
  const [loginNeeded, setLoginNeeded] = useState<'not-kept' | 'login-rejected'>()
  const [changingWebuiPassword, setChangingWebuiPassword] = useState(false)
  const [changingSession, setChangingSession] = useState(false)
  const [prowlarrKeyVersion, setProwlarrKeyVersion] = useState(0)
  const [changingPassword, setChangingPassword] = useState(false)
  const [switchingInterface, setSwitchingInterface] = useState(false)
  const [editingTelegram, setEditingTelegram] = useState(false)
  const [editingLiveActivity, setEditingLiveActivity] = useState(false)
  // Bumped on each token saved from the sheet, so the card checks again: a renewed token of the same bot keeps its name.
  const [telegramVersion, setTelegramVersion] = useState(0)
  const [editingFolders, setEditingFolders] = useState(false)
  const [editingSpeed, setEditingSpeed] = useState(false)
  const toast = useToast()
  // Asked after each passing qBittorrent check (on opening, on Test) while
  // they're missing, so a check that finds it back loads them, and loaded selects don't empty on Test.
  const [categoriesLoad, setCategoriesLoad] = useState(0)
  const categories = useRequest(categoriesLoad === 0 ? null : `qbt|categories|${categoriesLoad}`, (signal) => getCategories(signal))
  // The last list loaded, kept while a reload after a category's create or delete is on its way and
  // when it fails, so the selects don't empty.
  const [loadedCategories, setLoadedCategories] = useState(categories.data)
  if (categories.data !== undefined && categories.data !== loadedCategories) setLoadedCategories(categories.data)
  const categoryList = categories.data ?? loadedCategories
  // The page's answer while it's fresh, else loaded once, and followed after: a save answers with the
  // new settings, which the client keeps as the page's, so a save sent from a Settings since left shows too (#545).
  const serverLoad = useRequest(SERVER_SETTINGS_KEY, (signal) => getServerSettings(signal), { freshFor: SERVER_SETTINGS_FRESH_MS })
  const server = serverLoad.data
  // The page comes back to where it was left once the server's settings have come or failed, not at
  // once: its checks change no heights, but what reads those settings (the Telegram, push and Live
  // Activity rows, the Notify when finished switches) comes above the place with the answer, which a
  // stale one asks again (#667). The WebUI build has its answer from qBittorrent, so it settles there too.
  useScrollRestoration(!serverLoad.loading, '/settings')
  // Sent to the switches: the page goes to them once the server's settings have come, since the rows
  // above that read them (Telegram, push, the Live Activity) would push them down after, then the
  // entry forgets it, so Back, Forward and a reload keep where it was left. A passive effect: App's
  // new screen at the top is a parent's layout effect, which runs after the screen's own.
  const toPrivacy = (location.state as SettingsLocationState | null)?.privacy === true && !serverLoad.loading
  useEffect(() => {
    if (!toPrivacy) return
    document.getElementById('settings-privacy')?.scrollIntoView?.({ block: 'start' })
    void navigate(location.pathname, { replace: true, state: null })
  }, [toPrivacy, navigate, location.pathname])
  /** Keeps settings the client didn't keep itself (a refusal's, the login turned off) as the page's. */
  const keepServer = (changed: ServerSettings) => sharedRequests.set<ServerSettings>(SERVER_SETTINGS_KEY, changed)
  /**
   * The page's settings as they are now, for a request that settles after its render: a save may have
   * come in meanwhile. None while a request for them is on its way, whose answer is the page's next.
   */
  const latestServer = () => sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data
  // Whether Kinopeer's own login is on is its server's environment's, fixed while it runs, so the
  // page's answer says it however old: the Sign-in section is there from the first render rather
  // than added under the rows when a stale answer is asked again (a layout shift on desktop).
  const [keptAuth] = useState(() => sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.auth)
  // Whether this install offers the update check is fixed while the page runs (the server's
  // environment, or the WebUI build's version, #716): the switch is there from the first render, so nothing below it moves when
  // the page's answer is asked again.
  const [keptUpdates] = useState(() => sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.updates)
  const updates = server ? server.updates : keptUpdates
  // As the update check's: a server that has the allowed addresses keeps having them, so the
  // section is there from the first render. Not where every address is let in (Umbrel's package),
  // where there's nothing to allow, nor in the WebUI build, which has no server of its own.
  const [keptHosts] = useState(() => sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data.allowedHosts)
  const allowedHosts = __WEBUI__ ? undefined : server ? server.allowedHosts : keptHosts
  // Set when the server answers that its login is off, which it was turned since that answer.
  const [loginOff, setLoginOff] = useState(false)
  // The WebUI build has no Kinopeer server, so nothing here that needs one: its login, an address
  // the server keeps, its notifications.
  const auth = __WEBUI__ || loginOff ? undefined : server ? server.auth : keptAuth
  // Nothing in the Sign-in section can work any more: it goes, and the page's answer says so too,
  // so Settings opened again doesn't offer it. With a request for them on its way, its answer is the
  // page's next and says it itself: keeping one now would put a partial answer in its place.
  const loginTurnedOff = () => {
    setChangingPassword(false)
    setLoginOff(true)
    const latest = latestServer()
    if (latest) keepServer({ ...latest, auth: { enabled: false } })
    toast.show(t('settings.signInTurnedOff'))
  }
  const names = (categoryList ?? []).map((category) => category.name).sort((a, b) => a.localeCompare(b))
  const sharedTmdbKey = server?.tmdb.source === 'shared'
  // An address changes here only where the server would take one from the app: behind its own login,
  // and where its environment doesn't set it, which it shows as set on the server, not its value.
  const fromApp = (address: AddressStatus | undefined) => auth?.enabled === true && address !== undefined && address.source !== 'env'
  const qbittorrentFromApp = fromApp(server?.qbittorrent.address)
  // qBittorrent's own password is set from here where Kinopeer signs in with a login saved from the
  // app, behind its own login (#800); in the WebUI build from the Sign-in section.
  const qbittorrentPassword = !__WEBUI__ && canSetQbittorrentPassword(server)
  const editQbittorrent = (view: 'login' | 'password') => {
    setQbittorrentView(view)
    setLoginNeeded(undefined)
    setEditingQbittorrent(true)
  }
  // In the WebUI build, which has no such login, Prowlarr's address is the app's all the same.
  const prowlarrFromApp = __WEBUI__ || fromApp(server?.prowlarr.address)

  // The checks behind Connections, run here so About shows the versions they answer with and
  // starts none of its own; a check running again or failing has no data, so About shows "—".
  // A new key changes its check's key, so it runs again.
  // qBittorrent's takes the session check's answer while it's fresh; Test asks again.
  const qbittorrent = useRequest(APP_VERSION_KEY, (signal) => getAppVersion(signal), { freshFor: APP_VERSION_FRESH_MS })
  // Set while rendering rather than in an effect, so the categories' request goes out with this render.
  const qbittorrentAnswered = qbittorrent.data !== undefined
  const [answeredBefore, setAnsweredBefore] = useState(false)
  if (answeredBefore !== qbittorrentAnswered) {
    setAnsweredBefore(qbittorrentAnswered)
    if (qbittorrentAnswered && categories.data === undefined) setCategoriesLoad((n) => n + 1)
  }
  const prowlarr = useRequest(`check|prowlarr|${prowlarrKeyVersion}`, (signal) => getProwlarrStatus(signal))
  const tmdb = useRequest(`check|tmdb|${tmdbKeyVersion}`, (signal) => checkTmdb(signal))
  // Asked only with a bot, and again for each bot saved (its name is in the key).
  const telegram = __WEBUI__ ? undefined : server?.telegram
  const telegramCheck = useRequest(telegram?.bot ? `check|telegram|${telegram.bot}|${telegramVersion}` : null, (signal) => checkTelegram(signal))
  // The card's check as the last render has it, read when a save from the sheet settles, since it may have
  // failed while the save was on its way.
  const telegramCheckNow = useRef(telegramCheck)
  useLayoutEffect(() => {
    telegramCheckNow.current = telegramCheck
  })

  /** A check's service didn't answer, or Kinopeer's server didn't answer for it, as the qBittorrent card says (#566). */
  const noAnswer = (error: unknown, service: 'prowlarr' | 'tmdb' | 'telegram') =>
    unreachableText(unreachable(error))
      ? t('noAnswer.qbittorrent_kinopeer')
      : // In the WebUI build, qBittorrent may not have given the TMDB key or Prowlarr's: it didn't answer, not the service.
        t(__WEBUI__ && (error instanceof TmdbKeyReadError || error instanceof ProwlarrKeyReadError) ? 'noAnswer.qbittorrent' : `noAnswer.${service}`)

  /** The Telegram card: a failed check first, then what the settings say of the chat. */
  const telegramStatus = (): ConnectionStatus => {
    if (!telegram?.bot) return { state: 'off', message: t('telegram.notSetUp') }
    return connectionStatus(
      telegramCheck,
      () =>
        !telegram.chat
          ? { message: t('telegram.noChat'), warn: true }
          : telegram.refused === 'chat'
            ? { message: t('telegram.chatRefused', { chat: telegram.chat.name }), warn: true }
            : { message: t('telegram.sendsTo', { chat: telegram.chat.name, bot: telegram.bot }) },
      (error) =>
        error instanceof SettingsError && error.code === 'token-rejected' ? t('telegram.tokenRejected') : noAnswer(error, 'telegram'),
    )
  }

  // No peer connects to qBittorrent (#799): its card warns, and once it was seen the dot that led here goes.
  const { warn: noIncoming, publishedPort } = useNoIncoming()
  const [showingIncoming, setShowingIncoming] = useState(false)
  const incomingHelp = useRef<HTMLButtonElement>(null)
  useOnScreen(incomingHelp, noIncoming && qbittorrent.data !== undefined, markIncomingSeen)

  // Only where the server shows Live Activities (1.4 and later). Asks Notify! nothing as Settings opens:
  // the card says what the server last heard from it, and the sheet's test shows one on the iPhone.
  const liveActivity = __WEBUI__ ? undefined : server?.liveActivity

  /** The Live Activity card: the device, or what Notify! refused the last time the server sent one. */
  const liveActivityStatus = (): ConnectionStatus => {
    if (!liveActivity?.device) return { state: 'off', message: t('liveActivity.notSetUp') }
    if (liveActivity.refused === 'token') return { state: 'error', message: t('liveActivity.tokenRejected') }
    if (liveActivity.refused === 'device') return { state: 'warn', message: t('liveActivity.deviceRefused') }
    return { state: 'ok', message: t('liveActivity.on', { device: liveActivity.device }) }
  }

  // Read from this browser, asking the server nothing; only where the server sends push (1.1 and later).
  const push = usePushDevice(notifyLanguage(i18n.resolvedLanguage))

  /** The push card: what this device can do, or what the last action did. */
  const pushStatus = (): ConnectionStatus => {
    const { state, busy, outcome } = push
    // A test says Testing…, as every other card's.
    if (!state || busy) return { state: 'loading', message: busy === 'on' ? t('push.turningOn') : busy === 'off' ? t('push.turningOff') : undefined }
    if (outcome && !outcome.ok) return { state: 'error', message: outcome.message }
    if (state.kind === 'on') return { state: 'ok', message: outcome?.message ?? t('push.on') }
    if (state.kind === 'denied') return { state: 'warn', message: t('push.denied') }
    if (state.kind === 'off') return { state: 'off', message: outcome?.message ?? t('push.off') }
    return { state: 'off', message: t(`push.${state.kind === 'install' ? 'install' : state.kind === 'unsupported' ? 'unsupported' : 'needsHttps'}`) }
  }

  /**
   * Changes download defaults in the WebUI build, and says so when qBittorrent had no room to keep
   * them for every device, so they're saved in this browser alone, and a reload brings back the
   * value qBittorrent keeps, if any. The server build calls `update`.
   */
  const updateShared = (changes: Partial<Settings>) =>
    void updateAndShareSettings(changes).then((outcome) => {
      if (outcome === 'store-full') toast.show(t('webui.defaultsStoreFull'), { icon: 'alert' })
    })

  const categoryField = (type: 'movie' | 'tv') => {
    const key: keyof Settings = type === 'movie' ? 'movieCategory' : 'tvCategory'
    const automatic = names.find((name) => categoryType(name) === type)
    const id = `settings-category-${type}`
    const value = settings[key] && names.includes(settings[key]) ? settings[key] : ''
    return (
      <div className="ks-field">
        <label htmlFor={id} className="ks-label settings-field-label">
          <Icon name={type === 'movie' ? 'film' : 'tv'} size={18} />
          {type === 'movie' ? t('settings.moviesCategory') : t('settings.seriesCategory')}
        </label>
        <span className="settings-select">
          <select
            id={id}
            value={value}
            disabled={!categoryList}
            onChange={(event) => (__WEBUI__ ? updateShared : update)({ [key]: event.target.value || undefined })}
          >
            <option value="">
              {automatic ? t('settings.categoryAuto', { name: automatic }) : t('category.none')}
            </option>
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <Icon name="chevron-down" size={18} />
        </span>
      </div>
    )
  }

  const themeOptions: { value: ThemePreference; label: string }[] = [
    { value: 'system', label: t('theme.system') },
    { value: 'dark', label: t('theme.dark') },
    { value: 'light', label: t('theme.light') },
  ]
  const languageOptions: { value: LanguagePreference; label: string }[] = [
    { value: 'system', label: t('language.system') },
    ...LANGUAGES.map((language) => ({ value: language.code, label: language.name })),
  ]
  const tmdbOptions: { value: Settings['tmdbLanguage']; label: string }[] = [
    { value: 'app', label: t('settings.tmdbAsApp') },
    { value: 'en-US', label: 'English' },
    { value: 'ru-RU', label: 'Русский' },
  ]

  return (
    <main className="settings">
      <h1 className="t-h1 settings-title">{t('nav.settings')}</h1>

      <Section id="settings-connections" title={t('settings.connections')}>
        <ul className="settings-conns">
          <ConnectionRow
            name="qBittorrent"
            icon="server"
            status={connectionStatus(qbittorrent, () => (noIncoming ? { message: t('settings.connectedNoIncoming'), warn: true } : { message: t('settings.connected') }), (error) => failureText(t, 'qbittorrent', failureOf(error)) ?? t('noAnswer.qbittorrent', { context: unreachableText(unreachable(error)) }))}
            onTest={qbittorrent.retry}
            editLabel={qbittorrentFromApp ? t('settings.changeQbittorrent') : qbittorrentPassword ? t('qbtPassword.edit') : undefined}
            onEdit={() => editQbittorrent(qbittorrentFromApp ? 'login' : 'password')}
            helpLabel={t('incoming.help')}
            onHelp={() => setShowingIncoming(true)}
            helpRef={incomingHelp}
          />
          <ConnectionRow
            name="Prowlarr"
            icon="search"
            status={connectionStatus(
              prowlarr,
              // Search finds nothing without indexers, so the card warns rather than only connects.
              ({ indexers }) =>
                indexers === 0 ? { message: t('settings.connectedNoIndexers'), warn: true } : { message: t('settings.connected') },
              (error) =>
                error instanceof ProwlarrSetupError ? t('settings.prowlarrSetup') : (failureText(t, 'prowlarr', failureOf(error)) ?? noAnswer(error, 'prowlarr')),
            )}
            onTest={prowlarr.retry}
            editLabel={t('prowlarrKey.change', { context: prowlarrFromApp ? 'address' : undefined })}
            onEdit={() => setEditingProwlarrKey(true)}
          />
          <ConnectionRow
            name="TMDB"
            icon="film"
            status={connectionStatus(
              tmdb,
              // Kinopeer's own key, behind its proxy: said, so the user knows a key of their own is optional.
              () => ({ message: sharedTmdbKey ? t('settings.connectedSharedKey') : t('settings.connected') }),
              (error) => (error instanceof TmdbKeyError ? t('settings.tmdbKey') : noAnswer(error, 'tmdb')),
            )}
            onTest={tmdb.retry}
            editLabel={sharedTmdbKey ? t('tmdbKey.useOwn') : t('tmdbKey.change')}
            onEdit={() => setEditingKey(true)}
          />
          {/* A server before 1.1 has no notifications: no card. */}
          {telegram && (
            <ConnectionRow
              name="Telegram"
              icon="bell"
              status={telegramStatus()}
              onTest={telegramCheck.retry}
              editLabel={t('telegram.edit')}
              editIcon="settings"
              onEdit={() => setEditingTelegram(true)}
              setUpLabel={t('telegram.setUp')}
            />
          )}
          {!__WEBUI__ && server?.push && (
            <ConnectionRow
              name={t('push.name')}
              icon="bell"
              status={pushStatus()}
              busy={!!push.busy}
              onTest={push.state?.kind === 'on' ? push.test : undefined}
              {...(push.state?.kind === 'on'
                ? { editLabel: t('push.turnOff'), editIcon: 'close', onEdit: push.turnOff }
                : push.state?.kind === 'off'
                  ? { setUpLabel: t('push.turnOn'), onEdit: push.turnOn }
                  : push.state?.kind === 'install'
                    ? { setUpLabel: t('install.action'), onEdit: () => setInstallSteps('ios') }
                    : {})}
            />
          )}
          {liveActivity && (
            <ConnectionRow
              name={t('liveActivity.name')}
              icon="bell"
              status={liveActivityStatus()}
              editLabel={t('liveActivity.edit')}
              editIcon="settings"
              onEdit={() => setEditingLiveActivity(true)}
              {...(!liveActivity.device && { setUpLabel: t('telegram.setUp') })}
            />
          )}
        </ul>
        {/* Where the addresses are set: on Kinopeer's server, which the WebUI build has none of. */}
        {!__WEBUI__ && (
          <p className="t-cap c3 settings-hint">{t('settings.connectionsHint', { context: qbittorrentFromApp || prowlarrFromApp ? 'app' : undefined })}</p>
        )}
      </Section>

      <Section id="settings-defaults" title={t('settings.downloadDefaults')}>
        <div className="ks-card settings-card">
          {categoryField('movie')}
          {categoryField('tv')}
          {(!__WEBUI__ && server?.notifications ? NOTIFY_SWITCHES : DEFAULT_SWITCHES).map((key) => (
            <div key={key} className="settings-toggle">
              <span className="t-body">{t(`add.${key}`)}</span>
              <Toggle label={t(`add.${key}`)} checked={settings[key]} onChange={(on) => (__WEBUI__ ? updateShared : update)({ [key]: on })} />
            </div>
          ))}
        </div>
        <p className="t-cap c3 settings-hint">{t('settings.defaultsHint')}</p>
        {/* Not changed per download: it names the folder wherever naming runs, the torrent's page included. */}
        <div className="ks-card settings-card">
          <div className="settings-toggle">
            <span className="t-body">{t('settings.tmdbIds')}</span>
            <Toggle label={t('settings.tmdbIds')} aria-describedby="settings-tmdb-ids-hint" checked={settings.tmdbIds} onChange={(on) => (__WEBUI__ ? updateShared : update)({ tmdbIds: on })} />
          </div>
        </div>
        <p id="settings-tmdb-ids-hint" className="t-cap c3 settings-hint">
          {t('settings.tmdbIdsHint')}
        </p>
        {/* qBittorrent's own, set once: loaded when opened, so the page asks qBittorrent nothing more. */}
        <ul className="ks-card settings-rows">
          <ActionRow icon="folder" label={t('move.known')} hint={t('settings.foldersHint')} onClick={() => setEditingFolders(true)} />
          <ActionRow icon="gauge" label={t('speed.title')} hint={t('speed.hint')} onClick={() => setEditingSpeed(true)} />
        </ul>
      </Section>

      <Section id="settings-appearance" title={t('settings.appearance')}>
        <div className="ks-card settings-card">
          <div className="ks-field">
            <span className="ks-label">{t('theme.label')}</span>
            <Segmented options={themeOptions} value={preference} onChange={setPreference} label={t('theme.label')} />
          </div>
          <div className="ks-field">
            <span className="ks-label">{t('language.label')}</span>
            <Segmented
              options={languageOptions}
              value={language.preference}
              onChange={language.setPreference}
              label={t('language.label')}
            />
          </div>
          <div className="ks-field">
            <span className="ks-label">{t('settings.tmdbLanguage')}</span>
            <Segmented
              options={tmdbOptions}
              value={settings.tmdbLanguage}
              onChange={(tmdbLanguage) => update({ tmdbLanguage })}
              label={t('settings.tmdbLanguage')}
            />
          </div>
        </div>
      </Section>

      {/* Kinopeer's own login, only when it's on: on Umbrel the login in front is the only one. */}
      {auth?.enabled && (
        <Section id="settings-sign-in" title={t('settings.signIn')}>
          <ul className="ks-card settings-rows">
            {auth.source === 'saved' && (
              <ActionRow
                icon="key"
                label={t('settings.changePassword')}
                hint={t('settings.changePasswordHint')}
                onClick={() => setChangingPassword(true)}
              />
            )}
            <ActionRow
              icon="log-out"
              label={t('settings.signOut')}
              hint={t('settings.signOutHint')}
              onClick={() =>
                void signOut().catch((error: unknown) =>
                  error instanceof AuthError && error.code === 'auth-off'
                    ? loginTurnedOff()
                    : toast.show(t('settings.signOutFailed'), { icon: 'alert' }),
                )
              }
            />
          </ul>
          {auth.source === 'env' && <p className="t-cap c3 settings-hint">{t('settings.passwordFromEnv')}</p>}
        </Section>
      )}

      {/* As the Alternative WebUI, qBittorrent's login is Kinopeer's: the same section, its rows qBittorrent's. */}
      {__WEBUI__ && (
        <Section id="settings-sign-in" title={t('settings.signIn')}>
          <ul className="ks-card settings-rows">
            <ActionRow icon="key" label={t('settings.changePassword')} hint={t('webui.passwordHint')} onClick={() => setChangingWebuiPassword(true)} />
            <ActionRow icon="clock" label={t('webui.session')} hint={t('webui.sessionRowHint')} onClick={() => setChangingSession(true)} />
          </ul>
        </Section>
      )}

      {allowedHosts && !allowedHosts.any && (
        <Section id="settings-addresses" title={t('allowedHosts.title')}>
          <AllowedHostsSettings hosts={allowedHosts} />
        </Section>
      )}

      <Section id="settings-privacy" title={t('telemetry.title')}>
        {/* An answer without the switches: the server can't read settings.json and sends nothing (#641). */}
        <TelemetrySettings unreadable={serverLoad.data !== undefined && !serverLoad.data.telemetry} />
        {updates && <UpdateCheckSetting updates={updates} />}
      </Section>

      <Section id="settings-about" title={t('settings.about')}>
        {updates?.available && <UpdateNotice version={updates.available} install={updates.install} />}
        <ul className="ks-card settings-rows">
          <AboutValue label={t('settings.version')} value={__APP_VERSION__} />
          <AboutValue label={t('settings.qbtVersion')} value={qbittorrent.data} />
          <AboutValue label={t('settings.prowlarrVersion')} value={prowlarr.data?.version} />
          <AboutValue label={t('settings.indexers')} value={prowlarr.data?.indexers} />
          {installMethod && (
            <ActionRow
              icon="download"
              label={t('settings.installApp')}
              hint={t('settings.installAppHint')}
              onClick={() => (installMethod === 'prompt' ? void promptInstall() : setInstallSteps(installMethod))}
            />
          )}
          <ActionRow
            icon="refresh"
            label={t('settings.clearCache')}
            hint={t('settings.clearCacheHint')}
            onClick={() => {
              void clearTitleMatches().then(() => toast.show(t('settings.cacheCleared')))
            }}
          />
          {/* Rare, so here rather than in plain view; where qBittorrent serves Kinopeer, the only way back to its own interface but its desktop app. */}
          {__WEBUI__ && (
            <ActionRow
              icon="server"
              label={t('webui.switchInterface')}
              hint={t('webui.switchInterfaceHint')}
              onClick={() => setSwitchingInterface(true)}
            />
          )}
        </ul>
        <ul className="ks-card settings-rows">
          <ActionRow href={IDEAS_URL} icon="star" label={t('settings.ideas')} hint={t('settings.ideasHint')} />
          <ActionRow href={BUG_REPORT_URL} icon="alert" label={t('settings.reportBug')} hint={t('settings.reportBugHint')} />
          <ActionRow href={REPO_URL} icon="globe" label={t('settings.sourceCode')} hint={t('settings.sourceCodeHint')} />
        </ul>
        <div className="settings-tmdb">
          <img className="settings-tmdb-logo" src={tmdbLogo} alt={t('common.tmdb')} width={42} height={18} />
          <p className="t-cap c3">
            {t('settings.tmdbSource')}{' '}
            {/* TMDB's required wording, in English in every language. */}
            <span lang="en">{t('settings.tmdbNotice')}</span>
          </p>
        </div>
      </Section>

      <IncomingSheet open={showingIncoming} onClose={() => setShowingIncoming(false)} publishedPort={publishedPort} />
      <InstallSheet platform={installSteps} onClose={() => setInstallSteps(null)} />
      {/* The build reads first, so the server's leaves the dialog out. */}
      {__WEBUI__ && switchingInterface && <QbittorrentInterfaceDialog onClose={() => setSwitchingInterface(false)} />}
      <FoldersSheet open={editingFolders} onClose={() => setEditingFolders(false)} onCategoriesChanged={() => setCategoriesLoad((n) => n + 1)} />
      <SpeedQueueSheet open={editingSpeed} onClose={() => setEditingSpeed(false)} />
      <SheetPresence>
        <Sheet open={editingKey} onClose={() => setEditingKey(false)} title={t('tmdbKey.sheetTitle')}>
          <TmdbKeyForm
            forget={
              server?.tmdb.source === 'saved' && server.tmdb.fallback
                ? {
                    to: server.tmdb.fallback,
                    onForgotten: (changed) => {
                      setEditingKey(false)
                      toast.show(t(changed.tmdb.source === 'shared' ? 'tmdbKey.forgottenToShared' : 'tmdbKey.forgottenToServer'))
                      setTmdbKeyVersion((n) => n + 1)
                    },
                  }
                : undefined
            }
            onSaved={() => {
              setEditingKey(false)
              toast.show(t('tmdbKey.saved'))
              setTmdbKeyVersion((n) => n + 1)
            }}
          />
        </Sheet>
      </SheetPresence>
      <SheetPresence>
        <Sheet open={editingTelegram} onClose={() => setEditingTelegram(false)} title={t('telegram.sheetTitle')}>
          {telegram && (
            <TelegramForm
              telegram={telegram}
              onChanged={(_, saved) => {
                if (saved === 'token') setTelegramVersion((n) => n + 1)
                // A chat or a test that went through shows Telegram answers, which a failed check said it didn't.
                else if (telegramCheckNow.current.error !== undefined) telegramCheckNow.current.retry()
              }}
              onRefused={(refused) => {
                const latest = latestServer()
                // Always there: the sheet is open only with Telegram's status, which every answer since has too.
                if (latest?.telegram) {
                  const changed = { ...latest, telegram: { ...latest.telegram, refused } }
                  // The refusal's 422 carries no settings, so the page's shared answer learns it here.
                  keepServer(changed)
                }
                // The card names a refused token through its own check, which may have passed before. A refused chat
                // shows Telegram answers (the server asked it which part it refused), which a failed check said it didn't.
                if (refused === 'token' || telegramCheckNow.current.error !== undefined) telegramCheckNow.current.retry()
              }}
              onTurnedOff={() => {
                setEditingTelegram(false)
                toast.show(t('telegram.turnedOff'))
              }}
            />
          )}
        </Sheet>
      </SheetPresence>
      <SheetPresence>
        <Sheet open={editingLiveActivity} onClose={() => setEditingLiveActivity(false)} title={t('liveActivity.sheetTitle')}>
          {liveActivity && (
            <LiveActivityForm
              liveActivity={liveActivity}
              onRefused={(refused, device) => {
                const latest = latestServer()
                // Only for the device tested: another saved meanwhile (from another browser, say) wasn't refused.
                if (latest?.liveActivity && latest.liveActivity.device === device) {
                  // The refusal's 422 carries no settings, so the page's shared answer learns it here.
                  keepServer({ ...latest, liveActivity: { ...latest.liveActivity, refused } })
                }
              }}
              onTurnedOff={() => {
                setEditingLiveActivity(false)
                toast.show(t('liveActivity.turnedOff'))
              }}
            />
          )}
        </Sheet>
      </SheetPresence>
      <SheetPresence>
        <Sheet open={changingPassword} onClose={() => setChangingPassword(false)} title={t('settings.changePassword')}>
          <ChangePasswordForm
            onChanged={() => {
              setChangingPassword(false)
              toast.show(t('settings.passwordChanged'), { icon: 'check' })
            }}
            onLoginOff={loginTurnedOff}
          />
        </Sheet>
      </SheetPresence>
      <SheetPresence>
        <Sheet
          open={editingQbittorrent}
          onClose={() => setEditingQbittorrent(false)}
          title={t(qbittorrentView === 'password' ? 'qbtPassword.title' : 'settings.qbittorrentSheetTitle')}
          leading={
            qbittorrentView === 'password' &&
            qbittorrentFromApp && <IconButton icon="chevron-left" label={t('common.back')} iconSize={24} onClick={() => setQbittorrentView('login')} />
          }
        >
          {qbittorrentView === 'password' ? (
            <QbittorrentPasswordForm
              username={server?.qbittorrent.username}
              onChanged={() => {
                setEditingQbittorrent(false)
                toast.show(t('qbtPassword.changed'), { icon: 'check' })
              }}
              onLoginNeeded={(why) => {
                // Kinopeer has no login that works now: the sheet asks for it, as the connect screen would.
                setLoginNeeded(why)
                setQbittorrentView('login')
              }}
            />
          ) : (
          <QbittorrentLoginForm
            className="key-form"
            header={loginNeeded && <Banner tone="error">{t(loginNeeded === 'not-kept' ? 'qbtPassword.notKept' : 'qbtPassword.loginRejected')}</Banner>}
            actions={
              qbittorrentPassword &&
              !loginNeeded && (
                <Button variant="ghost" size="lg" block onClick={() => setQbittorrentView('password')}>
                  {t('qbtPassword.offer')}
                </Button>
              )
            }
            askAddress={qbittorrentFromApp}
            initialAddress={savedUrl(server?.qbittorrent.address)}
            addressFromApp={qbittorrentFromApp}
            onSubmit={signIn}
            onSaved={() => {
              setEditingQbittorrent(false)
              toast.show(t('settings.qbittorrentSaved'))
              // The row and the categories come from the qBittorrent at the new address.
              qbittorrent.retry()
              // The old qBittorrent's list isn't kept for the new one.
              setLoadedCategories(undefined)
              setCategoriesLoad((n) => n + 1)
            }}
            onEnvAddress={() => {
              // The environment's address wins now: the row offers no change once the settings say so,
              // and its check runs at that address.
              setEditingQbittorrent(false)
              toast.show(t('connect.envAddress'))
              serverLoad.retry()
              qbittorrent.retry()
            }}
          />
          )}
        </Sheet>
      </SheetPresence>
      {__WEBUI__ && <WebuiPasswordSheet open={changingWebuiPassword} onClose={() => setChangingWebuiPassword(false)} />}
      {__WEBUI__ && <WebuiSessionSheet open={changingSession} onClose={() => setChangingSession(false)} />}
      <SheetPresence>
        <Sheet
          open={editingProwlarrKey}
          onClose={() => setEditingProwlarrKey(false)}
          title={t('prowlarrKey.sheetTitle', { context: prowlarrFromApp ? 'address' : undefined })}
        >
          <ProwlarrKeyForm
            canForget={server?.prowlarr.source === 'saved' && server.prowlarr.serverKey}
            askAddress={prowlarrFromApp}
            initialAddress={savedUrl(server?.prowlarr.address)}
            addressFromApp={server?.prowlarr.address.source === 'saved'}
            onSaved={() => {
              setEditingProwlarrKey(false)
              toast.show(t('prowlarrKey.saved', { context: prowlarrFromApp ? 'address' : undefined }))
              setProwlarrKeyVersion((n) => n + 1)
            }}
            onForgotten={() => {
              setEditingProwlarrKey(false)
              toast.show(t('prowlarrKey.forgotten'))
              setProwlarrKeyVersion((n) => n + 1)
            }}
            // The sheet keeps saying why; the settings asked again stop asking for an address, and
            // the row's check runs at the environment's.
            onEnvAddress={() => {
              serverLoad.retry()
              setProwlarrKeyVersion((n) => n + 1)
            }}
          />
        </Sheet>
      </SheetPresence>
    </main>
  )
}
