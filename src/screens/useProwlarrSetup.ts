import { useState } from 'react'
import { SERVER_SETTINGS_FRESH_MS, SERVER_SETTINGS_KEY, getServerSettings, type ServerSettings } from '../api/settings'
import { useRequest } from '../lib/useRequest'

export interface ProwlarrSetup {
  /** The sheet with the form is open. */
  open: boolean
  setOpen: (open: boolean) => void
  /** The server's settings, the last answer kept while they're asked again. */
  settings?: ServerSettings
  /** They were asked and didn't answer: the key alone is offered. */
  failed: boolean
  retry: () => void
}

/**
 * The setup state's sheet and the server's settings it reads, held by `ReleasesBody` above its
 * switch of states, so the sheet slides out when saving the key starts the search again and the
 * state goes (#766). The settings are asked for only while `active`, sharing the page's answer.
 */
export function useProwlarrSetup(active: boolean): ProwlarrSetup {
  const [open, setOpen] = useState(false)
  // Left by anything else (another search), the sheet doesn't come back with the state.
  if (!active && open) setOpen(false)
  const server = useRequest(active ? SERVER_SETTINGS_KEY : null, (signal) => getServerSettings(signal), { freshFor: SERVER_SETTINGS_FRESH_MS, forgetOnLeave: true })
  // The last answer stays while the settings are asked again, so the state and an open sheet don't
  // flip to the key alone and back.
  const [lastSettings, setLastSettings] = useState<ServerSettings>()
  if (server.data && server.data !== lastSettings) setLastSettings(server.data)
  // Only within one visit to the state: coming back, an answer from before (a save may have changed
  // it since) isn't shown in place of the settings asked again.
  if (!active && lastSettings) setLastSettings(undefined)
  return { open, setOpen, settings: server.data ?? lastSettings, failed: server.error !== undefined, retry: server.retry }
}
