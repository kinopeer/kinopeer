import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Torrent } from '../api/qbittorrent'
import { Icon } from '../components/Icon'
import { Toggle } from '../components/Toggle'
import { useDownloadToggle } from './useDownloadToggle'
import { useNotificationsAvailable } from './useNotificationsAvailable'
import { useNotifyToggle } from './useNotifyToggle'

export interface DownloadSettingsProps {
  torrent: Torrent
  /** qBittorrent is unreachable, or the torrent is being deleted: nothing can be changed. */
  disabled: boolean
  /** A category is being sent for the torrent, from anywhere. */
  categoryBusy: boolean
  /** Opens the Category sheet. */
  onCategory: () => void
  /** Automatic management's switch: what it shows, whether it's busy, and turning it on or off. */
  autoManagement: { on: boolean; busy: boolean; onChange: (on: boolean) => void }
}

/**
 * The torrent page's Download section, always open: the category, which opens its sheet, automatic
 * management, under which the category decides the torrent's folder, and, until
 * the torrent is complete, sequential download and first and last pieces first, which only change
 * how the rest downloads, and the notification when it finishes, while Kinopeer's server has a
 * channel to send it through.
 */
export function DownloadSettings({ torrent, disabled, categoryBusy, onCategory, autoManagement }: DownloadSettingsProps) {
  const { t } = useTranslation()
  const headingId = useId()
  const sequential = useDownloadToggle('seq_dl')
  const pieces = useDownloadToggle('f_l_piece_prio')
  const notify = useNotifyToggle()
  const notifications = useNotificationsAvailable()
  const category = torrent.category || t('category.none')

  return (
    <section aria-labelledby={headingId} className="torrent-download">
      <h2 id={headingId} className="torrent-download-heading">
        {t('torrent.download')}
      </h2>
      <button
        type="button"
        className="ks-row-btn torrent-download-row"
        aria-label={t('torrent.categoryValue', { category })}
        disabled={disabled || categoryBusy || autoManagement.busy}
        onClick={onCategory}
      >
        <span className="torrent-download-label torrent-download-key">{t('category.title')}</span>
        {/* A space the flex layout doesn't show, which keeps the words apart in the text axe reads (#407). */}
        {' '}
        <span className="t-label ks-trunc torrent-download-value">{category}</span>
        <Icon name="chevron-right" size={18} className="c3" />
      </button>
      <div className="torrent-download-row">
        <span className="torrent-download-label">{t('autoManagement.title')}</span>
        {/* A category change may turn it off too, so it waits for one in flight. */}
        <Toggle
          label={t('autoManagement.title')}
          checked={autoManagement.on}
          disabled={disabled || categoryBusy || autoManagement.busy}
          onChange={autoManagement.onChange}
        />
      </div>
      {torrent.progress < 1 &&
        [
          { toggle: sequential, label: t('add.sequential') },
          { toggle: pieces, label: t('add.firstLastPieces') },
          ...(notifications ? [{ toggle: notify, label: t('add.notify') }] : []),
        ].map(({ toggle, label }) => {
          const on = toggle.value(torrent)
          return (
            <div key={label} className="torrent-download-row">
              <span className="torrent-download-label">{label}</span>
              <Toggle
                label={label}
                checked={on}
                disabled={disabled || toggle.busy(torrent.hash)}
                onChange={(checked) => void toggle.set(torrent, checked)}
              />
            </div>
          )
        })}
    </section>
  )
}
