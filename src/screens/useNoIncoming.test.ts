import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as settings from '../api/settings'
import { sharedRequests } from '../logic/sharedRequests'
import { SERVER_SETTINGS as SETTINGS } from '../test/fixtures'
import { noIncoming } from '../test/noIncoming'
import { markIncomingSeen } from '../torrents/useIncoming'
import { useNoIncoming } from './useNoIncoming'

vi.mock('../api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof settings>()),
  getServerSettings: vi.fn(),
}))

describe('useNoIncoming', () => {
  it('warns with a dot until the card was seen, then without it', async () => {
    vi.mocked(settings.getServerSettings).mockResolvedValue({ ...SETTINGS, incoming: { hidden: false, publishedPort: 6881 } })
    noIncoming()
    const { result } = renderHook(() => useNoIncoming())
    // Nothing until the settings say what the install can tell.
    expect(result.current).toMatchObject({ warn: false, dot: false })
    await waitFor(() => expect(result.current).toEqual({ warn: true, dot: true, publishedPort: 6881 }))
    act(() => markIncomingSeen())
    expect(result.current).toEqual({ warn: true, dot: false, publishedPort: 6881 })
  })

  it.each([
    ['the engine hides where peers come from', { ...SETTINGS, incoming: { hidden: true, publishedPort: 6881 } }],
    ['the server doesn’t say', SETTINGS],
  ])('says nothing where %s', (_, answer) => {
    sharedRequests.set<settings.ServerSettings>(settings.SERVER_SETTINGS_KEY, answer)
    noIncoming()
    expect(renderHook(() => useNoIncoming()).result.current).toMatchObject({ warn: false, dot: false })
  })

  it('says nothing while peers connect, asking for no settings the page has', () => {
    sharedRequests.set<settings.ServerSettings>(settings.SERVER_SETTINGS_KEY, { ...SETTINGS, incoming: { hidden: false, publishedPort: 6881 } })
    expect(renderHook(() => useNoIncoming()).result.current).toMatchObject({ warn: false, dot: false })
    expect(settings.getServerSettings).not.toHaveBeenCalled()
  })
})
