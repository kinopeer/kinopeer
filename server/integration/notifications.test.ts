import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { NOTIFY_TAG, addTags, removeTags } from '../../src/api/qbittorrent/client.ts'
import {
  checkTelegram,
  findTelegramChat,
  forgetLiveActivity,
  forgetTelegram,
  getServerSettings,
  saveLiveActivity,
  saveTelegramChat,
  saveTelegramToken,
  testLiveActivity,
  testTelegram,
} from '../../src/api/settings/client.ts'
import { TORRENTS } from '../../src/test/fixtures.ts'
import { NOTIFY_TAG as SERVER_NOTIFY_TAG, taggedTorrents } from '../notifier.ts'
import { notifyText } from '../notifyText.ts'
import { qbittorrentBridge } from '../qbittorrent.ts'
import { NOTIFY_DEVICE, NOTIFY_TOKEN, TELEGRAM_TOKEN, UNKNOWN_TELEGRAM_TOKEN } from '../test/fakes.ts'
import { startKinopeer, stopKinopeer } from '../test/integration.ts'

afterEach(stopKinopeer)

const sendLiveActivity = (method: string, path: string, body?: unknown) =>
  fetch(`/api/settings/live-activity${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })

describe('notifications through /api/settings/telegram and /qbt', () => {
  it('sets up the bot in three steps, sends a test message, then offers the switch', async () => {
    const { telegram, stores, responses } = await startKinopeer()
    await expect(saveTelegramToken(TELEGRAM_TOKEN)).resolves.toMatchObject({
      telegram: { bot: 'kinopeer_home_bot', chat: null },
      notifications: false,
    })
    await expect(findTelegramChat()).resolves.toEqual({ id: 42, name: 'Alex', type: 'private' })
    await expect(saveTelegramChat(42, 'en')).resolves.toMatchObject({
      telegram: { chat: { name: 'Alex', type: 'private' } },
      notifications: true,
    })
    await expect(testTelegram('en')).resolves.toMatchObject({ telegram: { refused: null } })
    expect(telegram.sent()).toEqual([expect.objectContaining({ chat_id: 42 })])
    await expect(checkTelegram()).resolves.toEqual({ bot: 'kinopeer_home_bot' })
    await expect(getServerSettings()).resolves.toMatchObject({ notifications: true })
    expect(stores.settings.current.telegram?.language).toBe('en')
    // The token's secret part never reaches the browser.
    for (const response of responses) expect(await response.text()).not.toContain(TELEGRAM_TOKEN.split(':')[1])

    await expect(forgetTelegram()).resolves.toMatchObject({ telegram: { bot: null }, notifications: false })
  })

  it('says what Telegram refused, so Settings can name it', async () => {
    const { telegram } = await startKinopeer()
    await expect(saveTelegramToken(UNKNOWN_TELEGRAM_TOKEN)).rejects.toMatchObject({ status: 422, code: 'invalid-key' })
    await saveTelegramToken(TELEGRAM_TOKEN)
    telegram.state.started = []
    await expect(findTelegramChat()).rejects.toMatchObject({ status: 404, code: 'no-chat' })
    telegram.state.down = true
    await expect(checkTelegram()).rejects.toMatchObject({ status: 502, code: 'unreachable' })
  })

  it('switches a torrent’s notification with the tag the server watches for', async () => {
    const { qbittorrent } = await startKinopeer()
    const [first, second, third] = TORRENTS
    const server = qbittorrentBridge({ url: () => qbittorrent.base, credentials: () => ({ username: 'admin', password: 'pass word' }) })
    expect(NOTIFY_TAG).toBe(SERVER_NOTIFY_TAG)

    await addTags([first.hash, second.hash, third.hash], [NOTIFY_TAG])
    expect((await taggedTorrents(server.get))?.map(({ hash }) => hash)).toEqual([first.hash, second.hash, third.hash])

    await removeTags([first.hash, second.hash], [NOTIFY_TAG])
    expect((await taggedTorrents(server.get))?.map(({ hash }) => hash)).toEqual([third.hash])
  })

  it('sets up a Live Activity device through /api/settings/live-activity, offering the switch, and turns it off', async () => {
    const { notifyApp, responses } = await startKinopeer()
    const send = sendLiveActivity
    const saved = await send('PUT', '', { device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en' })
    expect(await saved.json()).toMatchObject({ liveActivity: { device: NOTIFY_DEVICE, refused: null }, notifications: true })
    expect((await send('POST', '/test', { language: 'en' })).status).toBe(200)
    expect(notifyApp.seen.map(({ method }) => method)).toEqual(['GET', 'POST', 'DELETE'])
    await expect(getServerSettings()).resolves.toMatchObject({ liveActivity: { device: NOTIFY_DEVICE }, notifications: true })
    // The token never reaches the browser.
    for (const response of responses) expect(await response.text()).not.toContain(NOTIFY_TOKEN)

    expect(await (await send('DELETE', '')).json()).toMatchObject({ liveActivity: { device: null }, notifications: false })
  })

  it('sends the settings client’s device, test and turning off as the routes take them, in the language asked', async () => {
    const { notifyApp, stores } = await startKinopeer()
    await expect(saveLiveActivity(NOTIFY_DEVICE, NOTIFY_TOKEN, 'ru')).resolves.toMatchObject({ liveActivity: { device: NOTIFY_DEVICE }, notifications: true })
    expect(stores.settings.current.liveActivity?.language).toBe('ru')
    await expect(testLiveActivity('ru')).resolves.toMatchObject({ liveActivity: { refused: null } })
    expect(notifyApp.seen.find(({ method }) => method === 'POST')?.body).toMatchObject({ body: notifyText('ru', 'activityTest') })
    await expect(forgetLiveActivity()).resolves.toMatchObject({ liveActivity: { device: null }, notifications: false })
  })

  it('says what Notify! refused, and how long Apple holds new Live Activities back, so Settings can name it', async () => {
    const { notifyApp } = await startKinopeer()
    await expect(saveLiveActivity(NOTIFY_DEVICE, 'Wr0ngT0ken', 'en')).rejects.toMatchObject({ status: 422, code: 'invalid-key' })
    await expect(saveLiveActivity('not/an id', NOTIFY_TOKEN, 'en')).rejects.toMatchObject({ status: 400, code: 'bad-request' })
    await saveLiveActivity(NOTIFY_DEVICE, NOTIFY_TOKEN, 'en')
    notifyApp.state.answers.push({ status: 429, body: { error: 'Too Many Requests', retryAfterSeconds: 90 } })
    await expect(testLiveActivity('en')).rejects.toMatchObject({ status: 429, code: 'rate-limited', retryAfterMs: 90_000 })
    notifyApp.state.down = true
    await expect(testLiveActivity('en')).rejects.toMatchObject({ status: 502, code: 'unreachable', retryAfterMs: undefined })
  })

  it('shows a tagged download as a Live Activity on the notifier’s pass, and ends it when turned off', async () => {
    // Real passes, 20 ms apart, waited for with vi.waitFor's deadline: faking setInterval here set off
    // a jsdom test's late timer in Stryker's runs (#630); once that's fixed, fake timers can drive them.
    const { notifyApp, qbittorrent, startJobs } = await startKinopeer({ notifyIntervalMs: 20 })
    const running = TORRENTS.find(({ state }) => state === 'downloading')!
    await sendLiveActivity('PUT', '', { device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en' })
    await addTags([running.hash], [NOTIFY_TAG])
    // Stopped however the test ends, so a failed wait doesn't leave passes running into the next tests.
    onTestFinished(startJobs())
    // A pass starts only once the one before has ended, so the second's read means the first followed its start through.
    const passes = () => qbittorrent.seen.filter(({ url }) => url?.startsWith('/api/v2/torrents/info')).length
    await vi.waitFor(() => expect(passes()).toBeGreaterThanOrEqual(2))
    const states = () => [...notifyApp.activities.values()].map(({ state }) => state)
    expect(states()).toEqual(['active'])
    await sendLiveActivity('DELETE', '')
    await vi.waitFor(() => expect(states()).toEqual(['ended']))
  })

  /** A download shown as a Live Activity on a stand whose jobs run; answers their stop and the tiles' states. */
  const showOne = async (stopWithinMs?: number) => {
    const stand = await startKinopeer({ notifyIntervalMs: 20, stopWithinMs })
    const running = TORRENTS.find(({ state }) => state === 'downloading')!
    await sendLiveActivity('PUT', '', { device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en' })
    await addTags([running.hash], [NOTIFY_TAG])
    const stop = stand.startJobs()
    onTestFinished(stop)
    // The second pass's read means the first, which started the tile, is through (as above).
    const passes = () => stand.qbittorrent.seen.filter(({ url }) => url?.startsWith('/api/v2/torrents/info')).length
    await vi.waitFor(() => expect(passes()).toBeGreaterThanOrEqual(2))
    const states = () => [...stand.notifyApp.activities.values()].map(({ state }) => state)
    expect(states()).toEqual(['active'])
    return { ...stand, stop, states }
  }

  it('ends the Live Activities as the server stops', async () => {
    const { stop, states } = await showOne()
    await stop()
    expect(states()).toEqual(['ended'])
  })

  it('ends a tile the pass running as the server stops started, once that pass is through', async () => {
    const { notifyApp, startJobs } = await startKinopeer({ notifyIntervalMs: 20 })
    const running = TORRENTS.find(({ state }) => state === 'downloading')!
    await sendLiveActivity('PUT', '', { device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en' })
    await addTags([running.hash], [NOTIFY_TAG])
    let release = () => {}
    notifyApp.state.hold = new Promise((resolve) => (release = resolve))
    const stop = startJobs()
    onTestFinished(stop)
    await vi.waitFor(() => expect(notifyApp.seen.some(({ query }) => query.new === '1')).toBe(true))
    const stopping = stop()
    release()
    await stopping
    expect([...notifyApp.activities.values()].map(({ state }) => state)).toEqual(['ended'])
  })

  it('stops within its time when Notify! doesn’t answer the ends, leaving the tiles to Apple', async () => {
    const { stop, states, notifyApp } = await showOne(50)
    notifyApp.state.hold = new Promise(() => {})
    await stop()
    expect(notifyApp.seen.at(-1)).toMatchObject({ method: 'DELETE' })
    expect(states()).toEqual(['active'])
  })
})
