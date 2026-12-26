import type { TFunction } from 'i18next'
import { qbtFailedText } from '../lib/unreachable'
import { NotDeletedError } from '../torrents/deleteUnselected'

/** Why the files weren't, or can't be, deleted. */
export function notDeletedText(t: TFunction, error: unknown): string {
  if (!(error instanceof NotDeletedError)) return qbtFailedText(t, error)
  return error.reason === 'shared' ? t('torrent.unselected.shared', { name: error.by }) : t(`torrent.unselected.${error.reason}`)
}
