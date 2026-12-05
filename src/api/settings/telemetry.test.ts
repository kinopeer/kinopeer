import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { TELEMETRY_ENV } from '../../../server/telemetry'
import { sharedRequests } from '../../logic/sharedRequests'
import { SERVER_SETTINGS_KEY, getServerSettings, saveDownloadDefaults, saveTelemetry } from './client'
import { TELEMETRY_ENV_NAMES, followTelemetryConsent, loadTelemetryConsent, telemetryConsent } from './telemetry'
import { followTelemetryStatus, telemetryStatus } from './telemetryState'
import type { ServerSettings, TelemetryStatus } from './types'

let fetchMock: Mock<typeof fetch>

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

const status = (errors: boolean, usage: boolean): TelemetryStatus => ({ errors: { on: errors, source: null }, usage: { on: usage, source: 'saved' } })

/** The server's settings, with only what these tests read. */
const settings = (telemetry?: TelemetryStatus) =>
  ({
    tmdb: { configured: true, source: 'shared', fallback: 'shared' },
    prowlarr: { configured: false, source: null, serverKey: false, address: { source: null } },
    qbittorrent: { configured: true, source: null, address: { source: 'env' } },
    downloads: null,
    ...(telemetry && { telemetry }),
  }) as ServerSettings

const answer = (body: unknown, status = 200) => Response.json(body, { status })

describe('the telemetry consent the senders read (#641)', () => {
  it('knows nothing until an answer of the settings says the switches, so nothing is sent before', async () => {
    expect(telemetryConsent()).toBeUndefined()
    fetchMock.mockResolvedValueOnce(answer(settings(status(true, false))))
    await getServerSettings()
    expect(telemetryConsent()).toEqual({ errors: true, usage: false })
  })

  it('learns nothing from a server too old to say them, nor forgets what an answer said', async () => {
    fetchMock.mockResolvedValueOnce(answer(settings()))
    await getServerSettings()
    expect(telemetryConsent()).toBeUndefined()
    sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(false, true)))
    sharedRequests.set(SERVER_SETTINGS_KEY, settings())
    expect(telemetryConsent()).toEqual({ errors: false, usage: true })
  })

  it('learns from an answer kept as the page’s elsewhere, such as Settings keeping a refusal', () => {
    sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(false, true)))
    expect(telemetryConsent()).toEqual({ errors: false, usage: true })
  })

  it('tells a follower each change, and only a change, until it stops following', () => {
    const seen: unknown[] = []
    const stop = followTelemetryConsent((consent) => seen.push(consent))
    sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(true, true)))
    sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(true, true)))
    sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(true, false)))
    stop()
    sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(false, false)))
    expect(seen).toEqual([
      { errors: true, usage: true },
      { errors: true, usage: false },
    ])
  })

  it('tells Settings each answer of the switches until it stops following', () => {
    const calls = vi.fn()
    const stop = followTelemetryStatus(calls)
    sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(true, false)))
    expect(calls).toHaveBeenCalledOnce()
    expect(telemetryStatus()).toMatchObject({ errors: { on: true }, usage: { on: false } })
    stop()
    sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(false, false)))
    expect(calls).toHaveBeenCalledOnce()
  })

  it('loads the switches through the page’s shared answer, asking nothing when the app has asked already', async () => {
    fetchMock.mockResolvedValue(answer(settings(status(true, true))))
    loadTelemetryConsent()
    loadTelemetryConsent()
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: true, usage: true }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stays unknown when the settings can’t be read yet (Kinopeer’s sign-in), without a rejection left unhandled', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401, headers: { 'X-Kinopeer-Auth': 'sign-in' } }))
    loadTelemetryConsent()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(telemetryConsent()).toBeUndefined()
  })

  it('names the same variables as the server', () => {
    expect(TELEMETRY_ENV_NAMES).toEqual(TELEMETRY_ENV)
  })
})

describe('saveTelemetry', () => {
  beforeEach(() => sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(true, true))))

  it('stops the senders the moment a switch goes off, before the server answers, and sends only that switch', async () => {
    let respond: (response: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (respond = resolve)))
    const seen: unknown[] = []
    followTelemetryConsent((consent) => seen.push(consent))
    const saving = saveTelemetry({ errors: false })
    expect(telemetryConsent()).toEqual({ errors: false, usage: true })
    expect(telemetryStatus()?.errors).toEqual({ on: false, source: null })
    expect(fetchMock.mock.calls[0][0]).toBe('/api/settings/telemetry')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'PATCH', body: '{"errors":false}' })
    respond(answer(settings({ errors: { on: false, source: 'saved' }, usage: { on: true, source: 'saved' } })))
    await saving
    expect(telemetryStatus()?.errors).toEqual({ on: false, source: 'saved' })
    expect(seen).toEqual([{ errors: false, usage: true }])
  })

  it('holds only the switches a change gives a value', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    void saveTelemetry({ errors: false, usage: undefined })
    expect(telemetryStatus()?.usage).toEqual({ on: true, source: 'saved' })
  })

  it('starts sending again only once the server has saved a switch turned on', async () => {
    sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(false, true)))
    let respond: (response: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (respond = resolve)))
    const saving = saveTelemetry({ errors: true })
    // Settings shows it on at once; the senders wait for the save.
    expect(telemetryStatus()?.errors.on).toBe(true)
    expect(telemetryConsent()).toEqual({ errors: false, usage: true })
    respond(answer(settings(status(true, true))))
    await saving
    expect(telemetryConsent()).toEqual({ errors: true, usage: true })
  })

  it('keeps a switch it failed to turn off off for the senders, and asks the settings afresh, as the save may have reached the server', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    let respond: (response: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (respond = resolve)))
    const seen: unknown[] = []
    followTelemetryConsent((consent) => seen.push(consent))
    await expect(saveTelemetry({ usage: false })).rejects.toThrow()
    // Settings shows what the settings said; the senders stay stopped until they're known.
    expect(telemetryStatus()?.usage.on).toBe(true)
    expect(telemetryConsent()).toEqual({ errors: true, usage: false })
    expect(fetchMock.mock.calls[1][0]).toBe('/api/settings')
    respond(answer(settings(status(true, true))))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: true, usage: true }))
    expect(seen).toEqual([
      { errors: true, usage: false },
      { errors: true, usage: true },
    ])
  })

  it('takes no switches from a copy of the page’s answer from before a save that failed, which Settings keeps later', async () => {
    fetchMock.mockResolvedValueOnce(answer(settings(status(true, true))))
    await sharedRequests.get(SERVER_SETTINGS_KEY, getServerSettings, { freshFor: 0, renew: true })
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    fetchMock.mockResolvedValueOnce(answer(settings(status(true, false))))
    await expect(saveTelemetry({ usage: false })).rejects.toThrow()
    // The save reached the server with its answer lost; the fresh answer says so.
    await vi.waitFor(() => expect(telemetryStatus()?.usage.on).toBe(false))
    // Later Settings keeps a copy of the page's answer, still from before the save, with one part
    // changed (a Live Activity refused, Kinopeer's login turned off).
    const kept = sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data
    expect(kept?.telemetry?.usage.on).toBe(true)
    sharedRequests.set(SERVER_SETTINGS_KEY, { ...kept, downloads: null })
    expect(telemetryConsent()).toEqual({ errors: true, usage: false })
  })

  it('learns why a switch it failed to change can’t be, such as the environment having set it meanwhile', async () => {
    fetchMock.mockResolvedValueOnce(answer({ error: 'env-telemetry' }, 409))
    fetchMock.mockResolvedValueOnce(answer(settings({ errors: { on: false, source: 'env' }, usage: { on: true, source: 'saved' } })))
    await expect(saveTelemetry({ errors: false })).rejects.toMatchObject({ code: 'env-telemetry' })
    await vi.waitFor(() => expect(telemetryStatus()?.errors).toEqual({ on: false, source: 'env' }))
  })

  it('takes no answer of the settings asked for before a save settled, which may be from before it', async () => {
    const responses: ((response: Response) => void)[] = []
    fetchMock.mockImplementation(() => new Promise((resolve) => responses.push(resolve)))
    const asked = getServerSettings()
    const saving = saveTelemetry({ errors: false })
    responses[1](answer(settings(status(false, true))))
    await saving
    // The settings asked for before, read by the server before the save.
    responses[0](answer(settings(status(true, true))))
    await asked
    expect(telemetryConsent()).toEqual({ errors: false, usage: true })
    expect(telemetryStatus()?.errors.on).toBe(false)
  })

  it('keeps a later change of the same switch while it’s on its way, though an earlier save settles first', async () => {
    const responses: ((response: Response) => void)[] = []
    fetchMock.mockImplementation(() => new Promise((resolve) => responses.push(resolve)))
    const off = saveTelemetry({ usage: false })
    const on = saveTelemetry({ usage: true })
    // The first one's answer, from before the second reached the server.
    responses[0](answer(settings(status(true, false))))
    await off
    expect(telemetryStatus()?.usage.on).toBe(true)
    expect(telemetryConsent()).toEqual({ errors: true, usage: false })
    responses[1](answer(settings(status(true, true))))
    await on
    // Its answer came after the first save settled, so the settings are asked afresh.
    expect(fetchMock).toHaveBeenCalledTimes(3)
    responses[2](answer(settings(status(true, true))))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: true, usage: true }))
  })

  it('takes no answer of a save sent before a telemetry save settled, which may be from before it, and asks afresh after its own', async () => {
    const responses: ((response: Response) => void)[] = []
    fetchMock.mockImplementation(() => new Promise((resolve) => responses.push(resolve)))
    const errorsOff = saveTelemetry({ errors: false })
    const usageOff = saveTelemetry({ usage: false })
    // The later save answers first, after both were written.
    responses[1](answer(settings(status(false, false))))
    await usageOff
    expect(telemetryConsent()).toEqual({ errors: false, usage: false })
    // The earlier one's answer, from before the later one was written.
    responses[0](answer(settings(status(false, true))))
    await errorsOff
    expect(telemetryStatus()?.usage.on).toBe(false)
    expect(telemetryConsent()).toEqual({ errors: false, usage: false })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[2][0]).toBe('/api/settings')
  })

  it('takes no switches from another save’s answer sent before a telemetry save settled', async () => {
    const responses: ((response: Response) => void)[] = []
    fetchMock.mockImplementation(() => new Promise((resolve) => responses.push(resolve)))
    const downloads = saveDownloadDefaults({ sequential: true })
    const usageOff = saveTelemetry({ usage: false })
    responses[1](answer(settings(status(true, false))))
    await usageOff
    // Snapshotted before the telemetry save was written.
    responses[0](answer(settings(status(true, true))))
    await downloads
    expect(telemetryStatus()?.usage.on).toBe(false)
    expect(telemetryConsent()).toEqual({ errors: true, usage: false })
    // Settings keeps a copy of the page's answer with one part changed (a refused Telegram chat).
    const stale = sharedRequests.peek<ServerSettings>(SERVER_SETTINGS_KEY, Infinity)?.data
    expect(stale?.telemetry?.usage.on).toBe(true)
    sharedRequests.set(SERVER_SETTINGS_KEY, { ...stale, downloads: null })
    expect(telemetryStatus()?.usage.on).toBe(false)
  })
})
