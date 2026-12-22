import { useSyncExternalStore } from 'react'
import type { ServerState } from '../api/qbittorrent'
import { nextWait, noneIncoming, type IncomingWait } from './incoming'

/**
 * What this browser keeps of qBittorrent's incoming connections (#799), beside the poll that brings
 * them: the wait (`incoming.ts`), which goes on over a reload, and whether the warning was seen,
 * which stays for good, so the dot that leads to it shows once. A connection that arrives ends the
 * wait and the warning, not `seen`: an open port few peers use would bring the dot back after every
 * restart of qBittorrent.
 */
interface Kept {
  wait?: IncomingWait
  seen?: boolean
}

export const INCOMING_STORAGE_KEY = 'kinopeer.incoming'

/** What the screens show: whether the last poll warns, and whether that warning was seen in this browser. */
export interface IncomingState {
  none: boolean
  seen: boolean
}

/** Nothing until a poll on this page says it. */
const NOTHING: IncomingState = { none: false, seen: false }

let state = NOTHING
/** What the browser didn't take, in place of what it keeps. */
let unkept: Kept | undefined
const listeners = new Set<() => void>()

/** Read each time, so two tabs go on with one wait. */
function read(): Kept {
  if (unkept) return unkept
  try {
    const { wait, seen } = JSON.parse(localStorage.getItem(INCOMING_STORAGE_KEY) ?? '{}') as Kept
    // One without its two numbers is no wait: compared as they are, they could pass for an old one.
    return { wait: [wait?.since, wait?.moved].every(Number.isFinite) ? wait : undefined, seen }
  } catch {
    // Blocked storage, or a value that isn't ours.
    return {}
  }
}

function keep(kept: Kept, none: boolean): void {
  try {
    localStorage.setItem(INCOMING_STORAGE_KEY, JSON.stringify(kept))
    unkept = undefined
  } catch {
    // Kept for this page only.
    unkept = kept
  }
  const seen = kept.seen === true
  if (state.none === none && state.seen === seen) return
  state = { none, seen }
  listeners.forEach((listener) => listener())
}

/** Takes in what a poll says. */
export function noteIncoming(server: Partial<ServerState>, now = Date.now()): void {
  const kept = read()
  const wait = nextWait(kept.wait, server, now)
  if (!wait && !kept.wait && !state.none) return
  keep({ ...kept, wait }, noneIncoming(wait, now))
}

/** qBittorrent's address or login was saved, so it may be another qBittorrent: its wait starts with its own polls. */
export function forgetIncomingWait(): void {
  keep({ ...read(), wait: undefined }, false)
}

/** The warning was on the screen. */
export function markIncomingSeen(): void {
  keep({ ...read(), seen: true }, state.none)
}

function incomingState(): IncomingState {
  return state
}

/** Calls `listener` with each change of `IncomingState`, until the returned call. */
export function followIncoming(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** `IncomingState`, following the poll without starting it. */
export function useIncoming(): IncomingState {
  return useSyncExternalStore(followIncoming, incomingState)
}

/** Tests start as a page just opened does. */
export function resetIncoming(): void {
  state = NOTHING
  unkept = undefined
}
