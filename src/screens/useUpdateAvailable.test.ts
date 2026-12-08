import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as settings from '../api/settings'
import { sharedRequests } from '../logic/sharedRequests'
import { SERVER_SETTINGS as SETTINGS, UPDATE_CHECK_OFF, UPDATE_FOUND as FOUND } from '../test/fixtures'
import { useUpdateAvailable } from './useUpdateAvailable'

vi.mock('../api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof settings>()),
  getServerSettings: vi.fn(),
  checkForUpdate: vi.fn(async () => {}),
}))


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
    act(() => sharedRequests.set<settings.ServerSettings>(settings.SERVER_SETTINGS_KEY, { ...SETTINGS, updates: UPDATE_CHECK_OFF }))
    expect(result.current).toBeUndefined()
  })

  // The WebUI build's check runs from the page (#716); the server build's call asks nothing (webui.test.ts › checkForUpdate in the server build).
  it('starts the page’s update check once the settings answered, and only then', async () => {
    let answer: (value: settings.ServerSettings) => void = () => {}
    vi.mocked(settings.getServerSettings).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { rerender } = renderHook(() => useUpdateAvailable())
    expect(settings.checkForUpdate).not.toHaveBeenCalled()
    act(() => answer(SETTINGS))
    await waitFor(() => expect(settings.checkForUpdate).toHaveBeenCalledOnce())
    act(() => sharedRequests.set<settings.ServerSettings>(settings.SERVER_SETTINGS_KEY, { ...SETTINGS, updates: FOUND }))
    rerender()
    expect(settings.checkForUpdate).toHaveBeenCalledOnce()
  })
})
