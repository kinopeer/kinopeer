import { useTranslation } from 'react-i18next'
import { getListenPort } from '../api/qbittorrent'
import { Button } from '../components/Button'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useRequest } from '../lib/useRequest'
import './Install.css'

export interface IncomingSheetProps {
  open: boolean
  onClose: () => void
  /** The port the package publishes from qBittorrent's container: with qBittorrent at it, only the router is left. */
  publishedPort: number | null
}

/**
 * What to do when no peer connects to qBittorrent (#799), from its card in Settings. Names the port
 * qBittorrent listens at, asked when it opens; while it isn't known, or can't be had, the steps say
 * the same without it.
 */
export function IncomingSheet({ open, onClose, publishedPort }: IncomingSheetProps) {
  const { t } = useTranslation()
  const { data: port } = useRequest(open ? 'qbt|listen-port' : null, (signal) => getListenPort(signal))
  // Until the port is known, the package's.
  const published = publishedPort !== null && (port ?? publishedPort) === publishedPort
  const steps = [
    port === 0 && t('incoming.fixedPort'),
    port ? t('incoming.router', { port }) : t('incoming.router_unknown'),
    !published && t('incoming.container'),
  ].filter((step) => step !== false)
  return (
    <SheetPresence>
      <Sheet
        open={open}
        onClose={onClose}
        title={t('incoming.title')}
        footer={
          <Button block onClick={onClose}>
            {t('install.gotIt')}
          </Button>
        }
      >
        <div className="key-form">
          <p className="t-body c2">{t('incoming.why')}</p>
          <ol className="install-steps">
            {steps.map((step, index) => (
              <li key={step}>
                {steps.length > 1 && (
                  <span className="t-cap install-step-n ks-num" aria-hidden="true">
                    {index + 1}
                  </span>
                )}
                <span className="t-body install-step-text">{step}</span>
              </li>
            ))}
          </ol>
          <div className="ks-field">
            <p className="ks-label">{t('incoming.stays')}</p>
            <p className="t-body c2">{t('incoming.vpn')}</p>
            <p className="t-body c2">{t('incoming.provider')}</p>
            <p className="t-body c2">{t('incoming.docker')}</p>
          </div>
          <p className="t-cap c3">{t('incoming.goes')}</p>
        </div>
      </Sheet>
    </SheetPresence>
  )
}
