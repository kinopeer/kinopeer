import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cx } from '../../lib/cx'
import { Icon } from '../Icon'
import { TabLink, type TabBarItem } from '../TabBar'
import './Sidebar.css'

export interface SidebarItem extends TabBarItem {
  /** A number after the label, such as how many torrents are downloading; a badge on the icon in the rail. */
  count?: { value: number; label: string }
}

export interface SidebarProps {
  /** The same destinations as the tab bar's. */
  items: SidebarItem[]
  /** Accessible name of the navigation landmark. */
  label: string
  /** At the bottom, e.g. the qBittorrent status, which has its own look for the rail. */
  footer?: ReactNode
  /** The page to mark the item for, when it isn't the URL's: the page a drawer is open over. */
  pathname?: string
}

/**
 * Desktop navigation in place of the tab bar, fixed along the left edge: an icon rail up to 1100px,
 * then with labels. Its items are the tab bar's tabs (`TabLink`).
 */
export function Sidebar({ items, label, footer, pathname: page }: SidebarProps) {
  const { t } = useTranslation()
  return (
    <div className="ks-side">
      <div className="ks-side-brand">
        <img src="/icons/icon-192.png" alt="" width={34} height={34} />
        <span className="ks-side-wordmark">
          {t('app.wordmark.start')}
          <span>{t('app.wordmark.accent')}</span>
        </span>
      </div>
      <nav className="ks-side-nav" aria-label={label}>
        {items.map((item) => (
          <TabLink key={item.to} item={item} page={page} className={(on) => cx('ks-nav', on && 'is-on')}>
            <span className="ks-nav-icon">
              <Icon name={item.icon} size={22} />
              {item.dot && <span className="ks-nav-dot" aria-hidden="true" />}
            </span>
            <span className="ks-nav-label">{item.label}</span>
            {item.dot && <span className="sr-only">, {item.dot}</span>}
            {item.count && (
              <span className="ks-nav-count">
                <span aria-hidden="true">{item.count.value}</span>
                <span className="sr-only">, {item.count.label}</span>
              </span>
            )}
          </TabLink>
        ))}
      </nav>
      {footer && <div className="ks-side-foot">{footer}</div>}
    </div>
  )
}
