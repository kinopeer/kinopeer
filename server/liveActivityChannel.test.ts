import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ACTIVITY_SYMBOL,
  ACTIVITY_TINT,
  ACTIVITY_UPDATE_MS,
  DEVICE_RETRY_MS,
  FINISHED_KEEP_S,
  MAX_ACTIVITIES,
  RENEW_BEFORE_MS,
  START_RETRY_MS,
  UPDATE_SLACK_MS,
  activityContent,
  etaText,
  liveActivityChannel,
  showsActivity,
  speedText,
} from './liveActivityChannel.ts'
import { NOTIFY_TAG, type NotifyTorrent } from './notifier.ts'
import { ACTIVITY_LIFETIME_MS, NotifyAppUnavailable, type NotifyAppClient } from './notifyApp.ts'
import { SettingsStore, type StoredLiveActivity } from './settings.ts'
import { NOTIFY_DEVICE, NOTIFY_TOKEN } from './test/fakes.ts'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kinopeer-live-activity-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const saved: StoredLiveActivity = { device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en' }
const device = { id: NOTIFY_DEVICE, token: NOTIFY_TOKEN }

const downloading = (hash: string, overrides: Partial<NotifyTorrent> = {}): NotifyTorrent => ({
  hash,
  name: `Dune.2021.2160p.WEB-DL-GRP${hash}`,
  tags: NOTIFY_TAG,
  progress: 0.42,
  state: 'downloading',
  dlspeed: 2_400_000,
  eta: 720,
  ...overrides,
})

type Start = NotifyAppClient['start']
type Update = NotifyAppClient['update']
type End = NotifyAppClient['end']

/** A channel over a fake client whose calls answer what the test queues, and a clock the test moves. */
async function setUp(stored: StoredLiveActivity | null = saved, title = async (): Promise<string | undefined> => 'Dune (2021)') {
  const store = new SettingsStore(dir)
  if (stored) await store.update({ liveActivity: stored })
  let clock = 0
  let next = 0
  const starts: Awaited<ReturnType<Start> | Error>[] = []
  const updates: Awaited<ReturnType<Update> | Error>[] = []
  const ends: Awaited<ReturnType<End> | Error>[] = []
  const answer = <T>(queue: (T | Error)[], fallback: () => T): T => {
    const queued = queue.shift()
    if (queued instanceof Error) throw queued
    return queued ?? fallback()
  }
  const client = {
    start: vi.fn<Start>(async () => answer(starts, () => ({ activityId: `LA00000${++next}`, expiresAt: clock + ACTIVITY_LIFETIME_MS }))),
    update: vi.fn<Update>(async () => answer(updates, () => 'updated' as const)),
    end: vi.fn<End>(async () => answer(ends, () => 'ended' as const)),
  }
  const log = vi.fn()
  const titleOf = vi.fn(title)
  const channel = liveActivityChannel({ store, title: titleOf, client, now: () => clock, log })
  return { store, client, channel, starts, updates, ends, log, titleOf, advance: (ms: number) => (clock += ms) }
}

describe('speedText and etaText', () => {
  it('write a speed as the app does, in the language asked', () => {
    expect(speedText('en', 2_400_000)).toBe('2.4\u00a0MB/s')
    expect(speedText('ru', 2_400_000)).toBe('2,4\u00a0МБ/с')
    expect(speedText('en', 850)).toBe('850\u00a0B/s')
    expect(speedText('en', 1_234_000_000)).toBe('1.23\u00a0GB/s')
  })

  it('takes the next unit at a thousand, with no fraction from a hundred on and two under ten from GB, and stops at TB', () => {
    expect(speedText('en', 999)).toBe('999\u00a0B/s')
    expect(speedText('en', 1000)).toBe('1.0\u00a0KB/s')
    expect(speedText('en', 100_000)).toBe('100\u00a0KB/s')
    expect(speedText('en', 99_900)).toBe('99.9\u00a0KB/s')
    expect(speedText('en', 10_000_000)).toBe('10.0\u00a0MB/s')
    expect(speedText('en', 10_000_000_000)).toBe('10.0\u00a0GB/s')
    expect(speedText('en', 2_000_000_000_000_000)).toBe('2,000\u00a0TB/s')
  })

  it('write the time left as the app does, nothing when qBittorrent can’t tell', () => {
    expect(etaText('en', 720)).toBe('12 min')
    expect(etaText('ru', 3900)).toBe('1 ч 5 мин')
    expect(etaText('en', 2 * 86_400 + 3 * 3600)).toBe('2d 3h')
    expect(etaText('en', 8_640_000)).toBeUndefined()
    expect(etaText('en', 0)).toBeUndefined()
    // Under half a minute left still reads as a minute, never "0 min".
    expect(etaText('en', 10)).toBe('1 min')
  })

  it('takes hours from 60 minutes and days from 24 hours', () => {
    expect(etaText('en', 59 * 60)).toBe('59 min')
    expect(etaText('en', 3600)).toBe('1h 0m')
    expect(etaText('en', 23 * 3600 + 59 * 60)).toBe('23h 59m')
    expect(etaText('en', 86_400)).toBe('1d 0h')
  })
})

describe('activityContent', () => {
  it('shows the progress in whole percent, rounded down, and the speed and time left', () => {
    expect(activityContent(downloading('a', { progress: 0.999 }), 'en')).toEqual({ progress: 99, body: '2.4\u00a0MB/s · 12 min left' })
    expect(activityContent(downloading('a'), 'ru')).toEqual({ progress: 42, body: '2,4\u00a0МБ/с · осталось 12 мин' })
  })

  it('shows the speed alone when qBittorrent can’t tell the time left', () => {
    expect(activityContent(downloading('a', { state: 'stalledDL', dlspeed: 0, eta: 8_640_000 }), 'en').body).toBe('0\u00a0B/s')
  })

  it.each([
    ['queuedDL', 'Queued'],
    ['checkingDL', 'Checking'],
    ['checkingUP', 'Checking'],
    ['checkingResumeData', 'Checking'],
    ['moving', 'Checking'],
  ])('says why a download in %s isn’t moving', (state, body) => {
    expect(activityContent(downloading('a', { state }), 'en').body).toBe(body)
  })
})

describe('showsActivity', () => {
  it.each([
    ['downloading', 'downloading', 0.4, true],
    ['stalled', 'stalledDL', 0.4, true],
    ['getting metadata', 'metaDL', 0, true],
    ['queued', 'queuedDL', 0, true],
    ['checking', 'checkingDL', 0.4, true],
    ['checking once complete', 'checkingUP', 1, true],
    ['paused', 'pausedDL', 0.4, false],
    ['stopped', 'stoppedDL', 0.4, false],
    ['failed', 'error', 0.4, false],
    ['missing its files', 'missingFiles', 0.4, false],
    ['in a state qBittorrent can’t tell', 'unknown', 0.4, false],
    ['finished', 'stalledUP', 1, false],
  ])('%s: %s', (_name, state, progress, shows) => {
    expect(showsActivity({ state, progress })).toBe(shows)
  })
})

describe('liveActivityChannel', () => {
  it('is ready while a device is saved', async () => {
    const { channel, store } = await setUp(null)
    expect(channel.ready()).toBe(false)
    await store.update({ liveActivity: saved })
    expect(channel.ready()).toBe(true)
  })

  it('starts an activity for a running download, named by its title, in the saved language', async () => {
    const { channel, client, titleOf } = await setUp({ ...saved, language: 'ru' })
    await channel.observe!([downloading('a')])
    expect(titleOf).toHaveBeenCalledWith(expect.objectContaining({ hash: 'a' }), 'ru')
    expect(client.start).toHaveBeenCalledWith(
      device,
      { title: 'Dune (2021)', symbol: ACTIVITY_SYMBOL, tint: ACTIVITY_TINT, progress: 42, body: '2,4\u00a0МБ/с · осталось 12 мин' },
      {},
    )
  })

  it('names it by the release when the title isn’t known, at most 120 characters', async () => {
    const { channel, client } = await setUp(saved, async () => undefined)
    const long = downloading('a', { name: 'x'.repeat(200) })
    await channel.observe!([downloading('b'), long])
    expect(client.start.mock.calls.map(([, content]) => content.title)).toEqual(['Dune.2021.2160p.WEB-DL-GRPb', 'x'.repeat(120)])
  })

  it('updates it at most once a minute, and only when what it shows changed', async () => {
    const { channel, client, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(30_000)
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(client.update).not.toHaveBeenCalled()
    advance(ACTIVITY_UPDATE_MS - 30_000)
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(client.update).toHaveBeenCalledWith(device, 'LA000001', { progress: 50, body: '2.4\u00a0MB/s · 12 min left' }, {})
    advance(ACTIVITY_UPDATE_MS)
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(client.update).toHaveBeenCalledTimes(1)
    expect(client.start).toHaveBeenCalledTimes(1)
  })

  it('counts a minute with a pass’s worth of slack, as the passes it counts between start when qBittorrent answers', async () => {
    const { channel, client, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_UPDATE_MS - UPDATE_SLACK_MS - 1)
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(client.update).not.toHaveBeenCalled()
    advance(1)
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(client.update).toHaveBeenCalledTimes(1)
  })

  it('counts a minute from the start of the pass that hands it the downloads, not from when its turn came', async () => {
    const { channel, client, advance } = await setUp()
    // The first pass's finished ones took 14 s to send before it was the channel's turn.
    advance(14_000)
    await channel.observe!([downloading('a')], 0)
    advance(ACTIVITY_UPDATE_MS - 14_000)
    await channel.observe!([downloading('a', { progress: 0.5 })], ACTIVITY_UPDATE_MS)
    expect(client.update).toHaveBeenCalledTimes(1)
  })

  it('sends a change again on the next pass when Notify! didn’t take it', async () => {
    const { channel, client, updates, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_UPDATE_MS)
    updates.push(new NotifyAppUnavailable())
    await channel.observe!([downloading('a', { progress: 0.5 })])
    advance(30_000)
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(client.update).toHaveBeenCalledTimes(2)
  })

  it('starts five at most, and the next once a place frees', async () => {
    const { channel, client } = await setUp()
    const torrents = Array.from({ length: MAX_ACTIVITIES + 1 }, (_, index) => downloading(String(index)))
    await channel.observe!(torrents)
    expect(client.start).toHaveBeenCalledTimes(MAX_ACTIVITIES)
    await channel.observe!(torrents.slice(1))
    expect(client.end).toHaveBeenCalledWith(device, 'LA000001', {}, 0, {})
    expect(client.start).toHaveBeenCalledTimes(MAX_ACTIVITIES + 1)
    expect(client.start.mock.calls.at(-1)?.[1].title).toBe('Dune (2021)')
  })

  it.each([
    ['is paused', [downloading('a', { state: 'stoppedDL' })]],
    ['fails', [downloading('a', { state: 'error' })]],
    ['loses its tag or is deleted', []],
  ])('ends the activity at once when the download %s', async (_name, torrents) => {
    const { channel, client } = await setUp()
    await channel.observe!([downloading('a')])
    await channel.observe!(torrents)
    expect(client.end).toHaveBeenCalledWith(device, 'LA000001', {}, 0, {})
  })

  it('starts it again when a paused download runs again', async () => {
    const { channel, client } = await setUp()
    await channel.observe!([downloading('a')])
    await channel.observe!([downloading('a', { state: 'pausedDL' })])
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(2)
  })

  it('ends a finished download’s activity showing it finished, for FINISHED_KEEP_S', async () => {
    const { channel, client } = await setUp({ ...saved, language: 'ru' })
    await channel.observe!([downloading('a')])
    const finished = downloading('a', { progress: 1, state: 'stalledUP' })
    // The notifier sees it before it sends it: the activity is `send`'s to end.
    await channel.observe!([finished])
    expect(client.end).not.toHaveBeenCalled()
    expect(await channel.send(finished)).toBe('sent')
    expect(client.end).toHaveBeenCalledWith(device, 'LA000001', { progress: 100, body: 'Загрузка завершена' }, FINISHED_KEEP_S, {})
  })

  it('has nothing to send for a finished download it showed no activity for', async () => {
    const { channel, client } = await setUp()
    expect(await channel.send(downloading('a', { progress: 1, state: 'uploading' }))).toBe('sent')
    expect(client.end).not.toHaveBeenCalled()
  })

  it('throws when Notify! doesn’t answer the end, so the notifier sends it again', async () => {
    const { channel, client, ends } = await setUp()
    await channel.observe!([downloading('a')])
    const finished = downloading('a', { progress: 1, state: 'uploading' })
    ends.push(new NotifyAppUnavailable())
    await expect(channel.send(finished)).rejects.toBeInstanceOf(NotifyAppUnavailable)
    expect(await channel.send(finished)).toBe('sent')
    expect(client.end).toHaveBeenCalledTimes(2)
  })

  it('doesn’t start one the user swiped away again while the download keeps its tag', async () => {
    const { channel, client, updates, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_UPDATE_MS)
    updates.push('gone')
    await channel.observe!([downloading('a', { progress: 0.5 })])
    advance(ACTIVITY_UPDATE_MS)
    await channel.observe!([downloading('a', { progress: 0.6 })])
    expect(client.start).toHaveBeenCalledTimes(1)
    // The switch turned off and on again: a fresh one.
    await channel.observe!([])
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(2)
  })

  it('replaces an activity near Apple’s 8 hours with a fresh one', async () => {
    const { channel, client, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_LIFETIME_MS - RENEW_BEFORE_MS - 1)
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(1)
    advance(1)
    await channel.observe!([downloading('a')])
    expect(client.end).toHaveBeenCalledWith(device, 'LA000001', {}, 0, {})
    expect(client.start).toHaveBeenCalledTimes(2)
  })

  it('ends the activity it replaces once, when its replacement doesn’t start', async () => {
    const { channel, client, starts, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_LIFETIME_MS - RENEW_BEFORE_MS)
    starts.push(new NotifyAppUnavailable())
    await channel.observe!([downloading('a')])
    expect(client.end).toHaveBeenCalledTimes(1)
    await channel.observe!([])
    expect(client.end).toHaveBeenCalledTimes(1)
  })

  it('keeps the title it started with, asking for it once', async () => {
    const { channel, titleOf, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_LIFETIME_MS)
    await channel.observe!([downloading('a')])
    expect(titleOf).toHaveBeenCalledTimes(1)
  })

  it('keeps a refused token, sending nothing more until the device is saved again', async () => {
    const { channel, client, store, starts } = await setUp()
    starts.push('token')
    await channel.observe!([downloading('a'), downloading('b')])
    expect(client.start).toHaveBeenCalledTimes(1)
    expect(store.current.liveActivity?.refused).toBe('token')
    await channel.observe!([downloading('a'), downloading('b')])
    expect(client.start).toHaveBeenCalledTimes(1)
    await store.update({ liveActivity: saved })
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(2)
  })

  it('keeps a device refused on an update, ending that activity and starting a fresh one after DEVICE_RETRY_MS rather than leaving the download without', async () => {
    const { channel, client, store, updates, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_UPDATE_MS)
    updates.push('device')
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(store.current.liveActivity?.refused).toBe('device')
    // A 400 for its content leaves the tile showing, and counting among Notify!'s five.
    expect(client.end).toHaveBeenCalledWith(device, 'LA000001', {}, 0, {})
    advance(DEVICE_RETRY_MS - 1)
    await channel.observe!([downloading('a', { progress: 0.6 })])
    expect(client.start).toHaveBeenCalledTimes(1)
    expect(client.update).toHaveBeenCalledTimes(1)
    advance(1)
    await channel.observe!([downloading('a', { progress: 0.6 })])
    expect(client.start).toHaveBeenCalledTimes(2)
  })

  it('keeps a token refused on an update too', async () => {
    const { channel, store, updates, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_UPDATE_MS)
    updates.push('token')
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(store.current.liveActivity?.refused).toBe('token')
  })

  it('keeps a refused device, and tries again after DEVICE_RETRY_MS, clearing it once one starts', async () => {
    const { channel, client, store, starts, advance } = await setUp()
    starts.push('device')
    await channel.observe!([downloading('a'), downloading('b')])
    expect(client.start).toHaveBeenCalledTimes(1)
    expect(store.current.liveActivity?.refused).toBe('device')
    advance(DEVICE_RETRY_MS - 1)
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(1)
    advance(1)
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(2)
    expect(store.current.liveActivity?.refused).toBeUndefined()
  })

  it.each([
    ['the wait Notify! asked for', new NotifyAppUnavailable(30 * 60_000), 30 * 60_000],
    ['START_RETRY_MS when it said none', new NotifyAppUnavailable(), START_RETRY_MS],
  ])('starts nothing for %s after a start it didn’t take', async (_name, error, wait) => {
    const { channel, client, starts, advance } = await setUp()
    starts.push(error)
    await channel.observe!([downloading('a'), downloading('b')])
    expect(client.start).toHaveBeenCalledTimes(1)
    advance(wait - 1)
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(1)
    advance(1)
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(2)
  })

  it('doesn’t keep a refusal for a device saved since it was sent', async () => {
    const { channel, client, store } = await setUp()
    // Saved while the start is on its way: the refusal was for the old one.
    client.start.mockImplementationOnce(async () => {
      await store.update({ liveActivity: { ...saved, token: 'Zq7Rt1Vw4Xy8Bc2' } })
      return 'token'
    })
    await channel.observe!([downloading('a')])
    expect(store.current.liveActivity).toEqual({ ...saved, token: 'Zq7Rt1Vw4Xy8Bc2' })
  })

  it('ends an activity started on a device no longer saved, and the one that started as it was replaced', async () => {
    const { channel, client, store } = await setUp()
    await channel.observe!([downloading('a')])
    const other = { ...saved, device: 'IOZYXWVUT9876543' }
    await store.update({ liveActivity: other })
    await channel.observe!([downloading('a')])
    expect(client.end).toHaveBeenCalledWith(device, 'LA000001', {}, 0, {})
    expect(client.start).toHaveBeenLastCalledWith({ id: other.device, token: NOTIFY_TOKEN }, expect.anything(), {})

    client.start.mockImplementationOnce(async () => {
      await store.update({ liveActivity: saved })
      return { activityId: 'LA000009', expiresAt: ACTIVITY_LIFETIME_MS }
    })
    await channel.endAll()
    await channel.observe!([downloading('b')])
    expect(client.end).toHaveBeenLastCalledWith({ id: other.device, token: NOTIFY_TOKEN }, 'LA000009', {}, 0, {})
  })

  it('ends an activity started with a token no longer saved for the same device', async () => {
    const { channel, client, store } = await setUp()
    await channel.observe!([downloading('a')])
    await store.update({ liveActivity: { ...saved, token: 'Zq7Rt1Vw4Xy8Bc2' } })
    await channel.observe!([downloading('a')])
    expect(client.end).toHaveBeenCalledWith(device, 'LA000001', {}, 0, {})
  })

  it('lifts a start’s wait with endAll, so a device saved next starts at once', async () => {
    const { channel, client, starts } = await setUp()
    starts.push('device')
    await channel.observe!([downloading('a')])
    await channel.endAll()
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(2)
  })

  it('ends every activity with endAll, and starts afresh after it', async () => {
    const { channel, client } = await setUp()
    await channel.observe!([downloading('a'), downloading('b')])
    await channel.endAll()
    expect(client.end.mock.calls.map(([, id]) => id).sort()).toEqual(['LA000001', 'LA000002'])
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(3)
  })

  it('says in the log when Notify! refuses to end an activity, and nothing for one it ended', async () => {
    const { channel, ends, log } = await setUp()
    await channel.observe!([downloading('a'), downloading('b')])
    ends.push('ended', 'device')
    await channel.observe!([])
    expect(log.mock.calls).toEqual([['Notify! refused to end a Live Activity: the device']])
  })

  it('clears a device refusal once an update goes through, as a Test refused while five are shown leaves one', async () => {
    const { channel, store, advance } = await setUp()
    await channel.observe!([downloading('a')])
    // The routes keep a test's refusal: Notify! takes no sixth tile on the device.
    await store.updateLiveActivity((current) => current && { ...current, refused: 'device' })
    advance(ACTIVITY_UPDATE_MS)
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(store.current.liveActivity?.refused).toBeUndefined()
  })

  it('cuts a long title at 120 code units, never inside a character', async () => {
    const titled = async (title: string) => {
      const { channel, client } = await setUp(saved, async () => title)
      await channel.observe!([downloading('a')])
      return client.start.mock.calls[0][1].title
    }
    expect(await titled(`${'a'.repeat(119)}🎬 and more`)).toBe('a'.repeat(119))
    expect(await titled(`${'a'.repeat(118)}🎬 and more`)).toBe(`${'a'.repeat(118)}🎬`)
  })

  it('goes on ending the rest when Notify! doesn’t answer one end', async () => {
    const { channel, client, ends, log } = await setUp()
    await channel.observe!([downloading('a'), downloading('b')])
    ends.push(new NotifyAppUnavailable())
    await channel.observe!([])
    expect(client.end).toHaveBeenCalledTimes(2)
    expect(log).toHaveBeenCalledWith('Notify! didn’t answer when ending a Live Activity')
  })

  it.each([
    ['the token', 'token' as const, 'token'],
    ['the device', 'device' as const, undefined],
  ])('answers `rejected` when Notify! refuses %s as a finished one’s activity ends', async (_name, answered, kept) => {
    const { channel, ends, store } = await setUp()
    await channel.observe!([downloading('a')])
    ends.push(answered)
    expect(await channel.send(downloading('a', { progress: 1, state: 'uploading' }))).toBe('rejected')
    expect(store.current.liveActivity?.refused).toBe(kept)
  })

  it('ends a finished one’s activity once, and asks for its title again when it’s tagged again', async () => {
    const { channel, client, titleOf } = await setUp()
    await channel.observe!([downloading('a')])
    await channel.send(downloading('a', { progress: 1, state: 'uploading' }))
    await channel.observe!([])
    expect(client.end).toHaveBeenCalledTimes(1)
    await channel.observe!([downloading('a')])
    expect(titleOf).toHaveBeenCalledTimes(2)
  })

  it('ends a stopped download’s activity once', async () => {
    const { channel, client } = await setUp()
    await channel.observe!([downloading('a')])
    await channel.observe!([downloading('a', { state: 'pausedDL' })])
    await channel.observe!([downloading('a', { state: 'pausedDL' })])
    expect(client.end).toHaveBeenCalledTimes(1)
  })

  it('asks for the title again for a download that went away and came back', async () => {
    const { channel, titleOf } = await setUp()
    await channel.observe!([downloading('a')])
    await channel.observe!([])
    await channel.observe!([downloading('a')])
    expect(titleOf).toHaveBeenCalledTimes(2)
  })

  it('goes on to the rest of the downloads’ updates after a start Notify! didn’t take', async () => {
    const { channel, client, starts, advance } = await setUp()
    await channel.observe!([downloading('a'), downloading('c')])
    advance(ACTIVITY_UPDATE_MS)
    starts.push(new NotifyAppUnavailable())
    await channel.observe!([downloading('b'), downloading('a', { progress: 0.5 }), downloading('c', { progress: 0.5 })])
    expect(client.update.mock.calls.map(([, id]) => id)).toEqual(['LA000001', 'LA000002'])
  })

  it('holds the pass’s other updates after one Notify! didn’t answer, so a Notify! that’s down costs one wait a pass, and sends them on the next', async () => {
    const { channel, client, updates, advance } = await setUp()
    await channel.observe!([downloading('a'), downloading('b')])
    advance(ACTIVITY_UPDATE_MS)
    updates.push(new NotifyAppUnavailable())
    await channel.observe!([downloading('a', { progress: 0.5 }), downloading('b', { progress: 0.5 })])
    expect(client.update.mock.calls.map(([, id]) => id)).toEqual(['LA000001'])
    advance(30_000)
    await channel.observe!([downloading('a', { progress: 0.5 }), downloading('b', { progress: 0.5 })])
    expect(client.update.mock.calls.map(([, id]) => id)).toEqual(['LA000001', 'LA000001', 'LA000002'])
  })

  it('starts a download’s activity in the same pass, after an update Notify! didn’t answer', async () => {
    const { channel, client, updates, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_UPDATE_MS)
    updates.push(new NotifyAppUnavailable())
    await channel.observe!([downloading('a', { progress: 0.5 }), downloading('b')])
    expect(client.start).toHaveBeenCalledTimes(2)
  })

  it('holds updates for the wait Notify! asked for', async () => {
    const { channel, client, updates, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_UPDATE_MS)
    updates.push(new NotifyAppUnavailable(5 * 60_000))
    await channel.observe!([downloading('a', { progress: 0.5 })])
    advance(5 * 60_000 - 1)
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(client.update).toHaveBeenCalledTimes(1)
    advance(1)
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(client.update).toHaveBeenCalledTimes(2)
  })

  it('lifts a start’s wait once a test went through, so the downloads get theirs at once', async () => {
    const { channel, client, starts } = await setUp()
    starts.push('device')
    await channel.observe!([downloading('a')])
    channel.liftWait()
    await channel.observe!([downloading('a')])
    expect(client.start).toHaveBeenCalledTimes(2)
  })

  it('lifts the updates’ wait too once a test went through, so the tiles shown catch up at once', async () => {
    const { channel, client, updates, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_UPDATE_MS)
    updates.push(new NotifyAppUnavailable(10 * 60_000))
    await channel.observe!([downloading('a', { progress: 0.5 })])
    channel.liftWait()
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(client.update).toHaveBeenCalledTimes(2)
  })

  it('ends with the token saved since for the same device, which Notify! may have renewed the old one into', async () => {
    const { channel, client, store } = await setUp()
    await channel.observe!([downloading('a')])
    await store.update({ liveActivity: { ...saved, token: 'Zq7Rt1Vw4Xy8Bc2' } })
    await channel.endAll()
    expect(client.end).toHaveBeenCalledWith({ id: NOTIFY_DEVICE, token: 'Zq7Rt1Vw4Xy8Bc2' }, 'LA000001', {}, 0, {})
  })

  it('goes on to the rest after a refused device, an update that went through and one swiped away, and stops after a refused token', async () => {
    const { channel, client, starts, updates, advance } = await setUp()
    await channel.observe!([downloading('a'), downloading('c'), downloading('d')])
    advance(ACTIVITY_UPDATE_MS)
    starts.push('device')
    updates.push('updated', 'gone')
    await channel.observe!([downloading('b'), downloading('a', { progress: 0.5 }), downloading('c', { progress: 0.5 }), downloading('d', { progress: 0.5 })])
    expect(client.update.mock.calls.map(([, id]) => id)).toEqual(['LA000001', 'LA000002', 'LA000003'])

    advance(ACTIVITY_UPDATE_MS)
    updates.push('token')
    await channel.observe!([downloading('a', { progress: 0.6 }), downloading('d', { progress: 0.6 })])
    expect(client.update).toHaveBeenCalledTimes(4)
  })

  it('goes on updating the rest after an update refused for the device', async () => {
    const { channel, client, updates, advance } = await setUp()
    await channel.observe!([downloading('a'), downloading('b')])
    advance(ACTIVITY_UPDATE_MS)
    updates.push('device')
    await channel.observe!([downloading('a', { progress: 0.5 }), downloading('b', { progress: 0.5 })])
    expect(client.update.mock.calls.map(([, id]) => id)).toEqual(['LA000001', 'LA000002'])
  })

  it('keeps an activity it updated, sending it the next change', async () => {
    const { channel, client, advance } = await setUp()
    advance(10 * 60_000)
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_UPDATE_MS)
    await channel.observe!([downloading('a', { progress: 0.5 })])
    advance(30_000)
    await channel.observe!([downloading('a', { progress: 0.6 })])
    expect(client.update).toHaveBeenCalledTimes(1)
    advance(30_000)
    await channel.observe!([downloading('a', { progress: 0.6 })])
    expect(client.update).toHaveBeenCalledTimes(2)
    expect(client.start).toHaveBeenCalledTimes(1)
  })

  it('throws a fault of its own rather than take it for Notify! not answering', async () => {
    for (const call of ['start', 'update', 'end'] as const) {
      const { channel, client, advance } = await setUp()
      if (call !== 'start') await channel.observe!([downloading('a')])
      advance(ACTIVITY_UPDATE_MS)
      client[call].mockRejectedValueOnce(new TypeError('a bug'))
      await expect(channel.observe!(call === 'end' ? [] : [downloading('a', { progress: 0.5 })]), call).rejects.toBeInstanceOf(TypeError)
    }
  })

  it('writes the settings only when what Notify! refused changes', async () => {
    const { channel, store, starts, advance } = await setUp()
    await channel.observe!([downloading('a')])
    const unchanged = store.current
    await channel.observe!([downloading('b')])
    expect(store.current).toBe(unchanged)
    starts.push('device')
    await channel.observe!([downloading('c')])
    const refused = store.current
    advance(DEVICE_RETRY_MS)
    starts.push('device')
    await channel.observe!([downloading('c')])
    expect(store.current).toBe(refused)
  })

  it('says in the log when the settings can’t be written, and what Notify! did, by default the server’s', async () => {
    const { channel, store, starts, log } = await setUp()
    vi.spyOn(store, 'updateLiveActivity').mockRejectedValueOnce(new Error('read-only'))
    starts.push('device')
    await channel.observe!([downloading('a')])
    expect(log).toHaveBeenCalledWith('Notify! refused a Live Activity: the device')
    expect(log).toHaveBeenCalledWith('could not write settings.json; is the data directory writable?')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const client = { start: vi.fn(async () => Promise.reject(new NotifyAppUnavailable())), update: vi.fn(), end: vi.fn() }
    // Not at 0, so the wait is counted from the pass's own time.
    const quiet = liveActivityChannel({ store, title: async () => undefined, client, now: () => 60_000 })
    await quiet.observe!([downloading('a')])
    expect(warn).toHaveBeenCalledWith('[kinopeer] Notify! didn’t start a Live Activity; trying again in 120 s')
  })

  it('starts afresh after endAll, the swiped-away and the titles forgotten', async () => {
    const { channel, client, titleOf, updates, advance } = await setUp()
    await channel.observe!([downloading('a')])
    advance(ACTIVITY_UPDATE_MS)
    updates.push('gone')
    await channel.observe!([downloading('a', { progress: 0.5 })])
    await channel.endAll()
    await channel.observe!([downloading('a', { progress: 0.5 })])
    expect(client.start).toHaveBeenCalledTimes(2)
    expect(titleOf).toHaveBeenCalledTimes(2)
  })

  it('sets FINISHED_KEEP_S to 1800, DEVICE_RETRY_MS to 600 000, START_RETRY_MS to 120 000, ACTIVITY_UPDATE_MS to 60 000 and RENEW_BEFORE_MS to 600 000', () => {
    expect([FINISHED_KEEP_S, DEVICE_RETRY_MS, START_RETRY_MS, ACTIVITY_UPDATE_MS, RENEW_BEFORE_MS]).toEqual([1800, 600_000, 120_000, 60_000, 600_000])
  })

  it('starts nothing for a finished, paused or failed download', async () => {
    const { channel, client } = await setUp()
    await channel.observe!([
      downloading('a', { progress: 1, state: 'uploading' }),
      downloading('b', { state: 'pausedDL' }),
      downloading('c', { state: 'error' }),
    ])
    expect(client.start).not.toHaveBeenCalled()
  })
})
