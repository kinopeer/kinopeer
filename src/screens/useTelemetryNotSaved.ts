import { useTranslation } from 'react-i18next'
import { SettingsError } from '../api/settings'
import { useToast } from '../components/Toast'

/**
 * Says in a toast who didn't save a telemetry change (a switch, the install ID's reset): Kinopeer's
 * server, which may not write its data folder, or in the WebUI build qBittorrent, whose store may be full.
 */
export function useTelemetryNotSaved(): (error: unknown) => void {
  const { t } = useTranslation()
  const toast = useToast()
  return (error) => {
    const code = error instanceof SettingsError ? error.code : undefined
    const message = !__WEBUI__
      ? code === 'storage'
        ? 'keyForm.storage'
        : 'telemetry.notSaved'
      : code === 'store-full'
        ? 'webui.telemetryStoreFull'
        : 'webui.telemetryNotSaved'
    toast.show(t(message), { icon: 'alert' })
  }
}
