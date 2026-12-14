import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PresenceContext } from './sheetPresenceContext'

/**
 * Keeps a sheet that its owner stops rendering (`{torrent && <MoveTorrentSheet … />}`) on screen
 * until it has slid out, as one whose `open` turns false does. Content with no sheet in it (the
 * desktop's menu) goes at once. Content that changes to other content shows that one at once.
 */
export function SheetPresence({ children }: { children: ReactNode }) {
  const present = children !== null && children !== undefined && children !== false
  const [kept, setKept] = useState<ReactNode>(present ? children : null)
  if (present && kept !== children) setKept(children)
  const closing = !present && kept !== null

  const sheets = useRef(0)
  const out = useRef(0)
  const isClosing = useRef(closing)
  const register = useCallback(() => {
    sheets.current += 1
    return () => {
      sheets.current -= 1
      // One gone without saying it's out, after the others did.
      if (isClosing.current && out.current >= sheets.current) setKept(null)
    }
  }, [])
  // Gone once every sheet inside has said it's out.
  const exited = useCallback(() => {
    out.current += 1
    if (out.current >= sheets.current) setKept(null)
  }, [])
  // Nothing inside slides out: gone before the browser paints it again.
  useLayoutEffect(() => {
    isClosing.current = closing
    out.current = 0
    if (closing && sheets.current === 0) setKept(null)
  }, [closing])

  const presence = useMemo(() => ({ closing, register, exited }), [closing, register, exited])
  return <PresenceContext.Provider value={presence}>{present ? children : kept}</PresenceContext.Provider>
}
