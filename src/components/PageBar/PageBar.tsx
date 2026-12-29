import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '../IconButton'
import './PageBar.css'

export interface PageBarProps {
  /** The page's name, which the bar shows once the page's own `h1` has gone under it. */
  name?: string
  onBack: () => void
  /** A button at the bar's end, on glass as Back is. */
  children?: ReactNode
}

/**
 * The phone's bar over a page that starts with a poster (a title's, a torrent's): Back, and what the
 * page adds, stay at the top as it scrolls. It lies over the poster with nothing but its buttons, takes
 * the page's background as the page's `h1` reaches it, and shows the name in one line once the `h1` is
 * under it. The stylesheet does all of it, from where the `h1` is: nothing here listens to the scroll.
 * The first child of the page's `main`, in every state of the page, so Back stays the same button.
 */
export function PageBar({ name, onBack, children }: PageBarProps) {
  const { t } = useTranslation()
  return (
    <div className="page-bar">
      <IconButton icon="chevron-left" variant="glass" label={t('common.back')} iconSize={24} onClick={onBack} />
      {/* The `h1` says it already. */}
      <span className="t-h3 ks-trunc page-bar-name" aria-hidden="true">
        {name}
      </span>
      {children}
    </div>
  )
}
