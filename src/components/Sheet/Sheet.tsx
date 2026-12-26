import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { cx } from '../../lib/cx'
import { holdPage, revealField } from '../../lib/holdPage'
import { useIsDesktop } from '../../lib/useIsDesktop'
import { IconButton } from '../IconButton'
import { useToastLayer } from '../Toast'
import './Sheet.css'
import { comeForward, fadeBackdrop, growWith, settle, stepBack } from './sheetBehind'
import { modalStack } from './sheetStack'
import type { PresenceSheet } from './sheetPresenceContext'
import { glideToContent } from './sheetResize'
import { useSheetPresence } from './sheetPresenceContext'
import { slide, useSheetDrag } from './useSheetDrag'

export interface SheetProps {
  open: boolean
  onClose: () => void
  title: string
  /** Under the title, e.g. what the sheet is about. */
  subtitle?: string
  /** Before the title, e.g. a Back button. */
  leading?: ReactNode
  /** Next to the title, or under it where its longest word doesn't fit beside this; before the close button, e.g. a Reset button. */
  action?: ReactNode
  /** Pinned under the title row, above the content that scrolls, e.g. a search over a list. */
  toolbar?: ReactNode
  /** Pinned under the scrolling content, e.g. the primary button. */
  footer?: ReactNode
  /**
   * Why the action the sheet was asked for failed, a `Banner`: pinned over the footer's button, so the
   * answer to a press is in view wherever the content is scrolled (#869). Without a footer it's pinned alone.
   */
  failure?: ReactNode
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
  open: asked,
  onClose,
  title,
  subtitle,
  leading,
  action,
  toolbar,
  footer,
  failure,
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
  // Its owner stopped rendering it: it's closing, and the presence keeps it until it has slid out.
  const presence = useSheetPresence()
  // Without one, an owner that stops rendering it takes it away at once, with no slide (#766): caught
  // in development and the tests, where every sheet renders, rather than left to a look on a phone.
  if (!presence && import.meta.env.DEV) throw new Error('A Sheet renders inside a SheetPresence, outside the condition that shows it (#766)')
  const open = asked && !presence?.closing
  // Its content stays while it slides out after `open` turned false, as it was when it closed: what
  // its owner renders into it meanwhile (a list that goes with its request) doesn't show.
  const [shown, setShown] = useState(open)
  if (open && !shown) setShown(true)
  const content = { title, subtitle, leading, action, toolbar, footer, failure, children }
  // What it showed last while open, taken as it closes, so an open sheet sets no state as it renders.
  const last = useRef(content)
  useLayoutEffect(() => {
    if (open) last.current = content
  })
  const [kept, setKept] = useState<typeof content | null>(null)
  if (open && kept) setKept(null)
  if (!open && shown && !kept) setKept(last.current)
  const view = open ? content : (kept ?? content)
  // In the page's stack of modals while open: a sheet opened over this one steps it back, and the
  // one under this one follows its drag and its slide out.
  const id = useId()
  const drag = useSheetDrag(ref, { open, onClose, enabled: !isDesktop, space: spaceRef, under: () => modalStack.under(id) })
  // Read as it leaves the stack, which it does as it starts to close: the one its slide brings forward.
  const under = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const remove = modalStack.add(id, dialog)
    return () => {
      under.current = modalStack.under(id)
      remove()
    }
  }, [open, id])
  // Sent off by a swipe, before its owner closes it: leaving, in its place, so the one under it is in
  // front for the end of its slide forward, and back over it if the owner keeps this one open (#769).
  // A closed one isn't in the stack, which then marks nothing.
  const sentOff = drag.sentOff
  useLayoutEffect(() => modalStack.leaving(id, sentOff), [sentOff, id])
  const behind = useSyncExternalStore(modalStack.subscribe, () => modalStack.behind(id))
  // In front again: what the one in front left on it while it followed goes. Behind again, as one
  // opens over it before its slide forward was through: that slide goes, and it steps back.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (behind) stepBack(dialog)
    else settle(dialog)
  }, [behind])
  const register = presence?.register
  // This sheet in its presence, read when it closes, not what the effects below rerun for: a rerun
  // would drop the slide out.
  const inPresence = useRef<PresenceSheet | undefined>(undefined)
  useLayoutEffect(() => {
    const sheet = register?.()
    inPresence.current = sheet
    return sheet?.leave
  }, [register])
  const closed = useEffectEvent(() => {
    setShown(false)
    inPresence.current?.exited()
  })
  const wasShown = useEffectEvent(() => shown)
  // Closed already as its owner stops rendering it: nothing slides out, so it's out at once.
  const leaving = presence?.closing ?? false
  useEffect(() => {
    if (leaving && !wasShown()) inPresence.current?.exited()
  }, [leaving, register])
  const slidOut = useEffectEvent(() => drag.slidOut())

  // Flipped by a close the browser forced: the effect below shows it again for an owner that keeps
  // it open (busy), rather than leave a closed dialog in the stack holding the page.
  const [forced, setForced] = useState(false)

  // Before showModal, which focuses the first control. A layout effect, so a sheet that goes with its
  // screen puts the page back before the next screen's layout effects restore their own place.
  useLayoutEffect(() => (open ? holdPage(ref.current) : undefined), [open])
  // An error takes its room from the field being typed in, which it's likely about, and as it goes the
  // title row is pinned over the field again (#869). Only this sheet's field, not one in a sheet over it.
  const failed = Boolean(failure)
  const reveals = useRef(false)
  useLayoutEffect(() => {
    if (document.activeElement?.closest('dialog') !== ref.current) return
    reveals.current = true
    revealField()
  }, [failed])
  // Again as the sheet lays the change out: one gliding by then had its scroller's overflow held.
  const laidOut = useEffectEvent(() => {
    if (reveals.current) revealField()
    reveals.current = false
  })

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
      const finish = () => {
        if (typeof dialog.close === 'function') dialog.close()
        else dialog.removeAttribute('open')
        closed()
      }
      // On a phone it slides down as it goes, as after a swipe, unless a swipe slid it out already.
      // Its content is inert meanwhile: it's closed for whatever a tap or a key would do.
      // Stepped back still, as a done action closes the one in front with it: it slides from where it is
      // but for as long as that one, not the step back's longer time (`is-behind` in Sheet.css), and the
      // sheet in it grows back along the slide. The stack puts the class back if it's opened again.
      const from = getComputedStyle(dialog).transform
      const wasBehind = dialog.classList.contains('is-behind')
      dialog.classList.remove('is-behind')
      const animation = !isDesktop && !slidOut() ? slide(dialog, from) : null
      if (!animation) return finish()
      if (wasBehind) growWith(dialog, animation)
      // The sheet under it, unless that one is closing too (a done action closes the whole stack).
      const next = under.current
      if (next && modalStack.has(next)) comeForward(next, animation)
      const fade = fadeBackdrop(dialog, animation)
      const inner = innerRef.current
      if (inner) inner.inert = true
      animation.finished.then(
        () => {
          finish()
          animation.cancel()
          fade?.cancel()
          if (inner) inner.inert = false
        },
        () => {},
      )
      return () => {
        // Opened again before it was out: it stays, back where it opens (and behind, by the stack).
        animation.cancel()
        fade?.cancel()
        if (inner) inner.inert = false
      }
    } else if (!open && wasShown()) {
      // The browser closed the dialog itself (a forced close request) before its owner did: its
      // content and the presence go too.
      // oxlint-disable-next-line react/set-state-in-effect -- the dialog's state is outside React, so this sync is the effect's own, not a value React could derive while rendering
      closed()
    }
  }, [open, focusClose, initialFocus, isDesktop, forced])
  // After showModal, so the first height it reads is the one it opens at.
  useEffect(() => (open && ref.current ? glideToContent(ref.current, () => laidOut()) : undefined), [open])
  // After showModal: toasts show inside the top modal, since the page outside it is inert.
  useToastLayer(ref, open, forced)

  return (
    <dialog
      ref={ref}
      className={cx('ks-sheet', size === 'lg' && 'ks-sheet-lg', behind && 'is-behind', className)}
      aria-labelledby={titleId}
      onClose={(event) => {
        // The browser closed it while it's open, as a back gesture may without a cancel: its owner closes it.
        if (event.target === event.currentTarget && open && !event.currentTarget.open) {
          onClose()
          setForced((flip) => !flip)
        }
      }}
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
      {shown && <div ref={spaceRef} className="ks-sheet-space" aria-hidden="true" />}
      {shown && (
        <div ref={innerRef} className="ks-sheet-inner">
          <div className="ks-sheet-handle" {...drag.handle}>
            <div className={view.leading ? 'ks-sheet-head has-leading' : 'ks-sheet-head'}>
              {view.leading}
              <div className="ks-sheet-heading">
                <div className="ks-sheet-title">
                  <h2 id={titleId} className="t-h3">
                    {view.title}
                  </h2>
                  {view.subtitle && <div className="t-cap c3 ks-trunc">{view.subtitle}</div>}
                </div>
                {view.action}
              </div>
              <IconButton ref={closeRef} className="ks-sheet-close" icon="close" label={t('common.close')} onClick={onClose} />
            </div>
            {view.toolbar}
          </div>
          <div className="ks-sheet-body">
            {/* As tall as what's in it, whatever the sheet's height: what glideToContent watches. */}
            <div className="ks-sheet-content">{view.children}</div>
          </div>
          {(view.footer || view.failure) && (
            <div className="ks-sheet-foot">
              {view.failure}
              {view.footer}
            </div>
          )}
        </div>
      )}
    </dialog>
  )
}

