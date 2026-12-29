/**
 * Whether this browser's last visit ended up connected and set up (#906), which the next one opens on
 * its screen by, without waiting for the checks. Only that is kept, nothing of what the app showed.
 */
export const LAST_START_KEY = 'kinopeer.connected'
const CONNECTED = '1'

export function endedConnected(): boolean {
  try {
    return localStorage.getItem(LAST_START_KEY) === CONNECTED
  } catch {
    // Blocked storage: every visit is the first.
    return false
  }
}

export function keepConnected(connected: boolean): void {
  try {
    if (connected) localStorage.setItem(LAST_START_KEY, CONNECTED)
    else localStorage.removeItem(LAST_START_KEY)
  } catch {
    // Not kept: the next visit waits for the checks.
  }
}
