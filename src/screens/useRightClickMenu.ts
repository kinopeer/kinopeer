import { useRef, type MouseEvent } from 'react'
import type { Torrent } from '../api/qbittorrent'
import type { Point } from '../components/Popover'
import type { DownloadItemProps } from './DownloadItem'
import { usesCommandKey } from './useSearchShortcut'

/**
 * A mouse's right click, or a Mac's Ctrl+click, which presses the main button. Not with Shift, a browser's
 * own way past a page's menu. A finger's long press and the keyboard's menu key send `contextmenu` too, with
 * no button or the main one, and are left to the browser.
 */
const isRightClick = ({ button, ctrlKey, shiftKey }: MouseEvent) => !shiftKey && (button === 2 || (button === 0 && ctrlKey))

/**
 * A right click on a download opens its More menu at the pointer (#908). `more` goes on its More button, which
 * the focus returns to; without one, while selecting, the browser's own menu stays. `rightClick` goes on its row.
 */
export function useRightClickMenu(torrent: Torrent, onMore: DownloadItemProps['onMore']) {
  const more = useRef<HTMLButtonElement>(null)
  const onContextMenu = (event: MouseEvent) => {
    if (!more.current || !isRightClick(event)) return
    event.preventDefault()
    const at: Point = { x: event.clientX, y: event.clientY }
    onMore(torrent, more.current, at)
  }
  // On a Mac a click with Ctrl is a right click, which Safari, unlike Chromium and Firefox, ends with a
  // `click` even once the page took its menu: it would press the button or follow the link under the pointer.
  const onClickCapture = (event: MouseEvent) => {
    if (!event.ctrlKey || !usesCommandKey()) return
    event.preventDefault()
    event.stopPropagation()
  }
  return { more, rightClick: { onContextMenu, onClickCapture } }
}
