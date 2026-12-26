/**
 * Keys of failure toasts said in more than one place, so trying the action again anywhere takes the
 * failure back (`useToast().dismiss`) rather than leaving it up for its full time. One per kind of
 * action, not per torrent: the message doesn't name the torrent (SPEC's decision log says why).
 */
export const TOAST_KEYS = {
  /** Pausing or resuming torrents: a row's button, the torrent's details, the selection's bar. */
  pauseResume: 'pause-resume-failed',
  /** Reannouncing: the More menu on any screen. */
  reannounce: 'reannounce-failed',
  /** Starting past the queue or putting back under it: the More menu on any screen. */
  forceStart: 'force-start-failed',
  /** A forced recheck: the confirmation on any screen. */
  recheck: 'recheck-failed',
  /** Deleting torrents: the confirmation for a row, the selection or the torrent's details. */
  delete: 'delete-failed',
  /** Deleting a torrent's files that aren't selected: its confirmation. */
  deleteUnselected: 'delete-unselected-failed',
  /** Ending such a deletion that was cut off: the banner in the torrent's file list. */
  cancelDeletion: 'cancel-deletion-failed',
  /** Saving a torrent's title: the title search, opened from any screen. */
  title: 'title-failed',
  /** A torrent's category: the category sheet, opened from any screen. */
  category: 'category-failed',
  /** Automatic management: the switch on the torrent's page and drawer, and its confirmation. */
  autoManagement: 'auto-management-failed',
  /** A file's priority: the file list in the torrent's details. */
  filePriority: 'file-priority-failed',
  /** Sequential download: the switch on the torrent's page and drawer. */
  sequential: 'sequential-failed',
  /** First and last pieces first: the switch on the torrent's page and drawer. */
  firstLastPieces: 'first-last-pieces-failed',
  /** The notification when it finishes: the switch on the torrent's page and drawer. */
  notify: 'notify-failed',
  /** Switching the alternative speed limits. */
  altSpeed: 'alt-speed',
} as const
