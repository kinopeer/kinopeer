import { useEffect } from 'react'
import { SERVER_SETTINGS_KEY, checkForUpdate, getServerSettings, type UpdateStatus } from '../api/settings'
import { useRequest } from '../lib/useRequest'

/**
 * The update check's status when it found a newer version (#715), for the dot on Settings in the
 * navigation; undefined otherwise. Read from the page's answer of GET /api/settings, however old, as
 * `useNotificationsAvailable` reads it: the app asks for it as it starts, so this asks nothing more,
 * and the switch turned off in Settings keeps its answer in that place, which takes the dot away.
 * In the WebUI build it also starts the page's own check, whose answer becomes the page's settings.
 */
export function useUpdateAvailable(): (UpdateStatus & { available: string }) | undefined {
  const { data } = useRequest(SERVER_SETTINGS_KEY, (signal) => getServerSettings(signal), { freshFor: Infinity })
  // The WebUI build checks from the page (#716), once qBittorrent has answered the settings, so not
  // behind its login; once a page, and only where the server build's server would check.
  const answered = data !== undefined
  useEffect(() => {
    if (answered) void checkForUpdate()
  }, [answered])
  const updates = data?.updates
  return updates?.available ? { ...updates, available: updates.available } : undefined
}
