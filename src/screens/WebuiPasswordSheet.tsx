import { useTranslation } from 'react-i18next'
import { getWebuiUsername } from '../api/qbittorrent/webui'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { useRequest } from '../lib/useRequest'
import { QbittorrentPasswordForm } from './QbittorrentPasswordForm'

export interface WebuiPasswordSheetProps {
  open: boolean
  onClose: () => void
}

/**
 * Settings → Sign-in's Change password in the WebUI build (#800): qBittorrent's login is Kinopeer's
 * there, so the password set is the one this person signs in with.
 */
export function WebuiPasswordSheet({ open, onClose }: WebuiPasswordSheetProps) {
  const { t } = useTranslation()
  const toast = useToast()
  // Only for the browser's password manager, which files the new password under it: the form works without it.
  const username = useRequest(open ? 'webui-username' : null, (signal) => getWebuiUsername(signal))
  return (
    <SheetPresence>
      <Sheet open={open} onClose={onClose} title={t('settings.changePassword')}>
        <QbittorrentPasswordForm
          username={username.data}
          onChanged={() => {
            onClose()
            toast.show(t('webui.passwordChanged'), { icon: 'check' })
          }}
          // Only the server's route answers these; the WebUI build's call never does.
          onLoginNeeded={onClose}
        />
      </Sheet>
    </SheetPresence>
  )
}
