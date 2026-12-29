/** What a screen keeps in its entry's state when it replaces the entry (`replacedState`). */
export interface DeepLinkState {
  /** The screen was opened from a link, so Back has nowhere to go in the app. */
  deepLink?: boolean
}

/**
 * Whether the screen was opened from a link rather than from inside the app: the document's first
 * entry (`'default'`), or an entry that replaced it and said so, since a replaced entry gets a key of
 * its own.
 */
export function isDeepLink(location: { key: string; state: unknown }): boolean {
  return location.key === 'default' || (location.state as DeepLinkState | null)?.deepLink === true
}

/**
 * The state for an entry that takes the place of the screen's own: what the entry kept (a title page's
 * start, #900), saying whether the screen was opened from a link. Every navigation that replaces a
 * title page's or its releases' address with another of theirs passes it, so none drops what the entry
 * knew. Not for a screen whose state is a one-time message, which it clears (Downloads, Settings).
 */
export function replacedState(location: { key: string; state: unknown }): DeepLinkState {
  return { ...(location.state as DeepLinkState | null), deepLink: isDeepLink(location) }
}
