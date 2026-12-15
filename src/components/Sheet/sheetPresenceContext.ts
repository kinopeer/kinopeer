import { createContext, useContext } from 'react'

/** A sheet inside a `SheetPresence`, which waits for it while it's there. */
export interface PresenceSheet {
  /** It has slid out (or was closed already): the kept content waits for it no more. */
  exited: () => void
  /** It went away: the kept content waits for it no more, whether it said it was out or not. */
  leave: () => void
}

/** What `SheetPresence` tells the `Sheet` inside it. */
export interface Presence {
  /** The content went away: the sheet in it slides out, then calls its `exited`. */
  closing: boolean
  /** A sheet inside: the kept content waits for it. */
  register: () => PresenceSheet
}

export const PresenceContext = createContext<Presence | null>(null)

/** For `Sheet`: whether the content it's in went away and waits for its slide out. */
export function useSheetPresence(): Presence | null {
  return useContext(PresenceContext)
}
