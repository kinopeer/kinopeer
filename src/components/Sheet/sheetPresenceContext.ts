import { createContext, useContext } from 'react'

/** What `SheetPresence` tells the `Sheet` inside it. */
export interface Presence {
  /** The content went away: the sheet in it slides out, then calls `exited`. */
  closing: boolean
  /** A sheet inside: the kept content waits for it. The function takes it out. */
  register: () => () => void
  exited: () => void
}

export const PresenceContext = createContext<Presence | null>(null)

/** For `Sheet`: whether the content it's in went away and waits for its slide out. */
export function useSheetPresence(): Presence | null {
  return useContext(PresenceContext)
}
