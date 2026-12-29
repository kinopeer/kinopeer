import { useEffect } from 'react'
import { flushSync } from 'react-dom'
import { useLocation, useNavigate } from 'react-router'
import { TAB_RETURN, tabPlace } from '../lib/tabPlaces'

/** Search's field, which the shortcut looks for on the page. */
export const SEARCH_FIELD_ID = 'search-query'

/** Whether shortcuts take ⌘ rather than Ctrl: a Mac, or an iPad, which says it's one. */
export const usesCommandKey = () => /Mac OS X/.test(navigator.userAgent)

/** What has the keyboard to itself: a sheet, a dialog, a torrent's drawer, a menu. */
const OPEN = 'dialog[open], .ks-pop'
/** A field that's typed in or picks with keys, which a checkbox isn't. */
const FIELD = 'input:not([type="checkbox"], [type="radio"]), textarea, select'

/** ⌘K on a Mac, Ctrl+K elsewhere, with no other modifier. */
function isShortcut({ key, code, metaKey, ctrlKey, shiftKey, altKey, isComposing }: KeyboardEvent): boolean {
  // An input method has the keys while a word is being composed.
  if (shiftKey || altKey || isComposing) return false
  if (usesCommandKey() ? !metaKey || ctrlKey : !ctrlKey || metaKey) return false
  // By the letter, wherever the layout has it; a layout with other letters goes by K's place (Л on a Russian one).
  return /^[a-z]$/i.test(key) ? key.toLowerCase() === 'k' : code === 'KeyK'
}

/**
 * The desktop's ⌘K, or Ctrl+K (#909): opens Search where it was left, as its tab does, with the
 * cursor in its field and its text selected; on Search it only does the latter. While another field has the
 * focus, or something is open over the page, the keys are left to the browser.
 */
export function useSearchShortcut(): void {
  const { pathname } = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShortcut(event) || document.querySelector(OPEN)) return
      const focused = document.activeElement
      if (focused?.id !== SEARCH_FIELD_ID && focused?.matches(FIELD)) return
      // Of the keys held down too, or the browser would take them for its address bar.
      event.preventDefault()
      if (event.repeat) return
      // At once, so the field is there to take the cursor.
      if (pathname !== '/search') flushSync(() => void navigate(`/search${tabPlace('/search')?.search ?? ''}`, { state: TAB_RETURN }))
      const field = document.getElementById(SEARCH_FIELD_ID) as HTMLInputElement | null
      field?.focus({ preventScroll: true })
      field?.select()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [pathname, navigate])
}
