import { useContext, useEffect } from 'react'
import { MainDataContext } from '../torrents/useMainData'
import { startWebuiHeartbeat } from './webuiHeartbeat'

/**
 * The WebUI build's daily heartbeat (`./webuiHeartbeat.ts`) while the app's screens show, from the
 * shared poll's answers; the server build's server sends its own, so this one starts nothing there.
 */
export function useWebuiHeartbeat(qbittorrentVersion: string): void {
  const store = useContext(MainDataContext)
  useEffect(() => {
    if (!__WEBUI__ || !store) return
    return startWebuiHeartbeat({
      watch: store.watch,
      torrents: () => {
        const data = store.getSnapshot().data
        return data ? Object.keys(data.torrents).length : undefined
      },
      qbittorrentVersion,
    })
  }, [store, qbittorrentVersion])
}
