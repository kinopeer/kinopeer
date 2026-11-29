import { afterEach, describe, expect, it } from 'vitest'
import {
  ACTIVITY_LIFETIME_MS,
  NotifyAppUnavailable,
  checkDevice,
  endActivity,
  isNotifyAppCredential,
  startActivity,
  updateActivity,
  type NotifyAppDevice,
} from './notifyApp.ts'
import { CLOSED_ADDRESS, NOTIFY_DEVICE, NOTIFY_TOKEN, closeServers, fakeNotifyApp, listen, settlesWithin, silentService } from './test/fakes.ts'

afterEach(closeServers)

const device: NotifyAppDevice = { id: NOTIFY_DEVICE, token: NOTIFY_TOKEN }
const content = { title: 'Dune (2021)', body: '2.4 MB/s', symbol: 'arrow.down.circle.fill', tint: '#2CC5CC', progress: 42 }

/** The fake with its next answer replaced. */
async function answering(status: number, body: unknown, headers?: Record<string, string>) {
  const notify = await fakeNotifyApp()
  notify.state.answers.push({ status, body, headers })
  return notify
}

describe('isNotifyAppCredential', () => {
  it.each([
    ['an ID as Notify! shows it', NOTIFY_DEVICE, true],
    ['a legacy ID of eight', 'ABC12345', true],
    ['a token', NOTIFY_TOKEN, true],
    ['one with a slash, which would steer the path', 'ABC/../x', false],
    ['one with a path after a whole ID', 'ABC12345/../x', false],
    ['one with an ampersand, which would add to the query', 'Ab3&new=1', false],
    ['one with a space', 'ABC 12345', false],
    ['an empty one', '', false],
    ['one of three', 'ABC', false],
    ['one of four', 'ABCD', true],
    ['one of 128', 'A'.repeat(128), true],
    ['one of 129', 'A'.repeat(129), false],
  ])('%s: %s', (_name, value, valid) => {
    expect(isNotifyAppCredential(value)).toBe(valid)
  })
})

describe('startActivity', () => {
  it('starts an activity of its own on the device, with the token in the query and the content as JSON', async () => {
    const notify = await fakeNotifyApp()
    const started = await startActivity(device, content, { base: notify.base })
    expect(started).toEqual({ activityId: 'LA000001', expiresAt: expect.any(Number) })
    expect(notify.seen).toEqual([{ method: 'POST', id: NOTIFY_DEVICE, query: { token: NOTIFY_TOKEN, new: '1' }, body: content }])
  })

  it('takes when Apple ends it from the answer, else eight hours from now', async () => {
    const notify = await answering(200, { success: true, activityId: 'LA7Q2ZKM', expiresAt: '2026-08-21T06:40:00.000Z' })
    expect(await startActivity(device, content, { base: notify.base })).toEqual({ activityId: 'LA7Q2ZKM', expiresAt: Date.parse('2026-08-21T06:40:00.000Z') })
    notify.state.answers.push({ status: 200, body: { success: true, activityId: 'LA7Q2ZKM' } })
    expect(await startActivity(device, content, { base: notify.base, now: () => 1000 })).toEqual({ activityId: 'LA7Q2ZKM', expiresAt: 1000 + ACTIVITY_LIFETIME_MS })
  })

  it('takes any ID it can send back in a path, not only the shape Notify!’s docs give, so a tile it started isn’t left behind', async () => {
    const notify = await answering(200, { success: true, activityId: 'LA7q2zkm', expiresAt: '2026-08-21T06:40:00.000Z' })
    expect(await startActivity(device, content, { base: notify.base })).toMatchObject({ activityId: 'LA7q2zkm' })
    notify.state.answers.push({ status: 200, body: { success: true, activityId: 'LA/../x' } })
    await expect(startActivity(device, content, { base: notify.base })).rejects.toBeInstanceOf(NotifyAppUnavailable)
  })

  it('answers `token` for a token or ID Notify! doesn’t know', async () => {
    const notify = await fakeNotifyApp()
    expect(await startActivity({ ...device, token: 'Zq7Rt1Vw4Xy8Bc2' }, content, { base: notify.base })).toBe('token')
  })

  it.each([
    [400, { error: 'Bad Request', message: 'Live Activities require an iPhone; this device is a web browser' }],
    [409, { error: 'Conflict', message: 'Live Activities are turned off for Notify on this device' }],
    [410, { error: 'Gone', message: 'The user dismissed this tile while its job was still running.' }],
    [502, { error: 'Bad Gateway', message: 'Apple rejected the Live Activity start', deliveryState: 'not-delivered' }],
  ])('answers `device` when Notify! answers %i: the device can’t show one now', async (status, body) => {
    const notify = await answering(status, body)
    expect(await startActivity(device, content, { base: notify.base })).toBe('device')
  })

  it('counts a start whose delivery Notify! doesn’t know as started, since the tile may yet appear', async () => {
    const notify = await answering(502, { error: 'Bad Gateway', message: 'Apple could not be reached', deliveryState: 'unknown', activityId: 'LA7Q2XKD' })
    expect(await startActivity(device, content, { base: notify.base, now: () => 0 })).toEqual({ activityId: 'LA7Q2XKD', expiresAt: ACTIVITY_LIFETIME_MS })
  })

  it.each([
    ['a 429', 429, { error: 'Too Many Requests', retryAfterSeconds: 1043 }, {}, true],
    ['a 502 Apple asked to wait for', 502, { error: 'Bad Gateway', deliveryState: 'not-delivered', retryAfterSeconds: 900 }, {}, true],
    ['a 502 that names no delivery, a gateway’s in front of Notify!', 502, { error: 'Bad Gateway' }, { 'Retry-After': '30' }, false],
    ['a 503 with Retry-After, Notify!’s own', 503, { error: 'Service Unavailable' }, { 'Retry-After': '30' }, false],
    ['a 500', 500, { error: 'Internal Server Error' }, {}, false],
  ])('says whether Apple holds the start back on the device, for %s', async (_name, status, body, headers, held) => {
    const notify = await answering(status, body, headers)
    const error = await startActivity(device, content, { base: notify.base }).catch((thrown: unknown) => thrown)
    expect((error as NotifyAppUnavailable).heldByApple).toBe(held)
  })

  it.each([
    ['a 429, from its body', 429, { error: 'Too Many Requests', retryAfterSeconds: 1043, unansweredStarts: 2 }, {}, 1_043_000],
    ['a 429, from Retry-After', 429, { error: 'Too Many Requests' }, { 'Retry-After': '60' }, 60_000],
    ['a 502 Apple asked to wait for', 502, { error: 'Bad Gateway', deliveryState: 'not-delivered', retryAfterSeconds: 900 }, {}, 900_000],
    ['a 503', 503, { error: 'Service Unavailable', message: 'Live Activities are temporarily disabled' }, {}, undefined],
    ['a 500', 500, { error: 'Internal Server Error' }, {}, undefined],
  ])('throws NotifyAppUnavailable for %s, with the wait it asked for', async (_name, status, body, headers, wait) => {
    const notify = await answering(status, body, headers)
    const error = await startActivity(device, content, { base: notify.base }).catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(NotifyAppUnavailable)
    expect((error as NotifyAppUnavailable).retryAfterMs).toBe(wait)
  })

  it.each([
    ['no activity’s ID', { success: true }],
    ['an ID that isn’t a string', { success: true, activityId: 12345678 }],
    ['no JSON object', null],
    ['a JSON string', 'LA7Q2ZKM'],
    ['a JSON list', ['LA7Q2ZKM']],
  ])('throws NotifyAppUnavailable for a 200 with %s, which it can’t follow', async (_name, body) => {
    const notify = await answering(200, body)
    await expect(startActivity(device, content, { base: notify.base })).rejects.toBeInstanceOf(NotifyAppUnavailable)
  })

  it('takes an end time only as a date written out, else eight hours from now', async () => {
    const notify = await answering(200, { success: true, activityId: 'LA7Q2ZKM', expiresAt: 2026 })
    expect(await startActivity(device, content, { base: notify.base, now: () => 0 })).toEqual({ activityId: 'LA7Q2ZKM', expiresAt: ACTIVITY_LIFETIME_MS })
  })

  it.each([
    ['a 502 that doesn’t say whether it was delivered', 502, { error: 'Bad Gateway' }],
    ['a 500 that says its delivery is unknown', 500, { error: 'Internal Server Error', deliveryState: 'unknown', activityId: 'LA7Q2XKD' }],
  ])('throws NotifyAppUnavailable for %s', async (_name, status, body) => {
    const notify = await answering(status, body)
    await expect(startActivity(device, content, { base: notify.base })).rejects.toBeInstanceOf(NotifyAppUnavailable)
  })

  it('throws NotifyAppUnavailable, saying nothing of the token, when nothing answers', async () => {
    const error = (await startActivity(device, content, { base: CLOSED_ADDRESS }).catch((thrown: unknown) => thrown)) as Error
    expect(error).toBeInstanceOf(NotifyAppUnavailable)
    expect(`${error.message} ${error.stack} ${String(error.cause)}`).not.toContain(NOTIFY_TOKEN)
  })

  it('gives up when its caller does, closing the request', async () => {
    const silent = await silentService()
    const controller = new AbortController()
    const starting = startActivity(device, content, { base: silent.base, signal: controller.signal })
    await silent.received
    controller.abort()
    await expect(starting).rejects.toBeInstanceOf(NotifyAppUnavailable)
    expect(await settlesWithin(silent.closed, 1000)).toBe(true)
  })

  it('follows no redirect, which would take the token in its query elsewhere', async () => {
    const elsewhere = await fakeNotifyApp()
    const redirecting = await listen((_request, response) => {
      response.statusCode = 302
      response.setHeader('Location', `${elsewhere.base}/live-activity/${NOTIFY_DEVICE}?token=${NOTIFY_TOKEN}&new=1`)
      response.end()
    })
    await expect(startActivity(device, content, { base: redirecting })).rejects.toBeInstanceOf(NotifyAppUnavailable)
    expect(elsewhere.seen).toEqual([])
  })

  it('gives up after its time limit', async () => {
    const silent = await silentService()
    await expect(startActivity(device, content, { base: silent.base, timeoutMs: 50 })).rejects.toBeInstanceOf(NotifyAppUnavailable)
  })

  it('sends nothing for an ID or token that isn’t one', async () => {
    const notify = await fakeNotifyApp()
    expect(await startActivity({ id: 'ABC/../x', token: NOTIFY_TOKEN }, content, { base: notify.base })).toBe('token')
    expect(await startActivity({ id: NOTIFY_DEVICE, token: 'a&new=1' }, content, { base: notify.base })).toBe('token')
    expect(notify.seen).toEqual([])
  })
})

describe('updateActivity', () => {
  it('sends what changed to the activity by its ID', async () => {
    const notify = await fakeNotifyApp()
    await startActivity(device, content, { base: notify.base })
    expect(await updateActivity(device, 'LA000001', { progress: 50 }, { base: notify.base })).toBe('updated')
    expect(notify.seen[1]).toEqual({ method: 'POST', id: 'LA000001', query: { token: NOTIFY_TOKEN }, body: { progress: 50 } })
    expect(notify.activities.get('LA000001')?.content).toMatchObject({ title: 'Dune (2021)', progress: 50 })
  })

  it('answers `gone` for one the user swiped away', async () => {
    const notify = await fakeNotifyApp()
    await startActivity(device, content, { base: notify.base })
    notify.dismiss('LA000001')
    expect(await updateActivity(device, 'LA000001', { progress: 50 }, { base: notify.base })).toBe('gone')
  })

  it.each([
    [403, 'token'],
    [400, 'device'],
    [409, 'device'],
  ] as const)('answers what Notify! refused for a %i', async (status, refused) => {
    const notify = await answering(status, { error: 'Refused' })
    expect(await updateActivity(device, 'LA000001', { progress: 50 }, { base: notify.base })).toBe(refused)
  })

  it('throws NotifyAppUnavailable for a 5xx', async () => {
    const notify = await answering(500, { error: 'Internal Server Error' })
    await expect(updateActivity(device, 'LA000001', { progress: 50 }, { base: notify.base })).rejects.toBeInstanceOf(NotifyAppUnavailable)
  })
})

describe('endActivity', () => {
  it('ends the activity with its last state and how long it stays', async () => {
    const notify = await fakeNotifyApp()
    await startActivity(device, content, { base: notify.base })
    expect(await endActivity(device, 'LA000001', { progress: 100 }, 1800, { base: notify.base })).toBe('ended')
    expect(notify.seen[1]).toEqual({ method: 'DELETE', id: 'LA000001', query: { token: NOTIFY_TOKEN }, body: { progress: 100, keepFor: 1800 } })
    expect(notify.activities.get('LA000001')?.state).toBe('ended')
  })

  it('answers `ended` for one already ended or swiped away', async () => {
    const notify = await answering(410, { error: 'Gone' })
    expect(await endActivity(device, 'LA000001', {}, 0, { base: notify.base })).toBe('ended')
  })

  it.each([
    [403, 'token'],
    [400, 'device'],
    [409, 'device'],
  ] as const)('answers what Notify! refused for a %i', async (status, refused) => {
    const notify = await answering(status, { error: 'Refused' })
    expect(await endActivity(device, 'LA000001', {}, 0, { base: notify.base })).toBe(refused)
  })

  it('throws NotifyAppUnavailable for a 5xx', async () => {
    const notify = await answering(502, { error: 'Bad Gateway' })
    await expect(endActivity(device, 'LA000001', {}, 0, { base: notify.base })).rejects.toBeInstanceOf(NotifyAppUnavailable)
  })
})

describe('checkDevice', () => {
  it('reads the device’s activities, which only its token may', async () => {
    const notify = await fakeNotifyApp()
    expect(await checkDevice(device, { base: notify.base })).toBe('ok')
    expect(notify.seen).toEqual([{ method: 'GET', id: NOTIFY_DEVICE, query: { token: NOTIFY_TOKEN }, body: {} }])
    expect(await checkDevice({ ...device, token: 'Zq7Rt1Vw4Xy8Bc2' }, { base: notify.base })).toBe('token')
  })

  it('throws NotifyAppUnavailable when Notify! can’t answer', async () => {
    const notify = await fakeNotifyApp()
    notify.state.down = true
    await expect(checkDevice(device, { base: notify.base })).rejects.toBeInstanceOf(NotifyAppUnavailable)
  })
})
