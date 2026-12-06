import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { setSignInNeed } from '../auth'
import { SignInRequiredError } from '../fetchKinopeer'
import { SHOWN_HEARTBEAT_PATH } from '../../logic/heartbeat'
import type { ShownEvent } from '../../logic/usageCapture'
import { HeartbeatUnavailableError, getShownHeartbeat } from './shownHeartbeat'

const SHOWN: ShownEvent = {
  event: { event: 'heartbeat', distinct_id: '6f1c1c0e-2b1a-4c55-9a43-0d3a3f0b9e11', timestamp: '2026-12-06T10:00:00.000Z', properties: { install_method: 'docker' } },
  sentAt: '2026-12-06T10:00:05.000Z',
}

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

describe('getShownHeartbeat', () => {
  it('reads what the server says it sent or would send', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(SHOWN))
    expect(await getShownHeartbeat()).toEqual(SHOWN)
    expect(String(fetchMock.mock.calls[0][0])).toBe(SHOWN_HEARTBEAT_PATH)
  })

  it('is nothing where the server sends none (a checkout, no project key)', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(null))
    expect(await getShownHeartbeat()).toBeUndefined()
  })

  it.each([
    ['a failure', () => Response.json({ error: 'unknown' }, { status: 500 })],
    ['an answer that is no JSON (the app answered for a server without the route)', () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })],
    ['a body labelled JSON that does not parse', () => new Response('{"event":', { headers: { 'content-type': 'application/json' } })],
  ])('says Kinopeer did not answer with it on %s', async (_, answer) => {
    fetchMock.mockResolvedValueOnce(answer())
    await expect(getShownHeartbeat()).rejects.toBeInstanceOf(HeartbeatUnavailableError)
  })

  it('says Kinopeer did not answer when nothing answered', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(getShownHeartbeat()).rejects.toBeInstanceOf(HeartbeatUnavailableError)
  })

  it("passes Kinopeer's sign-in on, so the app asks for it, rather than saying Kinopeer did not answer", async () => {
    onTestFinished(() => setSignInNeed(null))
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'sign-in' }, { status: 401, headers: { 'x-kinopeer-auth': 'sign-in' } }))
    await expect(getShownHeartbeat()).rejects.toEqual(new SignInRequiredError('sign-in'))
  })

  it('gives up as the sheet closes, rather than saying Kinopeer did not answer', async () => {
    const controller = new AbortController()
    fetchMock.mockImplementationOnce((_, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))))
    const loading = getShownHeartbeat(controller.signal)
    controller.abort()
    await expect(loading).rejects.toHaveProperty('name', 'AbortError')
  })
})
