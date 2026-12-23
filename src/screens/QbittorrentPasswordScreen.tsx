import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getWebuiUsername } from '../api/qbittorrent/webui'
import type { ServerSettings } from '../api/settings'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { useToast } from '../components/Toast'
import { useRequest } from '../lib/useRequest'
import { QbittorrentLoginForm } from './QbittorrentLoginForm'
import { QbittorrentPasswordForm } from './QbittorrentPasswordForm'
import './ConnectScreen.css'

export interface QbittorrentPasswordScreenProps {
  /**
   * The username just signed in with, for the browser's password manager. None in the WebUI build when
   * the page opened with a session qBittorrent's own interface started: qBittorrent says it then.
   */
  username?: string
  /** The password just signed in with, sent as the current one, so it isn't asked again; none as with the username. */
  password?: string
  /** Saves qBittorrent's login on the server (`useQbitSession`'s `signIn`), for a password Kinopeer didn't keep. */
  signIn: (username: string, password: string) => Promise<ServerSettings>
  /** Set, permanent already, or signed in with the one set: the app goes on. */
  onDone: () => void
  /** In the WebUI build, qBittorrent's session ended while the step showed: the app checks it again. */
  onSessionEnded: () => void
}

/**
 * Onboarding's offer right after a login typed in Kinopeer (#800), or in the WebUI build's first setup
 * on a session the browser already had (#830): Kinopeer can't tell qBittorrent's temporary password from
 * a permanent one, so the text says when it's needed, and It's permanent already goes on.
 */
export function QbittorrentPasswordScreen({ username, password, signIn, onDone, onSessionEnded }: QbittorrentPasswordScreenProps) {
  const { t } = useTranslation()
  const toast = useToast()
  // Only for the password manager, as in Settings (`WebuiPasswordSheet`): the form works without it.
  const known = useRequest(username === undefined ? 'webui-username' : null, (signal) => getWebuiUsername(signal))
  // qBittorrent took the password, or refused Kinopeer's login, and the server has no login that works now.
  const [loginNeeded, setLoginNeeded] = useState<'not-kept' | 'login-rejected'>()

  if (loginNeeded) {
    return (
      <main className="screen connect">
        <QbittorrentLoginForm
          className="connect-form"
          header={
            <div className="connect-intro">
              <h1 className="t-h1">{t('connect.title')}</h1>
              <Banner tone="error">{t(loginNeeded === 'not-kept' ? 'qbtPassword.notKept' : 'qbtPassword.loginRejected')}</Banner>
            </div>
          }
          onSubmit={(name, typed) => signIn(name, typed)}
          // Refused, no password was set: the step comes back, with the login just typed. Not kept, one was.
          onSaved={loginNeeded === 'not-kept' ? onDone : () => setLoginNeeded(undefined)}
          onEnvAddress={onDone}
        />
      </main>
    )
  }

  return (
    <main className="screen connect">
      <div className="connect-form">
        <div className="connect-intro">
          <h1 className="t-h1">{t('qbtPassword.stepTitle')}</h1>
        </div>
        <QbittorrentPasswordForm
          username={username ?? known.data}
          knownCurrent={password}
          onChanged={() => {
            toast.show(t(__WEBUI__ ? 'webui.passwordChanged' : 'qbtPassword.changed'), { icon: 'check' })
            onDone()
          }}
          onLoginNeeded={setLoginNeeded}
          onSessionEnded={onSessionEnded}
          secondary={
            <Button variant="ghost" size="lg" block onClick={onDone}>
              {t('qbtPassword.notNeeded')}
            </Button>
          }
        />
      </div>
    </main>
  )
}
