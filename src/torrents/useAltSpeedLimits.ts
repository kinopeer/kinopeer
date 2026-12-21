import { useCallback, useEffect, useRef, useState } from 'react'
import { UnauthorizedError, toggleSpeedLimitsMode, type ServerState } from '../api/qbittorrent'
import type { MainDataState } from './useMainData'

export interface AltSpeedLimits {
  /** Whether the alternative limits apply; undefined until qBittorrent says. */
  on: boolean | undefined
  /** Nothing to toggle: qBittorrent doesn't answer, hasn't said yet, or a switch is on its way. */
  disabled: boolean
  toggle: () => void
}

/**
 * qBittorrent's alternative speed limits, read from the caller's `useMainData()` server state (so
 * no second poll starts); one caller per layout owns the switch. A toggle shows the new state right
 * away and keeps it until a poll sent after qBittorrent took the request, which then decides even
 * if it disagrees (qBittorrent's scheduler or its own UI switched them back). A failed request drops
 * it and calls `onFailed`, for the caller to say so; an expired session goes through the poll, which
 * reports it. Once a poll sent after qBittorrent took a switch on shows them on, `onOn` gets that
 * poll's server state, whose limits are then the alternative ones in force.
 */
export function useAltSpeedLimits(
  { data, offline, requestedAt, refresh }: MainDataState,
  onFailed: () => void,
  onOn?: (server: Partial<ServerState>) => void,
): AltSpeedLimits {
  const polled = data?.server.use_alt_speed_limits
  // The state asked for, and when qBittorrent took the request (Infinity while it's on its way). A
  // poll already on its way then was sent before the switch, so only one sent at that moment or later
  // has the final word, the one the switch asks for itself included, which the store stamps in the
  // same millisecond.
  const [wanted, setWanted] = useState<{ on: boolean; after: number } | null>(null)
  if (wanted && requestedAt !== null && requestedAt >= wanted.after) setWanted(null)

  const on = wanted ? wanted.on : polled
  const sending = wanted?.after === Infinity

  // When qBittorrent took a switch on, until a poll sent after it answers.
  const turnedOn = useRef<number | null>(null)
  useEffect(() => {
    if (turnedOn.current === null || requestedAt === null || requestedAt < turnedOn.current || !data) return
    turnedOn.current = null
    if (data.server.use_alt_speed_limits) onOn?.(data.server)
  }, [data, requestedAt, onOn])
  const toggle = useCallback(() => {
    if (on === undefined) return
    setWanted({ on: !on, after: Infinity })
    turnedOn.current = null
    toggleSpeedLimitsMode().then(
      () => {
        const took = Date.now()
        if (!on) turnedOn.current = took
        setWanted({ on: !on, after: took })
        refresh()
      },
      (error: unknown) => {
        setWanted(null)
        // The poll gets the same 403 and hands it to the session's handler.
        if (error instanceof UnauthorizedError) refresh()
        else onFailed()
      },
    )
  }, [on, refresh, onFailed])

  return { on, disabled: offline || on === undefined || sending, toggle }
}
