import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as settings from '../api/settings'
import { sharedRequests } from '../logic/sharedRequests'
import { useUpdateAvailable } from './useUpdateAvailable'

vi.mock('../api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof settings>()),
  getServerSettings: vi.fn(),
}))

const SETTINGS: settings.ServerSettings = {
  tmdb: { configured: true, source: 'saved', fallback: null },
  prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } },
  qbittorrent: { configured: true, source: 'env', address: { source: 'env' } },
  downloads: null,
}
const FOUND: settings.UpdateStatus = { check: { on: true, source: null }, install: 'compose', available: '1.5.0' }

describe('useUpdateAvailable', () => {
  it('says the newer version the server found, from the page’s answer of its settings', async () => {
    vi.mocked(settings.getServerSettings).mockResolvedValue({ ...SETTINGS, updates: FOUND })
    const { result } = renderHook(() => useUpdateAvailable())
    await waitFor(() => expect(result.current).toEqual(FOUND))
  })

  it.each([
    ['a server that checks for none', SETTINGS],
    ['none found', { ...SETTINGS, updates: { ...FOUND, available: null } }],
  ])('says nothing for %s', async (_, answer) => {
    vi.mocked(settings.getServerSettings).mockResolvedValue(answer)
    const { result } = renderHook(() => useUpdateAvailable())
    await waitFor(() => expect(settings.getServerSettings).toHaveBeenCalled())
    await act(async () => {})
    expect(result.current).toBeUndefined()
  })

  it('asks nothing when the page has the answer, and follows a save’s, the switch turned off taking it away', async () => {
    sharedRequests.set<settings.ServerSettings>(settings.SERVER_SETTINGS_KEY, { ...SETTINGS, updates: FOUND })
    const { result } = renderHook(() => useUpdateAvailable())
    expect(result.current).toEqual(FOUND)
    expect(settings.getServerSettings).not.toHaveBeenCalled()
    act(() => sharedRequests.set<settings.ServerSettings>(settings.SERVER_SETTINGS_KEY, { ...SETTINGS, updates: { check: { on: false, source: 'saved' }, install: 'compose', available: null } }))
    expect(result.current).toBeUndefined()
  })

  it('says nothing in the WebUI build, whose check is its own, and asks nothing', () => {
    vi.stubGlobal('__WEBUI__', true)
    vi.mocked(settings.getServerSettings).mockResolvedValue({ ...SETTINGS, updates: FOUND })
    const { result } = renderHook(() => useUpdateAvailable())
    expect(result.current).toBeUndefined()
    expect(settings.getServerSettings).not.toHaveBeenCalled()
  })
})
