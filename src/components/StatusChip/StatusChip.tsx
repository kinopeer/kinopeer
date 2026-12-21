import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'
import { Icon } from '../Icon'
import type { DownloadStatus } from '../../torrents/status'
import './StatusChip.css'

export interface StatusChipProps {
  status: DownloadStatus
  className?: string
  /** The localized status label. */
  children: ReactNode
  /** For a torrent started past the queue: the mark's accessible name, after the label. */
  pastQueue?: string
}

/** Status pill. The shape of the dot differs per status, so it doesn't rely on color alone. */
export function StatusChip({ status, className, children, pastQueue }: StatusChipProps) {
  return (
    <span className={cx('ks-status', `st-${status}`, className)}>
      {children}
      {pastQueue && <Icon name="move-top" size={14} label={pastQueue} />}
    </span>
  )
}
