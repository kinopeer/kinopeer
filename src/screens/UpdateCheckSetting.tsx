import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SERVER_SETTINGS_KEY, SettingsError, getServerSettings, saveUpdateCheck, type ServerSettings, type UpdateStatus } from '../api/settings'
import { sharedRequests } from '../logic/sharedRequests'
import { useToast } from '../components/Toast'
import { PrivacySwitch } from './TelemetrySettings'
import { useTelemetryNotSaved } from './useTelemetryNotSaved'

/** The variable that sets the switch on the server (server/updateCheck.ts). */
const UPDATE_CHECK_ENV = 'KINOPEER_UPDATE_CHECK'

/**
 * Settings → Privacy's "Check for new versions" (#715): the server asks GitHub once a day while it's
 * on. A tap shows at once; the save's answer becomes the page's settings, so the dot in the navigation
 * goes with it, and a save that fails puts the switch back and says who didn't save it.
 */
export function UpdateCheckSetting({ updates }: { updates: UpdateStatus }) {
  const { t } = useTranslation()
  const toast = useToast()
  const notSaved = useTelemetryNotSaved()
  // What the last tap asked for, until its save settles; an earlier save settling doesn't take it back.
  const [asked, setAsked] = useState<boolean>()
  const latest = useRef(0)
  const change = (on: boolean) => {
    const save = ++latest.current
    setAsked(on)
    void saveUpdateCheck(on)
      .catch((error: unknown) => {
        if (error instanceof SettingsError && error.code === 'env-update-check') {
          // The environment set it since the page's settings were asked (a restart): the line its row
          // shows once they're asked again, naming the variable.
          toast.show(t('telemetry.fromEnv', { name: UPDATE_CHECK_ENV }), { icon: 'alert' })
          return void getServerSettings().then((settings) => sharedRequests.set<ServerSettings>(SERVER_SETTINGS_KEY, settings), () => {})
        }
        notSaved(error)
      })
      .finally(() => {
        if (save === latest.current) setAsked(undefined)
      })
  }
  return (
    <div className="ks-card settings-card">
      <PrivacySwitch
        label={t('update.check')}
        infoLabel={t('update.checkInfo')}
        hint={t('update.checkHint')}
        on={asked ?? updates.check.on}
        envName={updates.check.source === 'env' ? UPDATE_CHECK_ENV : undefined}
        onChange={change}
      />
    </div>
  )
}
