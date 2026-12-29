import type { SignInNeed } from './types'

/**
 * Whether Kinopeer's own login (server/auth.ts) holds the app back: set when a request is answered
 * with what it needs first (fetchKinopeer), cleared once the browser has signed in. The app shows
 * the sign-in or set-up screen in place of everything else while it's set (App.tsx). Kept apart
 * from React, so the clients set it without a DOM too.
 */
let need: SignInNeed | null = null
const listeners = new Set<() => void>()
let signedIn = 0

/** What the app needs before Kinopeer's server answers it, or null when nothing. */
export function signInNeed(): SignInNeed | null {
  return need
}

export function setSignInNeed(next: SignInNeed | null): void {
  if (next === need) return
  need = next
  if (next === null) signedIn += 1
  for (const listener of listeners) listener()
}

/** How many times the browser has signed in on this page, so a request can tell whether it was sent before the last. */
export function timesSignedIn(): number {
  return signedIn
}

/** Calls `listener` when the need changes; returns a function that stops it. */
export function onSignInNeed(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
