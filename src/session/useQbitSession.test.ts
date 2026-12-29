import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/qbittorrent'
import * as settings from '../api/settings'
import { sharedRequests } from '../logic/sharedRequests'
import { qbittorrentDown } from '../test/render'
import { noIncoming } from '../test/noIncoming'
import { useIncoming } from '../torrents/useIncoming'
import { requiredQbittorrentVersion, useQbitSession } from './useQbitSession'

vi.mock('../api/qbittorrent', async (importOriginal) => {
  const actual = await importOriginal<typeof api>()
  return { ...actual, getAppVersion: vi.fn() }
})
vi.mock('../api/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof settings>()
  return { ...actual, saveQbittorrentLogin: vi.fn() }
})

const getAppVersion = vi.mocked(api.getAppVersion)
const login = vi.mocked(settings.saveQbittorrentLogin)

/** The server's settings once it saved the login. */
const SAVED: settings.ServerSettings = { tmdb: { configured: true, source: 'saved', fallback: null }, prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'saved', address: { source: 'env' } }, downloads: null }

beforeEach(() => {
  vi.resetAllMocks()
})

describe('useQbitSession', () => {
  it('is connected when qBittorrent answers (the server’s login or auth bypass)', async () => {
    getAppVersion.mockResolvedValue('5.2.4')
    const { result } = renderHook(() => useQbitSession())

    expect(result.current.session).toEqual({ status: 'checking' })
    await waitFor(() => expect(result.current.session).toEqual({ status: 'connected', version: '5.2.4' }))
  })

  it('keeps the version for the page’s other callers, and asks anew on each check, a kept answer there or not (#382)', async () => {
    getAppVersion.mockResolvedValueOnce('5.2.4').mockResolvedValueOnce('5.2.5')
    sharedRequests.set(api.APP_VERSION_KEY, '5.0.0')
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session).toEqual({ status: 'connected', version: '5.2.4' }))
    expect(sharedRequests.peek(api.APP_VERSION_KEY, api.APP_VERSION_FRESH_MS)).toEqual({ data: '5.2.4' })

    await act(() => result.current.recheck())
    expect(result.current.session).toEqual({ status: 'connected', version: '5.2.5' })
    expect(getAppVersion).toHaveBeenCalledTimes(2)
  })

  it('asks to sign in when there is no session', async () => {
    getAppVersion.mockRejectedValue(new api.UnauthorizedError())
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session).toEqual({ status: 'signed-out' }))
  })

  it('keeps where qBittorrent sees Kinopeer when it asks for a login (#509)', async () => {
    const source = { address: '172.18.0.5', subnet: '172.18.0.0/16' }
    getAppVersion.mockRejectedValue(new api.UnauthorizedError(source))
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session).toStrictEqual({ status: 'signed-out', source }))
  })

  it('drops the warning about incoming connections once another address or login is saved, not for one refused (#799)', async () => {
    getAppVersion.mockResolvedValue('5.2.4')
    noIncoming()
    const { result } = renderHook(() => ({ ...useQbitSession(), incoming: useIncoming() }))
    await waitFor(() => expect(result.current.session.status).toBe('connected'))
    login.mockRejectedValueOnce(new Error('refused'))
    await expect(act(() => result.current.signIn('admin', 'wrong'))).rejects.toThrow('refused')
    expect(result.current.incoming.none).toBe(true)
    login.mockResolvedValue(SAVED)
    await act(() => result.current.signIn('', '', 'http://192.168.1.10:8080'))
    expect(result.current.incoming.none).toBe(false)
  })

  it('asks for an address when the server has none, then saves it with the login and connects', async () => {
    getAppVersion.mockRejectedValueOnce(new api.NoAddressError()).mockResolvedValue('5.2.4')
    login.mockResolvedValue(SAVED)
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session).toEqual({ status: 'no-address' }))

    let answer: unknown
    await act(async () => {
      answer = await result.current.signIn('', '', 'http://192.168.1.10:8080')
    })
    expect(login).toHaveBeenCalledWith('', '', 'http://192.168.1.10:8080')
    expect(result.current.session).toEqual({ status: 'connected', version: '5.2.4' })
    // The server's settings, which Settings shows after a save.
    expect(answer).toBe(SAVED)
  })

  it('says who did not answer the check: Kinopeer on a network error, qBittorrent on the bridge’s failure', async () => {
    getAppVersion.mockRejectedValue(new TypeError('Failed to fetch'))
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session).toEqual({ status: 'unreachable', who: 'unreached' }))

    getAppVersion.mockRejectedValue(qbittorrentDown())
    await act(() => result.current.recheck())
    expect(result.current.session).toEqual({ status: 'unreachable', who: 'qbittorrent' })

    getAppVersion.mockResolvedValue('5.2.4')
    await act(() => result.current.recheck())
    expect(result.current.session).toEqual({ status: 'connected', version: '5.2.4' })
  })

  it('keeps why qBittorrent didn’t answer the check, where the server could tell (#508)', async () => {
    getAppVersion.mockRejectedValue(new api.QbittorrentError('qBittorrent responded 502', 502, 'refused'))
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session).toStrictEqual({ status: 'unreachable', who: 'qbittorrent', failure: 'refused' }))
  })

  it('keeps the answer to an address saved while the page’s first check was on its way, whenever that check answers (#906)', async () => {
    let first: (error: unknown) => void = () => {}
    getAppVersion.mockReturnValueOnce(new Promise((_resolve, reject) => (first = reject))).mockResolvedValue('5.2.4')
    login.mockResolvedValue(SAVED)
    const { result } = renderHook(() => useQbitSession())
    await act(() => result.current.signIn('', '', 'http://192.168.1.10:8080'))
    expect(result.current.session).toEqual({ status: 'connected', version: '5.2.4' })
    act(() => result.current.notePolled())
    await act(async () => first(qbittorrentDown()))
    expect(result.current.session).toEqual({ status: 'connected', version: '5.2.4' })
    expect(getAppVersion).toHaveBeenCalledTimes(2)
  })

  it('keeps the last check’s answer when the first check and an address saved after it answer later (#906)', async () => {
    const answers: ((version: string) => void)[] = []
    const onItsWay = () => new Promise<string>((resolve) => answers.push(resolve))
    getAppVersion.mockImplementationOnce(onItsWay).mockImplementationOnce(onItsWay).mockResolvedValue('5.2.4')
    login.mockResolvedValue(SAVED)
    const { result } = renderHook(() => useQbitSession())
    let saving: Promise<unknown> | undefined
    await act(async () => void (saving = result.current.signIn('', '', 'http://192.168.1.10:8080')))
    await waitFor(() => expect(answers).toHaveLength(2))
    await act(() => result.current.recheck())
    expect(result.current.session).toEqual({ status: 'connected', version: '5.2.4' })
    await act(async () => answers[0]!('5.2.0'))
    expect(result.current.session).toEqual({ status: 'connected', version: '5.2.4' })
    await act(async () => {
      answers[1]!('5.2.1')
      await saving
    })
    expect(result.current.session).toEqual({ status: 'connected', version: '5.2.4' })
  })

  it('says nothing answers when a check gets no answer, though the poll had one before that check was sent (#906)', async () => {
    getAppVersion.mockResolvedValueOnce('5.2.4').mockRejectedValueOnce(qbittorrentDown()).mockResolvedValue('5.2.4')
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session.status).toBe('connected'))
    act(() => result.current.notePolled())
    await act(() => result.current.recheck())
    expect(result.current.session.status).toBe('unreachable')
    expect(getAppVersion).toHaveBeenCalledTimes(2)
  })

  it('takes what a check says of the session, whatever the poll had (#906)', async () => {
    let refuse: (error: unknown) => void = () => {}
    getAppVersion.mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)))
    const { result } = renderHook(() => useQbitSession())
    act(() => result.current.notePolled())
    await act(async () => refuse(new api.UnauthorizedError()))
    expect(result.current.session.status).toBe('signed-out')
    expect(getAppVersion).toHaveBeenCalledTimes(1)
  })

  it('saves the login on the server and connects', async () => {
    getAppVersion.mockRejectedValueOnce(new api.UnauthorizedError()).mockResolvedValue('5.2.4')
    login.mockResolvedValue(SAVED)
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session.status).toBe('signed-out'))

    const saved = vi.fn()
    await act(() => result.current.signIn('admin', 'secret', undefined, saved))
    expect(login).toHaveBeenCalledWith('admin', 'secret', undefined)
    expect(result.current.session).toEqual({ status: 'connected', version: '5.2.4' })
    expect(saved).toHaveBeenCalledExactlyOnceWith(SAVED)
  })

  it('says when qBittorrent is older than Kinopeer works with (#359)', async () => {
    getAppVersion.mockResolvedValue('4.5.5')
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session).toEqual({ status: 'unsupported', version: '4.5.5' }))

    getAppVersion.mockResolvedValue('4.6.0')
    await act(() => result.current.recheck())
    expect(result.current.session).toEqual({ status: 'connected', version: '4.6.0' })
  })

  it('asks for qBittorrent 5.2 or later in the WebUI build, which keeps its settings in qBittorrent’s clientdata', async () => {
    vi.stubGlobal('__WEBUI__', true)
    expect(requiredQbittorrentVersion()).toBe('5.2.0')
    getAppVersion.mockResolvedValue('5.1.4')
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session).toEqual({ status: 'unsupported', version: '5.1.4' }))

    getAppVersion.mockResolvedValue('5.2.0')
    await act(() => result.current.recheck())
    expect(result.current.session).toEqual({ status: 'connected', version: '5.2.0' })
  })

  it('signs in to a qBittorrent too old, then says so rather than refusing the login', async () => {
    getAppVersion.mockRejectedValueOnce(new api.UnauthorizedError()).mockResolvedValue('4.4.3')
    login.mockResolvedValue(SAVED)
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session.status).toBe('signed-out'))

    const saved = vi.fn()
    await act(() => result.current.signIn('admin', 'secret', undefined, saved))
    expect(result.current.session).toEqual({ status: 'unsupported', version: '4.4.3' })
    // The caller's next step is for a connected qBittorrent, which this isn't.
    expect(saved).not.toHaveBeenCalled()
  })

  it('stays signed out when the server took the login but qBittorrent still refuses it', async () => {
    getAppVersion.mockRejectedValue(new api.UnauthorizedError())
    login.mockResolvedValue(SAVED)
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session.status).toBe('signed-out'))

    const saved = vi.fn()
    await expect(act(() => result.current.signIn('admin', 'secret', undefined, saved))).rejects.toBeInstanceOf(api.UnauthorizedError)
    expect(result.current.session).toEqual({ status: 'signed-out' })
    expect(saved).not.toHaveBeenCalled()
  })

  it('passes login errors through and stays signed out', async () => {
    getAppVersion.mockRejectedValue(new api.UnauthorizedError())
    login.mockRejectedValue(new settings.SettingsError(422, 'invalid-credentials'))
    const { result } = renderHook(() => useQbitSession())
    await waitFor(() => expect(result.current.session.status).toBe('signed-out'))

    await expect(act(() => result.current.signIn('admin', 'wrong'))).rejects.toMatchObject({
      code: 'invalid-credentials',
    })
    expect(result.current.session).toEqual({ status: 'signed-out' })
  })
})
