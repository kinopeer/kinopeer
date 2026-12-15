import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PresenceContext, useSheetPresence, type PresenceSheet } from './sheetPresenceContext'

/**
 * Keeps a sheet that its owner stops rendering (`{torrent && <MoveTorrentSheet … />}`) on screen
 * until it has slid out, as one whose `open` turns false does. Content with no sheet in it (the
 * desktop's menu) goes at once. Content that changes to other content shows that one at once.
 *
 * One inside another (the add sheet's file picker, in the add sheet's) closes along with it: its
 * sheets close as the outer content goes too, and count as the outer one's sheets, so it waits for
 * them (#771).
 */
export function SheetPresence({ children }: { children: ReactNode }) {
  const outer = useSheetPresence()
  const present = children !== null && children !== undefined && children !== false
  const [kept, setKept] = useState<ReactNode>(present ? children : null)
  if (present && kept !== children) setKept(children)
  const closing = !present && kept !== null

  // Each sheet inside, and whether it has said it's out since the content went.
  const sheets = useRef(new Map<symbol, boolean>())
  const isClosing = useRef(closing)
  const allOut = () => [...sheets.current.values()].every(Boolean)
  const register = useCallback((): PresenceSheet => {
    const sheet = Symbol('sheet')
    sheets.current.set(sheet, false)
    return {
      // Gone once every sheet inside has said it's out.
      exited: () => {
        if (sheets.current.has(sheet)) sheets.current.set(sheet, true)
        if (allOut()) setKept(null)
      },
      // One gone, out or not, after the others said they were.
      leave: () => {
        sheets.current.delete(sheet)
        if (isClosing.current && allOut()) setKept(null)
      },
    }
  }, [])
  // Nothing inside slides out: gone before the browser paints it again. A sheet closed before
  // says it's out again as the content goes.
  useLayoutEffect(() => {
    isClosing.current = closing
    for (const sheet of sheets.current.keys()) sheets.current.set(sheet, false)
    if (closing && sheets.current.size === 0) setKept(null)
  }, [closing])

  // Inside another, its sheets count as that one's too.
  const outerRegister = outer?.register
  const registerBoth = useCallback((): PresenceSheet => {
    const mine = register()
    const theirs = outerRegister?.()
    return {
      exited: () => {
        mine.exited()
        theirs?.exited()
      },
      leave: () => {
        mine.leave()
        theirs?.leave()
      },
    }
  }, [register, outerRegister])
  const closingWithOuter = closing || (outer?.closing ?? false)
  const presence = useMemo(() => ({ closing: closingWithOuter, register: registerBoth }), [closingWithOuter, registerBoth])
  return <PresenceContext.Provider value={presence}>{present ? children : kept}</PresenceContext.Provider>
}
