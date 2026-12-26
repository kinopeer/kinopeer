import { useContext, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '../components/Toast'
import { recheckAfterDeletion } from '../torrents/recheckAfterDeletion'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { requestKey } from '../torrents/torrentRequests'
import { MainDataContext } from '../torrents/useMainData'
import { useTorrentRequests } from '../torrents/useTorrentRequests'
import { TOAST_KEYS } from './toastKeys'

/**
 * Hands the shared poll's answers, without starting it or keeping it on, to `recheckAfterDeletion`,
 * and says when files deleted from this page are still there after the recheck.
 * Renders nothing.
 */
export function RecheckAfterDeletion() {
  const { t } = useTranslation()
  const toast = useToast()
  const store = useContext(MainDataContext)
  const requests = useTorrentRequests()
  useEffect(() => {
    if (!store) return
    const follow = () => {
      const { data, requestedAt } = store.getSnapshot()
      if (!data || requestedAt === null) return
      recheckAfterDeletion.follow(
        data,
        requestedAt,
        (hash) => requests.getSnapshot().has(requestKey(REQUEST_KINDS.deleteUnselected, hash)),
        (count) => toast.show(t('torrent.unselected.left', { count }), { icon: 'alert', key: TOAST_KEYS.deleteUnselected }),
      )
    }
    follow()
    return store.watch(follow)
  }, [store, requests, toast, t])
  return null
}
