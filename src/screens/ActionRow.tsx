import { useTranslation } from 'react-i18next'
import { Icon, type IconName } from '../components/Icon'

type ActionRowProps = {
  icon: IconName
  label: string
  hint: string
} & (
  /** A page on GitHub, opened in a new tab… */
  | { href: string; onClick?: never; disabled?: never }
  /** …or an action, `disabled` while it can't run yet. */
  | { onClick: () => void; disabled?: boolean; href?: never }
)

/** A row of Settings' lists (About, the folders, the install ID): an action, or a page on GitHub opened in a new tab. */
export function ActionRow({ icon, label, hint, href, onClick, disabled }: ActionRowProps) {
  const { t } = useTranslation()
  const content = (
    <>
      <Icon name={icon} className="c2" />
      <span className="settings-row-text">
        <span>{label}</span>
        <span className="t-cap c3">{hint}</span>
      </span>
    </>
  )
  return (
    <li>
      {href !== undefined ? (
        <a className="ks-row-btn" href={href} target="_blank" rel="noreferrer">
          {content}
          <Icon name="external-link" className="c3" />
          <span className="sr-only">{t('settings.opensInNewTab')}</span>
        </a>
      ) : (
        <button type="button" className="ks-row-btn" onClick={onClick} disabled={disabled}>
          {content}
        </button>
      )}
    </li>
  )
}
