import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cx } from '../../lib/cx'
import { holdPage } from '../../lib/holdPage'
import { modalStack, showAgain } from '../Sheet/sheetStack'
import { Icon, type IconName } from '../Icon'
import { useToastLayer } from '../Toast'
import './Dialog.css'

export interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  /** Shown in a tinted tile above the title. */
  icon?: IconName
  tone?: 'danger'
  /** The buttons, side by side under the content. */
  actions: ReactNode
  className?: string
  children?: ReactNode
}

/**
 * A centered confirmation on a native modal <dialog> with the alertdialog role: focus moves in and
 * stays there, Escape and a tap on the backdrop close it, and focus returns to what opened it.
 */
export function Dialog({ open, onClose, title, icon, tone, actions, className, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  // In the page's stack of modals, so a sheet it opened over steps back.
  const id = useId()
  useLayoutEffect(() => (open && ref.current ? modalStack.add(id, ref.current) : undefined), [open, id])

  // A layout effect, as in Sheet: the page is back before the next screen's layout effects.
  useLayoutEffect(() => (open ? holdPage(ref.current) : undefined), [open])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      // jsdom has no showModal; the open attribute is enough there.
      if (typeof dialog.showModal === 'function') dialog.showModal()
      else dialog.setAttribute('open', '')
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
    }
  }, [open])
  // The render after a close the browser forced: an owner that keeps it open (busy) gets it back,
  // rather than a closed dialog still in the stack and holding the page.
  const [forced, setForced] = useState(0)
  useLayoutEffect(() => {
    const dialog = ref.current
    if (forced && open && dialog && !dialog.open) showAgain(dialog)
  }, [forced, open])
  // After showModal: toasts show inside the top modal, since the page outside it is inert.
  useToastLayer(ref, open)

  return (
    <dialog
      ref={ref}
      role="alertdialog"
      className={cx('ks-dialog', tone && `ks-dialog-${tone}`, className)}
      aria-labelledby={titleId}
      onClose={(event) => {
        // The browser closed it while it's open, as a back gesture may without a cancel: its owner
        // closes it, so it leaves the page's stack of modals too.
        if (event.target === event.currentTarget && open && !event.currentTarget.open) {
          onClose()
          setForced((count) => count + 1)
        }
      }}
      onCancel={(event) => {
        // React passes cancel up its own tree, so Escape in a dialog opened from inside this one
        // would close this one too.
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {open && (
        <div className="ks-dialog-inner">
          {icon && (
            <div className="ks-dialog-icon" aria-hidden="true">
              <Icon name={icon} size={24} />
            </div>
          )}
          <div className="ks-dialog-body">
            <h2 id={titleId} className="t-h3">
              {title}
            </h2>
            {children}
          </div>
          <div className="ks-dialog-actions">{actions}</div>
        </div>
      )}
    </dialog>
  )
}
