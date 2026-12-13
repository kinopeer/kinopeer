import { useEffect, useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { cx } from '../../lib/cx'
import { holdPage } from '../../lib/holdPage'
import { useIsDesktop } from '../../lib/useIsDesktop'
import { IconButton } from '../IconButton'
import { useToastLayer } from '../Toast'
import './Sheet.css'
import { useSheetDrag } from './useSheetDrag'

export interface SheetProps {
  open: boolean
  onClose: () => void
  title: string
  /** Under the title, e.g. what the sheet is about. */
  subtitle?: string
  /** Before the title, e.g. a Back button. */
  leading?: ReactNode
  /** Next to the title, before the close button, e.g. a Reset button. */
  action?: ReactNode
  /** Pinned under the title row, above the content that scrolls, e.g. a search over a list. */
  toolbar?: ReactNode
  /** Pinned under the scrolling content, e.g. the primary button. */
  footer?: ReactNode
  /**
   * `md` fits its content. `lg` is for long lists: on phones at least the height a tall sheet opens
   * at, so it doesn't jump as its list loads, and on desktop a wider modal of a fixed height.
   */
  size?: 'md' | 'lg'
  /**
   * Focus the close button as it opens, rather than the first control: for a sheet whose first control
   * is an action that shouldn't run on a stray Enter or Space, such as a reset, and that has no field.
   */
  focusClose?: boolean
  /**
   * The control to focus as it opens, in place of the first, without a focus ring: the footer's button
   * of a sheet that opens by itself, whose Enter should be its answer rather than the first link's.
   */
  initialFocus?: RefObject<HTMLElement | null>
  className?: string
  children: ReactNode
}

/**
 * Bottom sheet on a native modal <dialog>, a centered modal on desktop: focus moves in and stays
 * there, its close button in the title row, Escape and a tap on the backdrop close it, and focus
 * returns to what opened it. On a phone a tall sheet opens at the height a thumb reaches and rises
 * as it scrolls, a swipe down anywhere on it at that height closes it (its top also drags with a
 * mouse), and its close button is there only for screen readers.
 */
export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  leading,
  action,
  toolbar,
  footer,
  size = 'md',
  focusClose = false,
  initialFocus,
  className,
  children,
}: SheetProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const spaceRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  // On desktop it's a centered modal that nothing drags.
  const isDesktop = useIsDesktop()
  const drag = useSheetDrag(ref, { open, onClose, enabled: !isDesktop, space: spaceRef })

  // Before showModal, which focuses the first control. A layout effect, so a sheet that goes with its
  // screen puts the page back before the next screen's layout effects restore their own place.
  useLayoutEffect(() => (open ? holdPage(ref.current) : undefined), [open])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      // On a phone a field that took the focus would open the keyboard over a sheet just opened and
      // take half its room: its content is inert meanwhile, so the dialog itself takes the focus and a
      // tap puts it where it's wanted (#743). Elsewhere showModal focuses the first control, which
      // would be the close button, ahead of the fields at the end of the title row: inert meanwhile,
      // it's skipped. Unless the sheet asks for the close button.
      const skipped = focusClose ? null : isDesktop ? closeRef.current : innerRef.current
      if (skipped) skipped.inert = true
      // jsdom has no showModal; the open attribute is enough there.
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
      if (skipped) skipped.inert = false
      // Such a sheet opens by itself, often before any tap, when browsers would ring what it focuses:
      // no key moved the focus there. Browsers without the option (before Chrome 145, Safari 18.4) ring it.
      initialFocus?.current?.focus({ focusVisible: false })
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
    }
  }, [open, focusClose, initialFocus, isDesktop])
  // After showModal: toasts show inside the top modal, since the page outside it is inert.
  useToastLayer(ref, open)

  return (
    <dialog
      ref={ref}
      className={cx('ks-sheet', size === 'lg' && 'ks-sheet-lg', className)}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // React passes cancel up its own tree, so Escape in a dialog opened from inside this one
        // would close this one too.
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        onClose()
      }}
      onPointerDownCapture={drag.onPointerDownCapture}
      onClickCapture={(event) => {
        // Pointer Events 3 sends the click after a captured drag to the handle, but a browser that
        // predates it sends it to where the press and the release meet, which can be the dialog or,
        // after a swipe from the content, a control in it. Chromium follows the spec; Safari is
        // unverified, so this stays.
        if (!drag.endsDrag()) return
        event.stopPropagation()
        event.preventDefault()
      }}
      onClick={(event) => {
        // A click on the dialog box itself, outside its content, or on the room above a phone's
        // sheet, is a click on the backdrop.
        if (event.target === event.currentTarget || event.target === spaceRef.current) onClose()
      }}
    >
      {open && <div ref={spaceRef} className="ks-sheet-space" aria-hidden="true" />}
      {open && (
        <div ref={innerRef} className="ks-sheet-inner">
          <div className="ks-sheet-handle" {...drag.handle}>
            <div className={leading ? 'ks-sheet-head has-leading' : 'ks-sheet-head'}>
              {leading}
              <div className="ks-sheet-title">
                <h2 id={titleId} className="t-h3">
                  {title}
                </h2>
                {subtitle && <div className="t-cap c3 ks-trunc">{subtitle}</div>}
              </div>
              {action}
              <IconButton ref={closeRef} className="ks-sheet-close" icon="close" label={t('common.close')} onClick={onClose} />
            </div>
            {toolbar}
          </div>
          <div className="ks-sheet-body">{children}</div>
          {footer && <div className="ks-sheet-foot">{footer}</div>}
        </div>
      )}
    </dialog>
  )
}
