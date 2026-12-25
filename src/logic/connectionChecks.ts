// What each connection's check in Settings last answered, a failure included, kept while the page
// stays open, so the card opened again says it while it's checked again rather than "Checking…",
// which moved everything under it (#828). An answer is of the address and key it was asked with: a
// save that replaces them (`replaced`) forgets it, and one asked before the save is never kept.

/** The connections checked: the services, and this device's push notifications, read from the browser. */
export type Checked = 'qbittorrent' | 'prowlarr' | 'tmdb' | 'telegram' | 'push'

/** What a check settled to: its data, or why it failed. */
export interface CheckAnswer {
  data?: unknown
  error?: unknown
}

export interface ConnectionChecks {
  /** The last answer about `subject` (Telegram's bot, say), none for another subject. */
  last: (checked: Checked, subject?: string) => CheckAnswer | undefined
  /** Keeps the answer of a check asked at `version`, unless what it was asked with was replaced since. */
  keep: (checked: Checked, version: number, answer: CheckAnswer, subject?: string) => void
  /** Moves on each time the connection's address, login or key is replaced. */
  version: (checked: Checked) => number
  /** The connection's address, login or key was replaced: its last answer goes, and followers check again. */
  replaced: (checked: Checked) => void
  /** Calls `listener` after each `replaced`, until the returned call. */
  follow: (listener: () => void) => () => void
  /** Forgets every answer (signing out, tests). */
  clear: () => void
}

export function createConnectionChecks(): ConnectionChecks {
  const answers = new Map<Checked, { subject: string | undefined; answer: CheckAnswer }>()
  const versions = new Map<Checked, number>()
  const listeners = new Set<() => void>()
  const version = (checked: Checked) => versions.get(checked) ?? 0

  return {
    last: (checked, subject) => {
      const kept = answers.get(checked)
      return kept && kept.subject === subject ? kept.answer : undefined
    },
    keep: (checked, asked, answer, subject) => {
      if (asked === version(checked)) answers.set(checked, { subject, answer })
    },
    version,
    replaced: (checked) => {
      answers.delete(checked)
      versions.set(checked, version(checked) + 1)
      listeners.forEach((listener) => listener())
    },
    follow: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    // The versions stay: a check on its way was asked with what was there before.
    clear: () => answers.clear(),
  }
}

/** The page's checks. */
export const connectionChecks = createConnectionChecks()
