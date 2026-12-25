import type { ReactNode } from 'react'
import { cx } from '../../lib/cx'
import { Icon } from '../Icon'
import type { DownloadStatus } from '../../torrents/status'
import './StatusChip.css'

export interface StatusChipProps {
  status: DownloadStatus
  className?: string
  /** On a picture: its fill lies on the surface's color, so the text reads over any image. */
  opaque?: boolean
  /** The localized status label. */
  children: ReactNode
  /** For a torrent started past the queue: the mark's accessible name, after the label. */
  pastQueue?: string
  /** The label says it in words already (where there's room), so the mark is only drawn. */
  pastQueueSaid?: boolean
}

/** Status pill. The shape of the dot differs per status, so it doesn't rely on color alone. */
export function StatusChip({ status, className, opaque, children, pastQueue, pastQueueSaid }: StatusChipProps) {
  return (
    <span className={cx('ks-status', `st-${status}`, opaque && 'is-opaque', className)}>
      {children}
      {pastQueue && <Icon name="move-top" size={14} label={pastQueueSaid ? undefined : pastQueue} />}
    </span>
  )
}
