import { useSyncExternalStore } from 'react'
import { sharedRequests } from '../logic/sharedRequests'

/**
 * The last answer the page has under `key`, however old (`sharedRequests.last`), rendered again as it
 * changes, whichever screen or save changed it. It asks nothing: `useRequest` with the same key does.
 */
export function useLastAnswer<T>(key: string): T | undefined {
  return useSyncExternalStore(sharedRequests.followLast, () => sharedRequests.last<T>(key))
}
