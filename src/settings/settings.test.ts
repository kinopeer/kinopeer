import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as api from '../api/settings'
import { noteConnected } from '../logic/connected'
import type { DownloadDefaults, ServerSettings } from '../api/settings'
import i18n from '../i18n'
import { sharedRequests } from '../logic/sharedRequests'
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  forgetCategoryDefaults,
  getSettings,
  initSettingsSync,
  loadServerSettings,
  resetSettings,
  updateAndShareSettings,
  updateSettings,
  useServerSettingsSettled,
  useSettings,
  useTmdbLanguage,
} from './settings'

vi.mock('../api/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  getServerSettings: vi.fn(),
  saveDownloadDefaults: vi.fn(),
}))

function server(downloads: Partial<DownloadDefaults> | null): ServerSettings {
  return { tmdb: { configured: true, source: 'saved', fallback: null }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'env', address: { source: 'env' } }, downloads }
}

beforeEach(() => {
  // The previous test's hooks may have read the settings again while unmounting.
  resetSettings()
  // No Kinopeer server unless a test sets one up.
  vi.mocked(api.getServerSettings).mockRejectedValue(new api.SettingsError(404))
  vi.mocked(api.saveDownloadDefaults).mockRejectedValue(new api.SettingsError(404))
})

afterEach(async () => {
  resetSettings()
  vi.clearAllMocks()
  await i18n.changeLanguage('en')
})

describe('settings', () => {
  it('starts from the defaults and keeps changes in localStorage', () => {
    expect(getSettings()).toEqual(DEFAULT_SETTINGS)
    const { result } = renderHook(() => useSettings())
    act(() => result.current[1]({ movieCategory: 'Movies', startPaused: true }))
    expect(result.current[0]).toMatchObject({ movieCategory: 'Movies', startPaused: true, sequential: false })
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!)).toMatchObject({ movieCategory: 'Movies' })
  })

  it('shows downloads as a list until a grid is picked, and remembers the pick', () => {
    expect(getSettings().downloadsView).toBe('list')
    const { result } = renderHook(() => useSettings())
    act(() => result.current[1]({ downloadsView: 'grid' }))
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!)).toMatchObject({ downloadsView: 'grid' })
    resetSettings()
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ downloadsView: 'grid' }))
    expect(getSettings().downloadsView).toBe('grid')
  })

  it('shows downloads on desktop as a grid until a list is picked, apart from the phone view', () => {
    expect(getSettings().downloadsDesktopView).toBe('grid')
    const { result } = renderHook(() => useSettings())
    act(() => result.current[1]({ downloadsDesktopView: 'list' }))
    expect(result.current[0]).toMatchObject({ downloadsView: 'list', downloadsDesktopView: 'list' })
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!)).toMatchObject({ downloadsDesktopView: 'list' })
  })

  it('orders downloads by the queue until another sort is picked, and remembers the pick', () => {
    expect(getSettings().downloadsSort).toBe('priority')
    const { result } = renderHook(() => useSettings())
    act(() => result.current[1]({ downloadsSort: 'added' }))
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!)).toMatchObject({ downloadsSort: 'added' })
  })

  it('remembers the sort with its direction, and reads a sort stored without one in its usual direction', () => {
    const reread = (stored: string) => {
      resetSettings()
      localStorage.setItem(SETTINGS_STORAGE_KEY, stored)
      return getSettings()
    }
    const { result } = renderHook(() => useSettings())
    act(() => result.current[1]({ downloadsSort: 'size', downloadsSortDescending: false }))
    expect(reread(localStorage.getItem(SETTINGS_STORAGE_KEY)!)).toMatchObject({
      downloadsSort: 'size',
      downloadsSortDescending: false,
    })
    // Saved before the sort had a direction; knownOrder's tests own the rest of what's checked.
    expect(reread(JSON.stringify({ downloadsSort: 'size' }))).toMatchObject({
      downloadsSort: 'size',
      downloadsSortDescending: true,
    })
  })

  it('keeps the order of the torrents to free space from apart from the downloads list, checked when read', () => {
    expect(getSettings()).toMatchObject({ freeUpSort: 'size', freeUpSortDescending: true })
    const { result } = renderHook(() => useSettings())
    act(() => result.current[1]({ freeUpSort: 'added', freeUpSortDescending: false }))
    expect(result.current[0]).toMatchObject({ downloadsSort: 'priority', freeUpSort: 'added', freeUpSortDescending: false })
    resetSettings()
    // A sort the step doesn't offer; knownFreeUpOrder's tests own the rest of what's checked.
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ freeUpSort: 'speed', freeUpSortDescending: false }))
    expect(getSettings()).toMatchObject({ freeUpSort: 'size', freeUpSortDescending: true })
  })

  it('ignores unreadable storage', () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, '{not json')
    expect(getSettings()).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps only the release filters and sort it knows from storage', () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ releaseFilters: { resolution: null, audio: ['dub', 'x'] }, releaseSort: 'size' }))
    expect(getSettings()).toMatchObject({
      releaseFilters: { resolution: [], audio: ['dub'], source: [], minSeeds: 0 },
      releaseSort: { key: 'seeds', descending: true },
    })
  })

  it('follows the app language for TMDB unless one is chosen', async () => {
    const { result } = renderHook(() => [useTmdbLanguage(), useSettings()[1]] as const)
    expect(result.current[0]).toBe('en-US')
    await act(() => i18n.changeLanguage('ru'))
    expect(result.current[0]).toBe('ru-RU')
    act(() => result.current[1]({ tmdbLanguage: 'en-US' }))
    expect(result.current[0]).toBe('en-US')
  })
})

describe('settings saved in another tab', () => {
  let stop: () => void
  beforeEach(() => {
    stop = initSettingsSync()
  })
  afterEach(() => stop())

  const SIZE_SORT = { releaseSort: { key: 'size', descending: false } }
  // What another tab's save looks like here: storage changed, then an event about it.
  function saveElsewhere(stored: object, key: string | null = SETTINGS_STORAGE_KEY, storageArea: Storage = localStorage) {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(stored))
    window.dispatchEvent(new StorageEvent('storage', { key, storageArea }))
  }

  it('takes a change saved in another tab, and keeps it through a change here', () => {
    const { result } = renderHook(() => useSettings())
    act(() => saveElsewhere(SIZE_SORT))
    expect(result.current[0].releaseSort).toEqual({ key: 'size', descending: false })
    act(() => result.current[1]({ downloadsView: 'grid' }))
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!)).toMatchObject({ ...SIZE_SORT, downloadsView: 'grid' })
  })

  it('goes back to the defaults when another tab clears storage', () => {
    const { result } = renderHook(() => useSettings())
    act(() => saveElsewhere(SIZE_SORT))
    act(() => {
      localStorage.clear()
      window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }))
    })
    expect(result.current[0]).toEqual(DEFAULT_SETTINGS)
  })

  it('ignores a change to another key or to session storage', () => {
    const { result } = renderHook(() => useSettings())
    act(() => saveElsewhere(SIZE_SORT, 'kinopeer.theme'))
    act(() => saveElsewhere(SIZE_SORT, null, sessionStorage))
    expect(result.current[0].releaseSort).toEqual(DEFAULT_SETTINGS.releaseSort)
  })

  it('stops following other tabs once stopped', () => {
    const { result } = renderHook(() => useSettings())
    stop()
    act(() => saveElsewhere(SIZE_SORT))
    expect(result.current[0].releaseSort).toEqual(DEFAULT_SETTINGS.releaseSort)
  })

  it('keeps the settings it has when another tab saved the same', () => {
    const { result } = renderHook(() => useSettings())
    act(() => result.current[1]({ downloadsView: 'grid' }))
    const before = result.current[0]
    act(() => saveElsewhere({ ...before }))
    expect(result.current[0]).toBe(before)
  })
})

describe('download defaults on the server', () => {
  it("takes the server's defaults and keeps this browser's other preferences", async () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ movieCategory: 'Old', downloadsView: 'grid' }))
    vi.mocked(api.getServerSettings).mockResolvedValue(
      server({ movieCategory: null, tvCategory: 'TV Shows', startPaused: true, sequential: false }),
    )

    const { result } = renderHook(() => useSettings())

    await waitFor(() => expect(result.current[0].tvCategory).toBe('TV Shows'))
    expect(result.current[0]).toEqual({ ...DEFAULT_SETTINGS, tvCategory: 'TV Shows', startPaused: true, downloadsView: 'grid' })
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!)).toMatchObject({ startPaused: true, tvCategory: 'TV Shows' })
    expect(api.saveDownloadDefaults).not.toHaveBeenCalled()
    expect(api.getServerSettings).toHaveBeenCalledTimes(1)

    // Once per page.
    renderHook(() => useSettings())
    expect(api.getServerSettings).toHaveBeenCalledTimes(1)
  })

  it('sends the defaults this browser changed that the server has none of yet', async () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ movieCategory: 'Movies', sequential: true, downloadsView: 'grid' }))
    vi.mocked(api.getServerSettings).mockResolvedValue(server({ sequential: false }))
    vi.mocked(api.saveDownloadDefaults).mockResolvedValue(server({ sequential: false, movieCategory: 'Movies' }))

    const { result } = renderHook(() => useSettings())

    await waitFor(() => expect(api.saveDownloadDefaults).toHaveBeenCalledWith({ movieCategory: 'Movies' }))
    expect(result.current[0]).toMatchObject({ movieCategory: 'Movies', sequential: false })
  })

  it('sends nothing when the server has none and this browser kept the defaults', async () => {
    vi.mocked(api.getServerSettings).mockResolvedValue(server(null))
    renderHook(() => useSettings())
    await waitFor(() => expect(api.getServerSettings).toHaveBeenCalled())
    await act(() => Promise.resolve())
    expect(api.saveDownloadDefaults).not.toHaveBeenCalled()
  })

  it("answers that a changed default stays in this browser alone when the WebUI build's qBittorrent has no room for it", async () => {
    vi.mocked(api.saveDownloadDefaults).mockRejectedValueOnce(new api.SettingsError(409, 'store-full'))
    await expect(updateAndShareSettings({ startPaused: true })).resolves.toBe('store-full')
    expect(getSettings().startPaused).toBe(true)
    // Any other failure is the server's or the network's, as before: this browser keeps it.
    vi.mocked(api.saveDownloadDefaults).mockRejectedValueOnce(new api.SettingsError(500, 'storage'))
    await expect(updateAndShareSettings({ sequential: true })).resolves.toBeUndefined()
    expect(getSettings().sequential).toBe(true)
    vi.mocked(api.saveDownloadDefaults).mockResolvedValueOnce(server({ firstLastPieces: true }))
    await expect(updateAndShareSettings({ firstLastPieces: true })).resolves.toBeUndefined()
    // Nothing to send, nothing to say.
    await expect(updateAndShareSettings({ downloadsView: 'grid' })).resolves.toBeUndefined()
    expect(api.saveDownloadDefaults).toHaveBeenCalledTimes(3)
  })

  it('says when the server’s settings have come or failed, and waits again while a failed load is sent anew (#906)', async () => {
    let answer: (settings: ServerSettings) => void = () => {}
    vi.mocked(api.getServerSettings).mockRejectedValueOnce(new Error('down')).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { result } = renderHook(() => [useServerSettingsSettled(), useSettings()[0].startPaused])
    expect(result.current).toEqual([false, false])
    await act(async () => {})
    expect(result.current).toEqual([true, false])
    await act(async () => noteConnected())
    expect(result.current).toEqual([false, false])
    await act(async () => answer(server({ startPaused: true })))
    expect(result.current).toEqual([true, true])
  })

  it('waits for the load a screen starts a minute after a failure (#906)', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const { result } = renderHook(() => useServerSettingsSettled())
    act(() => loadServerSettings())
    await act(async () => {})
    expect(result.current).toBe(true)
    vi.advanceTimersByTime(61_000)
    vi.mocked(api.getServerSettings).mockResolvedValue(server(null))
    act(() => loadServerSettings())
    expect(result.current).toBe(false)
    await act(async () => {})
    expect(result.current).toBe(true)
  })

  it('says the server’s settings have come also when it keeps no default (#906)', async () => {
    vi.mocked(api.getServerSettings).mockResolvedValue(server(null))
    loadServerSettings()
    const { result } = renderHook(() => useServerSettingsSettled())
    expect(result.current).toBe(false)
    await act(async () => {})
    expect(result.current).toBe(true)
  })

  describe('forgetCategoryDefaults', () => {
    it('waits too for the load sent anew as the session connects, once the first failed (#906)', async () => {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ movieCategory: 'Films' }))
      let fail: (error: unknown) => void = () => {}
      vi.mocked(api.getServerSettings)
        .mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
        .mockResolvedValue(server({ movieCategory: 'Movies' }))
      loadServerSettings()
      noteConnected()
      const forgetting = forgetCategoryDefaults(['Films'])
      fail(new Error('refused'))
      await forgetting
      expect(getSettings().movieCategory).toBe('Movies')
      expect(api.saveDownloadDefaults).not.toHaveBeenCalled()
    })

    it.each([
      ['keeps the server’s default naming another, though this browser’s names it', 'Films', 'Movies', 'Movies', []],
      ['forgets the server’s default naming it, though this browser has none', undefined, 'Films', undefined, [[{ movieCategory: null }]]],
    ])('waits for the server’s defaults on their way, and %s (#906)', async (_case, here, kept, left, sent) => {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ movieCategory: here }))
      let answer: (settings: ServerSettings) => void = () => {}
      vi.mocked(api.getServerSettings).mockReturnValue(new Promise((resolve) => (answer = resolve)))
      vi.mocked(api.saveDownloadDefaults).mockResolvedValue(server(null))
      loadServerSettings()
      const forgetting = forgetCategoryDefaults(['Films'])
      await Promise.resolve()
      expect(api.saveDownloadDefaults).not.toHaveBeenCalled()
      answer(server({ movieCategory: kept }))
      await forgetting
      expect(getSettings().movieCategory).toBe(left)
      expect(vi.mocked(api.saveDownloadDefaults).mock.calls).toEqual(sent)
    })

    it('puts back to Automatic each type’s default that names a deleted category, kept for every device', async () => {
      vi.mocked(api.saveDownloadDefaults).mockResolvedValue(server(null))
      updateSettings({ movieCategory: 'Movies/HD', tvCategory: 'Series' })
      vi.mocked(api.saveDownloadDefaults).mockClear()
      await expect(forgetCategoryDefaults(['Movies', 'Movies/HD'])).resolves.toBeUndefined()
      expect(getSettings()).toMatchObject({ movieCategory: undefined, tvCategory: 'Series' })
      expect(api.saveDownloadDefaults).toHaveBeenCalledWith({ movieCategory: null })
      await forgetCategoryDefaults(['Series'])
      expect(getSettings().tvCategory).toBeUndefined()
    })

    it('changes nothing and sends nothing when no default names a deleted category', async () => {
      updateSettings({ movieCategory: 'Movies' })
      vi.mocked(api.saveDownloadDefaults).mockClear()
      await expect(forgetCategoryDefaults(['Anime'])).resolves.toBeUndefined()
      expect(getSettings().movieCategory).toBe('Movies')
      expect(api.saveDownloadDefaults).not.toHaveBeenCalled()
    })

    it('settles without waiting for the server to save the change, so a delete isn’t held by it', async () => {
      updateSettings({ movieCategory: 'Movies' })
      vi.mocked(api.saveDownloadDefaults).mockReturnValue(new Promise(() => {}))
      const settled = vi.fn()
      void forgetCategoryDefaults(['Movies']).then(settled)
      await Promise.resolve()
      await Promise.resolve()
      expect(settled).toHaveBeenCalledWith(undefined)
      expect(api.saveDownloadDefaults).toHaveBeenCalledWith({ movieCategory: null })
    })

    it("answers that the WebUI build's qBittorrent had no room for the change", async () => {
      vi.stubGlobal('__WEBUI__', true)
      updateSettings({ movieCategory: 'Movies' })
      vi.mocked(api.saveDownloadDefaults).mockRejectedValueOnce(new api.SettingsError(409, 'store-full'))
      await expect(forgetCategoryDefaults(['Movies'])).resolves.toBe('store-full')
      expect(getSettings().movieCategory).toBeUndefined()
    })
  })

  it("brings back the default qBittorrent keeps on the next page load, after a change its store had no room for, as the toast says it may", async () => {
    vi.mocked(api.saveDownloadDefaults).mockRejectedValueOnce(new api.SettingsError(409, 'store-full'))
    await updateAndShareSettings({ startPaused: true })
    // A reload: this browser's settings are kept, the page's state isn't, its shared answers included.
    const stored = localStorage.getItem(SETTINGS_STORAGE_KEY)!
    resetSettings()
    sharedRequests.clear()
    localStorage.setItem(SETTINGS_STORAGE_KEY, stored)
    expect(getSettings().startPaused).toBe(true)
    vi.mocked(api.getServerSettings).mockResolvedValue(server({ startPaused: false }))
    loadServerSettings()
    await waitFor(() => expect(getSettings().startPaused).toBe(false))

    // With none in qBittorrent, the browser's value stays, and goes to qBittorrent again.
    vi.mocked(api.saveDownloadDefaults).mockRejectedValueOnce(new api.SettingsError(409, 'store-full'))
    await updateAndShareSettings({ sequential: true })
    const again = localStorage.getItem(SETTINGS_STORAGE_KEY)!
    resetSettings()
    sharedRequests.clear()
    localStorage.setItem(SETTINGS_STORAGE_KEY, again)
    vi.mocked(api.getServerSettings).mockResolvedValue(server({ firstLastPieces: true }))
    vi.mocked(api.saveDownloadDefaults).mockClear()
    loadServerSettings()
    await waitFor(() => expect(api.saveDownloadDefaults).toHaveBeenCalledWith({ sequential: true }))
    expect(getSettings()).toMatchObject({ sequential: true, firstLastPieces: true })
  })

  it('saves a changed download default on the server, and nothing else', () => {
    const { result } = renderHook(() => useSettings())

    act(() => result.current[1]({ startPaused: true }))
    expect(api.saveDownloadDefaults).toHaveBeenLastCalledWith({ startPaused: true })
    act(() => result.current[1]({ movieCategory: undefined }))
    expect(api.saveDownloadDefaults).toHaveBeenLastCalledWith({ movieCategory: null })

    vi.mocked(api.saveDownloadDefaults).mockClear()
    act(() => result.current[1]({ downloadsView: 'grid', downloadsSort: 'name', tmdbLanguage: 'ru-RU' }))
    expect(api.saveDownloadDefaults).not.toHaveBeenCalled()
  })

  it("doesn't let the server's defaults undo a change made while they were loading", async () => {
    let answer!: (settings: ServerSettings) => void
    vi.mocked(api.getServerSettings).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    vi.mocked(api.saveDownloadDefaults).mockResolvedValue(server(null))
    const { result } = renderHook(() => useSettings())
    await waitFor(() => expect(api.getServerSettings).toHaveBeenCalled())

    act(() => result.current[1]({ startPaused: true }))
    await act(async () => answer(server({ startPaused: false, sequential: true })))

    expect(result.current[0]).toMatchObject({ startPaused: true, sequential: true })
  })

  it('keeps a default changed before the server’s came, a load that failed in between or not (#906)', async () => {
    const answers = [vi.fn(), vi.fn()]
    const load = (index: number) => new Promise<ServerSettings>((resolve, reject) => answers[index]!.mockImplementation((settings?: ServerSettings) => (settings ? resolve(settings) : reject(new TypeError('Failed to fetch')))))
    vi.mocked(api.getServerSettings).mockReset().mockReturnValueOnce(load(0)).mockReturnValueOnce(load(1))
    // Never answered while the page is open.
    vi.mocked(api.saveDownloadDefaults).mockReturnValue(new Promise(() => {}))
    const { result } = renderHook(() => useSettings())
    act(() => result.current[1]({ startPaused: true }))
    await act(async () => answers[0]!())
    act(() => result.current[1]({ sequential: true }))
    noteConnected()
    await waitFor(() => expect(api.getServerSettings).toHaveBeenCalledTimes(2))
    await act(async () => answers[1]!({ downloads: { startPaused: false, sequential: false, firstLastPieces: true } } as ServerSettings))
    expect(result.current[0]).toMatchObject({ startPaused: true, sequential: true, firstLastPieces: true })
  })

  it('asks again as the session connects after a failure, not after an answer nor before anyone asked (#906)', async () => {
    noteConnected()
    await act(async () => {})
    expect(api.getServerSettings).not.toHaveBeenCalled()
    vi.mocked(api.getServerSettings).mockReset().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ downloads: null } as ServerSettings)
    // The session connects while the load is on its way, sent without it.
    loadServerSettings()
    noteConnected()
    await waitFor(() => expect(api.getServerSettings).toHaveBeenCalledTimes(2))
    await act(async () => {})
    noteConnected()
    await act(async () => {})
    expect(api.getServerSettings).toHaveBeenCalledTimes(2)
  })

  it("works from this browser's settings without a server, and asks again a minute later", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ startPaused: true }))
      const { result } = renderHook(() => useSettings())
      await act(() => Promise.resolve())
      expect(result.current[0].startPaused).toBe(true)

      act(() => result.current[1]({ sequential: true }))
      expect(result.current[0].sequential).toBe(true)

      await act(async () => loadServerSettings())
      expect(api.getServerSettings).toHaveBeenCalledTimes(1)
      vi.setSystemTime(Date.now() + 61_000)
      await act(async () => loadServerSettings())
      expect(api.getServerSettings).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
