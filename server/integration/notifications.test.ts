import { afterEach, describe, expect, it, vi } from 'vitest'
import { NOTIFY_TAG, addTags, removeTags } from '../../src/api/qbittorrent/client.ts'
import {
  checkTelegram,
  findTelegramChat,
  forgetTelegram,
  getServerSettings,
  saveTelegramChat,
  saveTelegramToken,
  testTelegram,
} from '../../src/api/settings/client.ts'
import { TORRENTS } from '../../src/test/fixtures.ts'
import { NOTIFY_INTERVAL_MS, NOTIFY_TAG as SERVER_NOTIFY_TAG, taggedTorrents } from '../notifier.ts'
import { qbittorrentBridge } from '../qbittorrent.ts'
import { NOTIFY_DEVICE, NOTIFY_TOKEN, TELEGRAM_TOKEN, UNKNOWN_TELEGRAM_TOKEN } from '../test/fakes.ts'
import { startKinopeer, stopKinopeer } from '../test/integration.ts'

afterEach(async () => {
  vi.useRealTimers()
  await stopKinopeer()
})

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

  it('shows a tagged download as a Live Activity on the notifier’s pass, and ends it when turned off', async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] })
    const { notifyApp, qbittorrent, startJobs } = await startKinopeer()
    const running = TORRENTS.find(({ state }) => state === 'downloading')!
    await sendLiveActivity('PUT', '', { device: NOTIFY_DEVICE, token: NOTIFY_TOKEN, language: 'en' })
    await addTags([running.hash], [NOTIFY_TAG])
    const stopJobs = startJobs()
    // A pass starts only once the one before has ended, so the second's read means the first followed its start through.
    const passes = () => qbittorrent.seen.filter(({ url }) => url?.startsWith('/api/v2/torrents/info')).length
    await vi.waitFor(() => {
      vi.advanceTimersByTime(NOTIFY_INTERVAL_MS)
      expect(passes()).toBeGreaterThanOrEqual(2)
    })
    stopJobs()
    const states = () => [...notifyApp.activities.values()].map(({ state }) => state)
    expect(states()).toEqual(['active'])
    await sendLiveActivity('DELETE', '')
    await vi.waitFor(() => expect(states()).toEqual(['ended']))
  })
})
