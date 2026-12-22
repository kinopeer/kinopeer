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

/** What the screens show: whether the last poll warns, and whether the warning was seen in this browser. */
export interface IncomingState {
  none: boolean
  seen: boolean
}

let state: IncomingState | undefined
let unkept: Kept = {}
const listeners = new Set<() => void>()

/** Read each time, so two tabs go on with one wait. */
function read(): Kept {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(INCOMING_STORAGE_KEY) ?? '{}')
    if (typeof kept !== 'object' || kept === null) return {}
    const { wait, seen } = kept as Kept
    return { wait: Number.isFinite(wait?.since) && Number.isFinite(wait?.moved) ? wait : undefined, seen: seen === true }
  } catch {
    // Blocked storage, or a value that isn't ours: what this page knows.
    return unkept
  }
}

function keep(kept: Kept, none: boolean): void {
  unkept = kept
  try {
    localStorage.setItem(INCOMING_STORAGE_KEY, JSON.stringify(kept))
  } catch {
    // Kept for this page only.
  }
  const seen = kept.seen === true
  if (state?.none === none && state.seen === seen) return
  state = { none, seen }
  listeners.forEach((listener) => listener())
}

/** Takes in what a poll says. */
export function noteIncoming(server: Partial<ServerState>, now = Date.now()): void {
  const kept = read()
  const wait = nextWait(kept.wait, server, now)
  if (!wait && !kept.wait && !state?.none) return
  keep({ ...kept, wait }, noneIncoming(wait, now))
}

/** The warning was on the screen. */
export function markIncomingSeen(): void {
  keep({ ...read(), seen: true }, incomingState().none)
}

/** Nothing until a poll on this page says it. */
function incomingState(): IncomingState {
  return (state ??= { none: false, seen: read().seen === true })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** `IncomingState`, following the poll without starting it. */
export function useIncoming(): IncomingState {
  return useSyncExternalStore(subscribe, incomingState)
}

/** Tests start as a page just opened does. */
export function resetIncoming(): void {
  state = undefined
  unkept = {}
}
