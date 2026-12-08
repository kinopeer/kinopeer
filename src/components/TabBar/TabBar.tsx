import { cx } from '../../lib/cx'
import { Icon, type IconName } from '../Icon'
import { TabLink } from './TabLink'
import './TabBar.css'

export interface TabBarItem {
  to: string
  icon: IconName
  label: string
  /** Path prefixes of screens inside this tab, e.g. a torrent's page under Downloads. */
  also?: string[]
  /**
   * A small accent dot on the icon, pointing at something on the tab's screen (a new version, on
   * Settings). The text says what, read out after the label, since the dot alone is only a colour.
   */
  dot?: string
}

export interface TabBarProps {
  items: TabBarItem[]
  /** Accessible name of the navigation landmark. */
  label: string
}

/** Bottom navigation for phones, with the tabs `TabLink` describes. */
export function TabBar({ items, label }: TabBarProps) {
  return (
    <nav className="ks-tabbar" aria-label={label}>
      {items.map((item) => (
        <TabLink key={item.to} item={item} className={(on) => cx('ks-tab', on && 'is-on')}>
          <span className="ks-tab-icon">
            <Icon name={item.icon} size={24} />
            {item.dot && <span className="ks-tab-dot" aria-hidden="true" />}
          </span>
          <span>{item.label}</span>
          {item.dot && <span className="sr-only">, {item.dot}</span>}
        </TabLink>
      ))}
    </nav>
  )
}
