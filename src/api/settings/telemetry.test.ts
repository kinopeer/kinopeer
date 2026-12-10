import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { TELEMETRY_ENV } from '../../../server/telemetry'
import { sharedRequests } from '../../logic/sharedRequests'
import { SERVER_SETTINGS_KEY, dismissTelemetry, forgetInstallId, getServerSettings, noticeTelemetry, saveDownloadDefaults, saveTelemetry } from './client'
import { TELEMETRY_ENV_NAMES, followTelemetryConsent, loadTelemetryConsent, telemetryConsent } from './telemetry'
import { followTelemetryStatus, telemetryStatus } from './telemetryState'
import type { ServerSettings, TelemetryStatus } from './types'

let fetchMock: Mock<typeof fetch>

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

/**
 * The switches of an install already told about telemetry and past Downloads' sheet, unless `noticed`
 * says otherwise; `dismissed` Downloads' sheet, which follows `noticed` unless given.
 */
const status = (errors: boolean, usage: boolean, installId: string | null = null, noticed = true, dismissed = noticed): TelemetryStatus => ({
  errors: { on: errors, source: null },
  usage: { on: usage, source: 'saved' },
  installId,
  noticed,
  dismissed,
})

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

/** The page asks the settings, which say these switches. */
async function knowing(telemetry?: TelemetryStatus) {
  fetchMock.mockResolvedValueOnce(answer(settings(telemetry)))
  await getServerSettings()
}

/** Holds every request until the test answers it, by its place in `responses`. */
function holdingRequests() {
  const responses: ((response: Response) => void)[] = []
  fetchMock.mockImplementation(() => new Promise((resolve) => responses.push(resolve)))
  return responses
}

const OFF = { errors: false, usage: false, installId: null }

/** Lets an answer handed over be read and taken (or not) before the test looks: TESTING.md → The clock. */
async function flushed() {
  vi.useFakeTimers()
  await vi.runAllTimersAsync()
  vi.useRealTimers()
}

describe('the telemetry consent the senders read (#641)', () => {
  it('knows nothing until an answer of the settings says the switches, so nothing is sent before', async () => {
    expect(telemetryConsent()).toBeUndefined()
    await knowing(status(true, false))
    expect(telemetryConsent()).toEqual({ errors: true, usage: false, installId: null })
  })

  it('forgets the switches when an answer doesn’t say them, as while the server can’t read settings.json, telling a follower', async () => {
    await knowing(status(true, true))
    const seen: unknown[] = []
    followTelemetryConsent((consent) => seen.push(consent))
    await knowing(undefined)
    expect(telemetryConsent()).toBeUndefined()
    expect(telemetryStatus()).toBeUndefined()
    await knowing(undefined)
    expect(seen).toEqual([undefined])
  })

  it('learns nothing from an answer kept as the page’s, a save’s or a copy Settings keeps, which may be from before a telemetry save', () => {
    sharedRequests.set(SERVER_SETTINGS_KEY, settings(status(false, true)))
    expect(telemetryConsent()).toBeUndefined()
  })

  it('tells a follower each change, and only a change, until it stops following', async () => {
    const seen: unknown[] = []
    const stop = followTelemetryConsent((consent) => seen.push(consent))
    await knowing(status(true, true))
    await knowing(status(true, true))
    await knowing(status(true, false))
    stop()
    await knowing(status(false, false))
    expect(seen).toEqual([
      { errors: true, usage: true, installId: null },
      { errors: true, usage: false, installId: null },
    ])
  })

  it('tells Settings each answer of the switches until it stops following', async () => {
    const calls = vi.fn()
    const stop = followTelemetryStatus(calls)
    await knowing(status(true, false))
    expect(calls).toHaveBeenCalledOnce()
    expect(telemetryStatus()).toMatchObject({ errors: { on: true }, usage: { on: false } })
    stop()
    await knowing(status(false, false))
    expect(calls).toHaveBeenCalledOnce()
  })

  it('loads the switches through the page’s shared answer, asking nothing when the app has asked already', async () => {
    fetchMock.mockResolvedValue(answer(settings(status(true, true))))
    loadTelemetryConsent()
    loadTelemetryConsent()
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: true, usage: true, installId: null }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('resolves once the switches are known, so a sender can wait for them', async () => {
    fetchMock.mockResolvedValue(answer(settings(status(true, false))))
    await loadTelemetryConsent()
    expect(telemetryConsent()).toMatchObject({ errors: true, usage: false })
  })

  it('resolves when the settings can’t be read, the switches still unknown', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401, headers: { 'X-Kinopeer-Auth': 'sign-in' } }))
    await expect(loadTelemetryConsent()).resolves.toBeUndefined()
    expect(telemetryConsent()).toBeUndefined()
  })

  it('stays unknown when the settings can’t be read yet (Kinopeer’s sign-in), without a rejection left unhandled', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401, headers: { 'X-Kinopeer-Auth': 'sign-in' } }))
    loadTelemetryConsent()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(telemetryConsent()).toBeUndefined()
  })

  it('tells the senders the install ID the settings say, and a follower when only it changes (#642)', async () => {
    const seen: unknown[] = []
    followTelemetryConsent((consent) => seen.push(consent))
    await knowing(status(true, true, 'id-1'))
    await knowing(status(true, true, 'id-2'))
    expect(seen).toEqual([
      { errors: true, usage: true, installId: 'id-1' },
      { errors: true, usage: true, installId: 'id-2' },
    ])
  })

  it('names the same variables as the server', () => {
    expect(TELEMETRY_ENV_NAMES).toEqual(TELEMETRY_ENV)
  })
})

describe('forgetInstallId', () => {
  beforeEach(() => knowing(status(true, true, 'id-1')))

  it('asks the server for a new install ID, sending nothing until the settings asked after it say the new one (#642)', async () => {
    const responses = holdingRequests()
    const forgetting = forgetInstallId()
    expect(fetchMock.mock.calls[1][0]).toBe('/api/settings/telemetry/install-id')
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'DELETE' })
    // Nothing goes with the old ID once a reset has started.
    expect(telemetryConsent()).toMatchObject({ errors: false, usage: false })
    // It changes no switch, so Settings shows them as they were.
    expect(telemetryStatus()?.errors.on).toBe(true)
    expect(telemetryStatus()?.usage.on).toBe(true)
    responses[0](answer(settings(status(true, true, 'id-2'))))
    await forgetting
    expect(telemetryConsent()).toMatchObject({ errors: false, usage: false })
    expect(fetchMock.mock.calls[2][0]).toBe('/api/settings')
    responses[1](answer(settings(status(true, true, 'id-2'))))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: true, usage: true, installId: 'id-2' }))
  })

  it('learns which install ID the server keeps when its answer doesn’t come, as it may have made one', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    fetchMock.mockResolvedValueOnce(answer(settings(status(true, true, 'id-2'))))
    await expect(forgetInstallId()).rejects.toThrow()
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: true, usage: true, installId: 'id-2' }))
  })
})

describe('noticeTelemetry', () => {
  it('sends nothing until the install was told about telemetry, its switches on or not', async () => {
    await knowing(status(true, true, 'c0ffee00-0000-4000-8000-000000000000', false))
    expect(telemetryConsent()).toEqual({ errors: false, usage: false, installId: 'c0ffee00-0000-4000-8000-000000000000' })
    expect(telemetryStatus()).toMatchObject({ errors: { on: true }, usage: { on: true }, noticed: false })
  })

  it('shows the install told at once, and starts the senders once the settings asked after it say it', async () => {
    await knowing(status(true, false, null, false))
    const seen: unknown[] = []
    followTelemetryConsent((consent) => seen.push(consent))
    const responses = holdingRequests()
    const noticed = noticeTelemetry()
    expect(fetchMock.mock.calls[1][0]).toBe('/api/settings/telemetry/noticed')
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'PUT' })
    expect(telemetryStatus()).toMatchObject({ noticed: true, dismissed: false })
    expect(telemetryConsent()).toMatchObject({ errors: false, usage: false })
    responses[0](answer(settings(status(true, false, null, true))))
    await noticed
    // Its own answer may be from before another change: the settings are asked afresh.
    expect(telemetryConsent()).toMatchObject({ errors: false, usage: false })
    expect(fetchMock.mock.calls[2][0]).toBe('/api/settings')
    responses[1](answer(settings(status(true, false, null, true))))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: true, usage: false, installId: null }))
    expect(seen).toEqual([{ errors: true, usage: false, installId: null }])
  })

  it('keeps the install shown told for this visit when the server didn’t keep it, sending nothing, and asks no more', async () => {
    await knowing(status(true, true, null, false))
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    fetchMock.mockResolvedValueOnce(answer(settings(status(true, true, null, false))))
    await expect(noticeTelemetry()).rejects.toThrow()
    await flushed()
    expect(telemetryStatus()?.noticed).toBe(true)
    expect(telemetryConsent()).toMatchObject({ errors: false, usage: false })
    await noticeTelemetry()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('keeps the install shown told once kept, when the settings asked after it don’t answer', async () => {
    await knowing(status(true, true, null, false))
    fetchMock.mockResolvedValueOnce(answer(settings(status(true, true, null, true))))
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await noticeTelemetry()
    await flushed()
    expect(telemetryStatus()?.noticed).toBe(true)
    // Not taken from an answer after it, so the senders still wait.
    expect(telemetryConsent()).toMatchObject({ errors: false, usage: false })
  })

  it('leaves the install untold through a switch’s save, which tells nothing', async () => {
    await knowing(status(true, true, null, false))
    holdingRequests()
    void saveTelemetry({ errors: false })
    expect(telemetryStatus()).toMatchObject({ errors: { on: false }, noticed: false })
  })

  it('asks once a visit, though no settings are known yet, as Downloads opened again', async () => {
    fetchMock.mockResolvedValueOnce(answer(settings(status(true, true, null, true))))
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    await noticeTelemetry()
    await noticeTelemetry()
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/settings/telemetry/noticed')).toHaveLength(1)
  })

  it('asks nothing once the settings say the install was told', async () => {
    await knowing(status(true, true))
    await noticeTelemetry()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('dismissTelemetry (#679)', () => {
  it('shows Downloads’ line dismissed and the install told at once, and starts the senders once the settings asked after it say it', async () => {
    await knowing(status(true, true, null, false))
    const responses = holdingRequests()
    const dismissed = dismissTelemetry()
    expect(fetchMock.mock.calls[1][0]).toBe('/api/settings/telemetry/dismissed')
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'PUT' })
    expect(telemetryStatus()).toMatchObject({ noticed: true, dismissed: true })
    expect(telemetryConsent()).toMatchObject({ errors: false, usage: false })
    responses[0](answer(settings(status(true, true))))
    await dismissed
    expect(fetchMock.mock.calls[2][0]).toBe('/api/settings')
    responses[1](answer(settings(status(true, true))))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: true, usage: true, installId: null }))
  })

  it('dismisses the line of an install told already, leaving its senders sending throughout, so nothing queued is dropped', async () => {
    await knowing(status(true, true, null, true, false))
    const sending = telemetryConsent()
    expect(sending).toMatchObject({ errors: true, usage: true })
    const seen: unknown[] = []
    followTelemetryConsent((consent) => seen.push(consent))
    const responses = holdingRequests()
    const dismissed = dismissTelemetry()
    expect(fetchMock.mock.calls[1][0]).toBe('/api/settings/telemetry/dismissed')
    expect(telemetryStatus()?.dismissed).toBe(true)
    expect(telemetryConsent()).toBe(sending)
    responses[0](answer(settings(status(true, true))))
    await dismissed
    await flushed()
    expect(telemetryConsent()).toBe(sending)
    expect(seen).toEqual([])
  })

  it('dismisses the line once, though the line shown is still telling the install, as Got it right after Downloads opens', async () => {
    await knowing(status(true, true, null, false))
    holdingRequests()
    void noticeTelemetry()
    void dismissTelemetry()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/settings', '/api/settings/telemetry/noticed', '/api/settings/telemetry/dismissed'])
    expect(telemetryStatus()).toMatchObject({ noticed: true, dismissed: true })
  })

  it('keeps the line shown dismissed for this visit when the server didn’t keep it, and asks no more', async () => {
    await knowing(status(true, true, null, true, false))
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(dismissTelemetry()).rejects.toThrow()
    await flushed()
    expect(telemetryStatus()?.dismissed).toBe(true)
    await dismissTelemetry()
    // The settings and the one dismissal: the senders weren't held, so nothing asks the settings again.
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('asks once a visit, though no settings are known yet, as on the connect screen mounted again', async () => {
    fetchMock.mockResolvedValueOnce(answer(settings(status(true, true))))
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    await dismissTelemetry()
    await dismissTelemetry()
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/settings/telemetry/dismissed')).toHaveLength(1)
  })

  it('asks nothing once the settings say the line was dismissed', async () => {
    await knowing(status(true, true))
    await dismissTelemetry()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('saveTelemetry', () => {
  beforeEach(() => knowing(status(true, true)))

  it('stops the senders the moment a save starts, shows the switch at once, sends only it, and sends again once the settings asked after it answer', async () => {
    const responses = holdingRequests()
    const seen: unknown[] = []
    followTelemetryConsent((consent) => seen.push(consent))
    const saving = saveTelemetry({ errors: false })
    expect(telemetryConsent()).toEqual(OFF)
    expect(telemetryStatus()?.errors).toEqual({ on: false, source: null })
    expect(fetchMock.mock.calls[1][0]).toBe('/api/settings/telemetry')
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'PATCH', body: '{"errors":false}' })
    responses[0](answer(settings({ errors: { on: false, source: 'saved' }, usage: { on: true, source: 'saved' }, installId: null, noticed: true, dismissed: true })))
    await saving
    // Its own answer may be from before another save: the settings are asked afresh.
    expect(telemetryConsent()).toEqual(OFF)
    expect(telemetryStatus()?.errors.on).toBe(false)
    expect(fetchMock.mock.calls[2][0]).toBe('/api/settings')
    responses[1](answer(settings({ errors: { on: false, source: 'saved' }, usage: { on: true, source: 'saved' }, installId: null, noticed: true, dismissed: true })))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: false, usage: true, installId: null }))
    expect(telemetryStatus()?.errors).toEqual({ on: false, source: 'saved' })
    expect(seen).toEqual([OFF, { errors: false, usage: true, installId: null }])
  })

  it('holds only the switches a change gives a value', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    void saveTelemetry({ errors: false, usage: undefined })
    expect(telemetryStatus()?.usage).toEqual({ on: true, source: 'saved' })
  })

  it('starts sending a switch turned on only once the settings asked after its save say it', async () => {
    await knowing(status(false, true))
    const responses = holdingRequests()
    const saving = saveTelemetry({ errors: true })
    // Settings shows it on at once; the senders wait.
    expect(telemetryStatus()?.errors.on).toBe(true)
    expect(telemetryConsent()).toEqual(OFF)
    responses[0](answer(settings(status(true, true))))
    await saving
    expect(telemetryConsent()).toEqual(OFF)
    responses[1](answer(settings(status(true, true))))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: true, usage: true, installId: null }))
  })

  it('puts back a switch it failed to change, keeps the senders off until the settings asked after it answer, as it may have reached the server', async () => {
    const responses = holdingRequests()
    const saving = saveTelemetry({ usage: false })
    const errorsOff = saveTelemetry({ errors: false })
    responses[0](answer({ error: 'storage' }, 500))
    await expect(saving).rejects.toThrow()
    expect(telemetryStatus()?.usage.on).toBe(true)
    // Another save's switch, still on its way, stays as it sent it.
    expect(telemetryStatus()?.errors.on).toBe(false)
    expect(telemetryConsent()).toEqual(OFF)
    expect(fetchMock.mock.calls[3][0]).toBe('/api/settings')
    responses[1](answer(settings(status(false, true))))
    await errorsOff
    responses[3](answer(settings(status(false, true))))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: false, usage: true, installId: null }))
  })

  it('shows what the settings asked after a save say, which another device may have changed since', async () => {
    const responses = holdingRequests()
    const saving = saveTelemetry({ usage: false })
    responses[0](answer(settings(status(true, false))))
    await saving
    responses[1](answer(settings(status(true, true))))
    await vi.waitFor(() => expect(telemetryStatus()?.usage.on).toBe(true))
    expect(telemetryConsent()).toEqual({ errors: true, usage: true, installId: null })
  })

  it('keeps the senders off while the settings asked after a save don’t answer, until an answer asked later does', async () => {
    const responses = holdingRequests()
    const saving = saveTelemetry({ usage: false })
    responses[0](answer(settings(status(true, false))))
    await saving
    responses[1](answer({ error: 'unreachable' }, 502))
    await flushed()
    expect(telemetryConsent()).toEqual(OFF)
    const later = getServerSettings()
    responses[2](answer(settings(status(true, false))))
    await later
    expect(telemetryConsent()).toEqual({ errors: true, usage: false, installId: null })
  })

  it('learns why a switch it failed to change can’t be, such as the environment having set it meanwhile', async () => {
    fetchMock.mockResolvedValueOnce(answer({ error: 'env-telemetry' }, 409))
    fetchMock.mockResolvedValueOnce(answer(settings({ errors: { on: false, source: 'env' }, usage: { on: true, source: 'saved' }, installId: null, noticed: true, dismissed: true })))
    await expect(saveTelemetry({ errors: false })).rejects.toMatchObject({ code: 'env-telemetry' })
    await vi.waitFor(() => expect(telemetryStatus()?.errors).toEqual({ on: false, source: 'env' }))
  })

  it('takes no answer of the settings asked while a save was on its way, which may be from before it', async () => {
    const responses = holdingRequests()
    const saving = saveTelemetry({ errors: false })
    const asked = getServerSettings()
    responses[0](answer(settings(status(false, true))))
    await saving
    responses[1](answer(settings(status(true, true))))
    await asked
    expect(telemetryStatus()?.errors.on).toBe(false)
    expect(telemetryConsent()).toEqual(OFF)
    responses[2](answer(settings(status(false, true))))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: false, usage: true, installId: null }))
  })

  it('keeps an earlier save’s switch off while a later save answered first, its answers without the earlier one, until the settings asked after both say it', async () => {
    const responses = holdingRequests()
    const errorsOff = saveTelemetry({ errors: false })
    const usageOn = saveTelemetry({ usage: true })
    // The later save is answered first, written before the earlier one was, and so is the settings'
    // answer asked after it.
    responses[1](answer(settings(status(true, true))))
    await usageOn
    responses[2](answer(settings(status(true, true))))
    await flushed()
    expect(telemetryStatus()?.errors.on).toBe(false)
    expect(telemetryConsent()).toEqual(OFF)
    responses[0](answer(settings(status(false, true))))
    await errorsOff
    expect(telemetryConsent()).toEqual(OFF)
    responses[3](answer(settings(status(false, true))))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: false, usage: true, installId: null }))
  })

  it('keeps a later change of the same switch while it’s on its way, though an earlier save of it fails first', async () => {
    const responses = holdingRequests()
    const off = saveTelemetry({ usage: false })
    void saveTelemetry({ usage: true })
    void saveTelemetry({ usage: false })
    responses[0](answer({ error: 'storage' }, 500))
    await expect(off).rejects.toThrow()
    // The last change stands, not what the settings said before the first.
    expect(telemetryStatus()?.usage.on).toBe(false)
  })

  it('takes no switches from another save’s answer, which may be from before a telemetry save', async () => {
    const responses = holdingRequests()
    const downloads = saveDownloadDefaults({ sequential: true })
    const usageOff = saveTelemetry({ usage: false })
    responses[1](answer(settings(status(true, false))))
    await usageOff
    responses[2](answer(settings(status(true, false))))
    await vi.waitFor(() => expect(telemetryConsent()).toEqual({ errors: true, usage: false, installId: null }))
    // Written before the telemetry save was.
    responses[0](answer(settings(status(true, true))))
    await downloads
    expect(telemetryStatus()?.usage.on).toBe(false)
    expect(telemetryConsent()).toEqual({ errors: true, usage: false, installId: null })
  })
})
