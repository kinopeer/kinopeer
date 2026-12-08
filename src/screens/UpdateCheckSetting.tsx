import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SERVER_SETTINGS_KEY, SettingsError, getServerSettings, saveUpdateCheck, type ServerSettings, type UpdateStatus } from '../api/settings'
import { UPDATE_CHECK_ENV } from '../logic/releaseVersion'
import { sharedRequests } from '../logic/sharedRequests'
import { useToast } from '../components/Toast'
import { PrivacySwitch } from './TelemetrySettings'
import { useTelemetryNotSaved } from './useTelemetryNotSaved'

/**
 * Settings → Privacy's "Check for new versions" (#715): the server asks GitHub once a day while it's
 * on, or as qBittorrent's Alternative WebUI the page, keeping what it found in qBittorrent (#716). A tap shows at once; the save's answer becomes the page's settings, so the dot in the navigation
 * goes with it, and a save that fails puts the switch back, says who didn't save it and asks the
 * settings again, since one whose answer was lost may have reached the server; so does an earlier
 * save settling after the last one did.
 */
export function UpdateCheckSetting({ updates }: { updates: UpdateStatus }) {
  const { t } = useTranslation()
  const toast = useToast()
  const notSaved = useTelemetryNotSaved()
  // What the last tap asked for, until its save settles; an earlier save settling doesn't take it back.
  const [asked, setAsked] = useState<boolean>()
  const latest = useRef(0)
  // Whether the last tap's save has settled: an earlier one settling after it answers with what is
  // older than the server's state, yet becomes the page's settings, so they're asked again.
  const latestSettled = useRef(false)
  // Kept only while no later tap was sent, whose own answer may come first and be newer.
  const askAgain = () => {
    const at = latest.current
    void getServerSettings().then((settings) => {
      if (at === latest.current) sharedRequests.set<ServerSettings>(SERVER_SETTINGS_KEY, settings)
    }, () => {})
  }
  const change = (on: boolean) => {
    const save = ++latest.current
    latestSettled.current = false
    setAsked(on)
    void saveUpdateCheck(on)
      .then(
        () => {
          // The last save's own answer comes before it counts as settled, below.
          if (latestSettled.current) askAgain()
        },
        (error: unknown) => {
          // The environment set it since the page's settings were asked (a restart): the line its row
          // shows once they're asked again, naming the variable.
          if (error instanceof SettingsError && error.code === 'env-update-check') toast.show(t('telemetry.fromEnv', { name: UPDATE_CHECK_ENV }), { icon: 'alert' })
          else notSaved(error)
          if (save === latest.current || latestSettled.current) askAgain()
        },
      )
      .finally(() => {
        if (save !== latest.current) return
        latestSettled.current = true
        setAsked(undefined)
      })
  }
  return (
    <div className="ks-card settings-card">
      <PrivacySwitch
        label={t('update.check')}
        infoLabel={t('update.checkInfo')}
        hint={t(__WEBUI__ ? 'webui.updateCheckHint' : 'update.checkHint')}
        on={asked ?? updates.check.on}
        envName={updates.check.source === 'env' ? UPDATE_CHECK_ENV : undefined}
        onChange={change}
      />
    </div>
  )
}
