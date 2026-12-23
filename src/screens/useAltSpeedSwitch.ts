import { useCallback } from 'react'
import type { ServerState } from '../api/qbittorrent'
import { useTranslation } from 'react-i18next'
import { useToast } from '../components/Toast'
import { useFormatters } from '../lib/format'
import { globalLimitInMb } from '../torrents/speedLimits'
import { useAltSpeedLimits, type AltSpeedLimits } from '../torrents/useAltSpeedLimits'
import type { MainDataState } from '../torrents/useMainData'
import { TOAST_KEYS } from './toastKeys'

/**
 * The alternative speed limits switch with its failure said in a toast, and the limits it put in
 * force once a poll shows them on, both taken back by the next switch.
 */
export function useAltSpeedSwitch(main: MainDataState): AltSpeedLimits {
  const { t } = useTranslation()
  const toast = useToast()
  const format = useFormatters()
  const limit = useCallback((bytes: number | undefined) => (bytes ? format.limit(globalLimitInMb(bytes)) : t('speedLimits.none')), [format, t])
  const altSpeed = useAltSpeedLimits(
    main,
    useCallback(() => toast.show(t('speedLimits.failed'), { icon: 'alert', key: TOAST_KEYS.altSpeed }), [toast, t]),
    useCallback(
      (server: Partial<ServerState>) =>
        toast.show(t('speedLimits.inForce', { download: limit(server.dl_rate_limit), upload: limit(server.up_rate_limit) }), {
          icon: 'turtle',
          key: TOAST_KEYS.altSpeed,
        }),
      [toast, t, limit],
    ),
  )
  const { toggle } = altSpeed
  return {
    ...altSpeed,
    toggle: useCallback(() => {
      toast.dismiss(TOAST_KEYS.altSpeed)
      toggle()
    }, [toast, toggle]),
  }
}
