import type { ButtonHTMLAttributes } from 'react'
import { cx } from '../../lib/cx'
import { Icon, type IconName } from '../Icon'
import './FilterChip.css'

export interface FilterChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean
  /** Shown after the label in tabular figures. */
  count?: number
  icon?: IconName
  /** After the label, e.g. chevron-down for a chip that opens a picker or close for a removable one. */
  trailingIcon?: IconName
  /** Raised background, for chips over content. */
  solid?: boolean
  /** Dimmed while not selected, still pressable: a choice that would leave nothing, say. */
  dim?: boolean
  /** A label too long for the line wraps instead of being cut: for names that may differ only at the end, as a category and its subcategory do. */
  wrap?: boolean
}

export function FilterChip({
  selected = false,
  count,
  icon,
  trailingIcon,
  solid,
  dim,
  wrap,
  className,
  type = 'button',
  children,
  ...rest
}: FilterChipProps) {
  return (
    <button
      {...rest}
      type={type}
      className={cx('ks-chip', solid && 'ks-chip-solid', selected && 'is-on', dim && 'is-dim', wrap && 'ks-chip-wrap', className)}
      aria-pressed={selected}
    >
      {icon && <Icon name={icon} size={16} />}
      <span className="ks-trunc">{children}</span>
      {/* The space keeps the accessible name readable ("Seeding 3"); flex layout drops it visually. */}
      {count !== undefined && <> <span className="n">{count}</span></>}
      {trailingIcon && <Icon name={trailingIcon} size={14} />}
    </button>
  )
}
