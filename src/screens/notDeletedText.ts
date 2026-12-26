import type { TFunction } from 'i18next'
import { qbtFailedText } from '../lib/unreachable'
import { NotDeletedError } from '../torrents/deleteUnselected'

/**
 * The count for a text that says one file or several and no number: Russian's form for one is also the
 * one for 21, which would call them a file.
 */
export const oneOrMore = (count: number) => (count === 1 ? 1 : 2)

/** Why the files, `count` of them, weren't, or can't be, deleted. */
export function notDeletedText(t: TFunction, error: unknown, count: number): string {
  if (!(error instanceof NotDeletedError)) return qbtFailedText(t, error)
  return t(`torrent.unselected.${error.reason}`, { count: oneOrMore(count) })
}
