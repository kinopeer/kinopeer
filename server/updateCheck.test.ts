import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { LATEST_RELEASE_URL, UPDATE_CHECK_EVERY_MS } from '../src/logic/releaseVersion.ts'
import {
  UPDATE_CHECK_TICK_MS,
  UPDATE_CHECK_TIMEOUT_MS,
  UPDATE_CHECK_USER_AGENT,
  updateCheck,
  updateCheckEnv,
  updateCheckSwitch,
  updateInstall,
  updateStatus,
} from './updateCheck.ts'

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
})

/** A GitHub that never answers, as `fetch` gives up: rejecting with the signal's reason once it aborts. */
const unanswered: Answer = (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)))

const release = (tag: string) => new Response(JSON.stringify({ tag_name: tag, name: 'Kinopeer', body: 'Notes' }), { status: 200, headers: { 'Content-Type': 'application/json' } })

type Answer = (signal: AbortSignal) => Response | Promise<Response>

function setup(answers: Answer[], { allowed = true, current = '1.4.0' } = {}) {
  let on = allowed
  let calls = 0
  const fetcher = vi.fn<typeof fetch>(async (_, init) => {
    const answer = answers[Math.min(calls, answers.length - 1)]
    calls += 1
    return answer(init!.signal!)
  })
  const check = updateCheck({ current, allowed: () => on, fetch: fetcher })
  const stop = check.start()
  onTestFinished(stop)
  return { check, fetcher, stop, allow: (next: boolean) => (on = next) }
}

describe('updateCheck', () => {
  it('asks GitHub for the latest release as the jobs start, as Kinopeer without its version, and says the newer one', async () => {
    const { check, fetcher } = setup([() => release('v1.5.0')])
    expect(check.available()).toBeNull()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetcher).toHaveBeenCalledTimes(1)
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe(LATEST_RELEASE_URL)
    const headers = new Headers(init?.headers)
    expect(headers.get('User-Agent')).toBe(UPDATE_CHECK_USER_AGENT)
    expect(UPDATE_CHECK_USER_AGENT).toBe('Kinopeer')
    expect(headers.get('Accept')).toBe('application/vnd.github+json')
    expect(check.available()).toBe('1.5.0')
  })

  it('says none for a release that isn’t newer', async () => {
    const { check } = setup([() => release('v1.4.0')])
    await vi.advanceTimersByTimeAsync(0)
    expect(check.available()).toBeNull()
  })

  it('asks again only a day after a check that answered, at the hourly tick, and follows what it says', async () => {
    const { check, fetcher } = setup([() => release('v1.5.0'), () => release('v1.6.0')])
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_EVERY_MS - 1)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TICK_MS)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(check.available()).toBe('1.6.0')
  })

  it.each([
    ['no answer', () => Promise.reject(new TypeError('fetch failed')), 'GitHub not reached'],
    ['a rate limit', () => new Response('{"message":"API rate limit exceeded"}', { status: 403 }), 'GitHub answered 403'],
    ['an answer other than 200', () => new Response('', { status: 404 }), 'GitHub answered 404'],
    ['an answer that isn’t JSON', () => new Response('<html>', { status: 200 }), "GitHub's answer names no release"],
    ['a tag that isn’t a release’s', () => release('nightly'), "GitHub's answer names no release"],
  ])('changes nothing shown after %s, and tries again at the next tick, saying why', async (_, failure, why) => {
    const { check, fetcher } = setup([() => release('v1.5.0'), failure, () => release('v1.6.0')])
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_EVERY_MS)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(check.available()).toBe('1.5.0')
    expect(console.warn).toHaveBeenCalledWith(`[kinopeer] the update check failed (${why}); it tries again within the hour`)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TICK_MS)
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(check.available()).toBe('1.6.0')
  })

  it('logs a failure without GitHub’s text', async () => {
    setup([() => new Response('{"message":"secret text"}', { status: 403 })])
    await vi.advanceTimersByTimeAsync(0)
    expect(console.warn).toHaveBeenCalledWith('[kinopeer] the update check failed (GitHub answered 403); it tries again within the hour')
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('secret')
  })

  it('asks nothing while the switch is off, and asks at the next tick once it’s on', async () => {
    const { check, fetcher, allow } = setup([() => release('v1.5.0')], { allowed: false })
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TICK_MS * 3)
    expect(fetcher).not.toHaveBeenCalled()
    allow(true)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TICK_MS)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(check.available()).toBe('1.5.0')
  })

  it('starts no second request while one is on its way', async () => {
    let answer: (response: Response) => void = () => {}
    const { fetcher } = setup([() => new Promise<Response>((resolve) => (answer = resolve))])
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TICK_MS * 2)
    expect(fetcher).toHaveBeenCalledTimes(1)
    answer(release('v1.5.0'))
  })

  it('gives up a request GitHub doesn’t answer in time, and asks again at the next tick', async () => {
    const { check, fetcher } = setup([unanswered, () => release('v1.5.0')])
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TIMEOUT_MS - 1)
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(console.warn).toHaveBeenCalledWith('[kinopeer] the update check failed (GitHub not reached); it tries again within the hour')
    // To the next tick, an hour from the start.
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TICK_MS - UPDATE_CHECK_TIMEOUT_MS)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(check.available()).toBe('1.5.0')
    // The answered request's timer went with it: only the ticks' is left.
    expect(vi.getTimerCount()).toBe(1)
  })

  it('says GitHub wasn’t reached when its answer’s body doesn’t come in time', async () => {
    // As fetch does, the body errors with the signal's reason once it aborts.
    const stalled: Answer = (signal) =>
      new Response(new ReadableStream({ start: (body) => signal.addEventListener('abort', () => body.error(signal.reason)) }), { status: 200 })
    setup([stalled])
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TIMEOUT_MS)
    expect(console.warn).toHaveBeenCalledWith('[kinopeer] the update check failed (GitHub not reached); it tries again within the hour')
  })

  it('logs nothing for a request given up as it stops', async () => {
    const { stop } = setup([unanswered])
    await vi.advanceTimersByTimeAsync(0)
    stop()
    await vi.advanceTimersByTimeAsync(0)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('gives up a request on its way when stopped, keeping nothing it answers after, and asks no more', async () => {
    let answer: (response: Response) => void = () => {}
    const { check, fetcher, stop } = setup([() => new Promise<Response>((resolve) => (answer = resolve))])
    await vi.advanceTimersByTimeAsync(0)
    const signal = fetcher.mock.calls[0][1]?.signal
    stop()
    expect(signal?.aborted).toBe(true)
    answer(release('v1.5.0'))
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_EVERY_MS * 2)
    expect(check.available()).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(console.warn).not.toHaveBeenCalled()
  })
})

describe('updateInstall', () => {
  it.each([
    [{}, 'docker'],
    [{ KINOPEER_INSTALL: '' }, 'docker'],
    [{ KINOPEER_INSTALL: 'compose' }, 'compose'],
  ])('checks for %j as %s', (env, install) => {
    expect(updateInstall(env, '1.4.0')).toBe(install)
  })

  it.each(['umbrel', 'truenas', 'unraid', 'something'])('doesn’t check where the platform offers updates: %s', (value) => {
    expect(updateInstall({ KINOPEER_INSTALL: value }, '1.4.0')).toBeUndefined()
  })

  it('doesn’t check in an edge build, nor for a version that is no release', () => {
    expect(updateInstall({ KINOPEER_COMMIT: 'abc1234' }, '1.4.0')).toBeUndefined()
    expect(updateInstall({ KINOPEER_COMMIT: ' ' }, '1.4.0')).toBe('docker')
    expect(updateInstall({}, '1.4.0-rc.1')).toBeUndefined()
  })
})

describe('the switch', () => {
  it('reads the environment’s, else the one saved, else on', () => {
    expect(updateCheckSwitch(undefined, undefined)).toEqual({ on: true, source: null })
    expect(updateCheckSwitch('no', undefined)).toEqual({ on: true, source: null })
    expect(updateCheckSwitch(false, undefined)).toEqual({ on: false, source: 'saved' })
    expect(updateCheckSwitch(false, true)).toEqual({ on: true, source: 'env' })
    expect(updateCheckSwitch(true, false)).toEqual({ on: false, source: 'env' })
  })

  it('reads KINOPEER_UPDATE_CHECK as on or off, and refuses anything else', () => {
    expect(updateCheckEnv({})).toBeUndefined()
    expect(updateCheckEnv({ KINOPEER_UPDATE_CHECK: ' ' })).toBeUndefined()
    expect(updateCheckEnv({ KINOPEER_UPDATE_CHECK: ' OFF ' })).toBe(false)
    expect(updateCheckEnv({ KINOPEER_UPDATE_CHECK: 'on' })).toBe(true)
    expect(() => updateCheckEnv({ KINOPEER_UPDATE_CHECK: 'no' })).toThrow('KINOPEER_UPDATE_CHECK must be "on" or "off", not "no"')
  })

  it('shows what was found only while it’s on', () => {
    const config = { install: 'docker' as const, env: undefined, available: () => '1.5.0' }
    expect(updateStatus(undefined, config)).toEqual({ check: { on: true, source: null }, install: 'docker', available: '1.5.0' })
    expect(updateStatus(false, config)).toEqual({ check: { on: false, source: 'saved' }, install: 'docker', available: null })
  })
})
