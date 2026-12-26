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
 * Sees the rechecks after deleted files through (`recheckAfterDeletion`) with each answer of the
 * shared poll, which it doesn't start or keep on, and says when the files are still there after one.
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
        (_torrent, count) => toast.show(t('torrent.unselected.left', { count }), { icon: 'alert', key: TOAST_KEYS.deleteUnselected }),
      )
    }
    follow()
    return store.watch(follow)
  }, [store, requests, toast, t])
  return null
}
