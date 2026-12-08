import { SERVER_SETTINGS_KEY, getServerSettings, type UpdateStatus } from '../api/settings'
import { useRequest } from '../lib/useRequest'

/**
 * The update check's status when it found a newer version (#715), for the dot on Settings in the
 * navigation; undefined otherwise. Read from the page's answer of GET /api/settings, however old, as
 * `useNotificationsAvailable` reads it: the app asks for it as it starts, so this asks nothing more,
 * and the switch turned off in Settings keeps its answer in that place, which takes the dot away.
 */
export function useUpdateAvailable(): (UpdateStatus & { available: string }) | undefined {
  // The WebUI build's check is its own (#716).
  const { data } = useRequest(__WEBUI__ ? null : SERVER_SETTINGS_KEY, (signal) => getServerSettings(signal), { freshFor: Infinity })
  const updates = data?.updates
  return updates?.available ? { ...updates, available: updates.available } : undefined
}
