import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { NOW } from '../src/test/fixtures.ts'
import { atRest, DESKTOP, DESKTOP_RAIL, emulateNotch, NOTCH_TOP, openApp, settle, showWholePage, type AppOptions } from './app.ts'

// Masked, so a version bump doesn't change the screenshots.
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
const versionValue = (page: Page) => page.getByText(version, { exact: true })

async function openSettings(page: Page, options: AppOptions = {}, connected = 3) {
  await openApp(page, '/settings', options)
  // Every connection check has answered.
  await expect(page.getByRole('status').filter({ hasText: /^Подключено/ })).toHaveCount(connected)
  // The categories, asked once qBittorrent's check passes.
  await expect(page.getByRole('combobox', { name: 'Категория фильмов' })).toBeEnabled()
  await showWholePage(page)
}

test('dark, Russian', async ({ page }) => {
  await openSettings(page)
  await expect(page).toHaveScreenshot('settings-dark-ru.png', { mask: [versionValue(page)] })
})

// Opened from Downloads' sheet about telemetry on a notched phone: the page lands on Privacy once the
// rows that read the server's settings are in, its title clear of the status bar (#641).
test('opened at Privacy from Downloads’ sheet about telemetry, under a notch, dark, Russian', async ({ page }) => {
  await emulateNotch(page)
  await openApp(page, '/', { telemetryNotice: true })
  await page.getByRole('link', { name: 'Настройки конфиденциальности' }).click()
  // The link sat low in the sheet, where Settings has a row the pointer would leave hovered: a phone has no hover.
  await page.mouse.move(0, 0)
  await expect(page.getByRole('status').filter({ hasText: /^Подключено/ })).toHaveCount(3)
  const privacy = page.getByRole('heading', { name: 'Конфиденциальность', exact: true })
  await expect(privacy).toBeInViewport()
  await settle(page)
  expect((await privacy.boundingBox())?.y).toBeGreaterThanOrEqual(NOTCH_TOP)
  await expect(page).toHaveScreenshot('privacy-safe-area-dark-ru.png', { mask: [versionValue(page)] })
})

test('a connection with an error, dark, Russian', async ({ page }) => {
  await openSettings(page, { prowlarrDown: true }, 2)
  await expect(page.getByText('Prowlarr не отвечает')).toBeVisible()
  await expect(page).toHaveScreenshot('settings-error-dark-ru.png', { mask: [versionValue(page)] })
})

test('Prowlarr without indexers, dark, Russian', async ({ page }) => {
  await openSettings(page, { prowlarrIndexers: 0 })
  await expect(page.getByText('Подключено · нет индексаторов')).toBeVisible()
  await expect(page).toHaveScreenshot('settings-no-indexers-dark-ru.png', { mask: [versionValue(page)] })
})

// No peer connecting to qBittorrent (#799), said by Downloads' poll, so the page is opened from there.
async function openNoIncoming(page: Page, options: AppOptions = {}) {
  await openApp(page, '/', { noIncoming: {}, ...options })
  const english = options.lang === 'en'
  await page.getByRole('link', { name: english ? /^Settings ?, qBittorrent has no incoming/ : /^Настройки ?, у qBittorrent нет входящих/ }).click()
  await expect(page.getByText(english ? 'Connected · no incoming connections' : 'Подключено · нет входящих соединений')).toBeVisible()
  // Off the link just pressed, which would show its hover.
  await page.mouse.move(0, 0)
  await expect(page.getByRole('combobox', { name: english ? 'Movies category' : 'Категория фильмов' })).toBeEnabled()
}

test('no peer connecting to qBittorrent, dark, Russian', async ({ page }) => {
  await openNoIncoming(page)
  await showWholePage(page)
  await expect(page).toHaveScreenshot('settings-no-incoming-dark-ru.png', { mask: [versionValue(page)] })
})

test('what to do when no peer connects, dark, Russian', async ({ page }) => {
  await openNoIncoming(page)
  await page.getByRole('button', { name: 'Что сделать' }).click()
  await expect(page.getByRole('dialog', { name: 'Входящие соединения' }).getByText(/порт 6881/)).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('incoming-dark-ru.png', { mask: [versionValue(page)] })
})

test('what to do when no peer connects and the package publishes the port, dark, Russian', async ({ page }) => {
  await openNoIncoming(page, { noIncoming: { publishedPort: 6881 } })
  await page.getByRole('button', { name: 'Что сделать' }).click()
  await expect(page.getByRole('dialog', { name: 'Входящие соединения' }).getByText(/порт 6881/)).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('incoming-published-dark-ru.png', { mask: [versionValue(page)] })
})

test('with Kinopeer’s own login, dark, Russian', async ({ page }) => {
  await openSettings(page, { auth: { enabled: true, source: 'saved' } })
  await expect(page.getByRole('region', { name: 'Вход' })).toBeVisible()
  await expect(page).toHaveScreenshot('settings-sign-in-dark-ru.png', { mask: [versionValue(page)] })
})

test('changing the password, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings', { auth: { enabled: true, source: 'saved' } })
  await page.getByRole('button', { name: /Сменить пароль/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Сменить пароль' })
  await expect(sheet.getByLabel('Текущий пароль')).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('change-password-dark-ru.png')
})

// #800: where Kinopeer signs in with a login saved from the app, the card sets qBittorrent's own password.
test('setting qBittorrent’s password, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings', { auth: { enabled: true, source: 'saved' } })
  await page.getByRole('button', { name: 'Задать пароль qBittorrent' }).click()
  const sheet = page.getByRole('dialog', { name: 'Пароль qBittorrent' })
  await expect(sheet.getByLabel('Текущий пароль qBittorrent')).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('qbittorrent-password-dark-ru.png')
})

// The server's heartbeat as Settings' view of what is sent shows it (#652): sent an hour before the
// frozen clock, under the fixtures' install ID, with a fixed version, so a release doesn't change it.
async function openDataSent(page: Page, options: AppOptions = {}) {
  await page.route(
    (url) => url.pathname === '/api/telemetry/heartbeat',
    (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          sentAt: new Date(NOW - 3_600_000).toISOString(),
          event: {
            event: 'heartbeat',
            distinct_id: '6f1c2a9e-3b7d-4e85-a0c4-9d2f8b1e7a36',
            timestamp: new Date(NOW - 3_600_000).toISOString(),
            properties: {
              install_method: 'docker',
              qbittorrent_version: '5.3.0',
              prowlarr_version: '1.30.2',
              indexers: '2-5',
              torrents: '1-10',
              own_tmdb_key: true,
              telegram: false,
              push: false,
              live_activities: false,
              kinopeer_login: false,
              error_reports: true,
              start_paused: false,
              sequential: false,
              first_last_pieces: false,
              notify_by_default: false,
              media_names: false,
              tmdb_ids: false,
              version: '1.0.0',
              build: 'server',
              $process_person_profile: false,
            },
          },
        }),
      }),
  )
  await openApp(page, '/settings', options)
  await page.getByRole('button', { name: 'Посмотреть отправленные данные' }).click()
  const sheet = page.getByRole('dialog', { name: 'Отправленные данные' })
  await expect(sheet.getByText('"install_method": "docker"')).toBeVisible()
  await settle(page)
  await atRest(sheet)
  return sheet
}

/**
 * The sheet alone, so the mask stays inside it (the page's own events carry the app's version, so a
 * release would change them), and only its part on the screen: a phone sheet goes on below it (#759).
 */
async function sheetInView(page: Page, sheet: Awaited<ReturnType<typeof openDataSent>>) {
  const box = (await sheet.boundingBox())!
  const height = Math.min(box.y + box.height, page.viewportSize()!.height) - box.y
  return { clip: { ...box, height }, mask: [sheet.getByRole('region', { name: 'События использования' })] }
}

test('the data sent, dark, Russian', async ({ page }) => {
  const sheet = await openDataSent(page)
  await expect(page).toHaveScreenshot('data-sent-dark-ru.png', await sheetInView(page, sheet))
})

// Focus and find in page scroll to what's above the sheet's part below the screen (#759).
test('the data sent scrolled to its end on a phone shows the end on the screen', async ({ page }) => {
  const sheet = await openDataSent(page)
  const end = sheet.getByRole('region', { name: 'Отчёт об ошибке' })
  await end.evaluate((section) => section.scrollIntoView({ block: 'end' }))
  const box = (await end.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height)
})

// The install ID over the line saying usage statistics don't go, which error reports carry too (#685).
test('the data sent with usage statistics off, dark, Russian', async ({ page }) => {
  const sheet = await openDataSent(page, { usageOff: true })
  await expect(sheet.getByText('Сейчас статистика не отправляется — ни сводка за день, ни события использования не уходят.')).toBeVisible()
  await expect(page).toHaveScreenshot('data-sent-usage-off-dark-ru.png', await sheetInView(page, sheet))
})

// The build's own reports, started as the page loads, scrub the example: the page's route, the build, a call's
// route without its query, and no frame's function (#652).
test('the data sent shows an example error report as the build scrubs it', async ({ page }) => {
  const sheet = await openDataSent(page)
  const report = sheet.getByRole('region', { name: 'Отчёт об ошибке' })
  await expect(report.getByText('Пример, не отправлен')).toBeVisible()
  const json = JSON.parse((await report.locator('pre').textContent()) ?? '') as Record<string, unknown>
  expect(json).toMatchObject({ transaction: '/settings', tags: { build: 'app' }, sdk: { settings: { infer_ip: 'never' } } })
  expect(JSON.stringify(json)).not.toMatch(/TorrentRow|Matrix|hash=/)
  // Its frame is in one of the build's own chunks, as a real report's is since #663 stamps them.
  expect(json).toMatchObject({ exception: { values: [{ stacktrace: { frames: [{ abs_path: expect.stringMatching(/^app:\/\/\/assets\/[\w.-]+\.js$/) }] } }] } })
})

const BOT = 'kinopeer_home_bot'
const CONNECTED = { bot: BOT, chat: { name: 'Alex', type: 'private' as const }, refused: null }

test('Telegram notifications connected, dark, Russian', async ({ page }) => {
  await openSettings(page, { telegram: CONNECTED })
  await expect(page.getByText('Отправляет в «Alex» от @kinopeer_home_bot')).toBeVisible()
  await expect(page).toHaveScreenshot('settings-telegram-dark-ru.png', { mask: [versionValue(page)] })
})

test('Telegram notifications not set up, dark, Russian', async ({ page }) => {
  await openSettings(page, { telegram: { bot: null, chat: null, refused: null } })
  await expect(page.getByRole('button', { name: 'Настроить' })).toBeVisible()
  await expect(page).toHaveScreenshot('settings-telegram-off-dark-ru.png', { mask: [versionValue(page)] })
})

test('setting up Telegram: the bot’s token, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings', { telegram: { bot: null, chat: null, refused: null } })
  await page.getByRole('button', { name: 'Настроить' }).click()
  await expect(page.getByRole('dialog', { name: 'Уведомления в Telegram' }).getByLabel('Токен бота')).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('telegram-token-dark-ru.png')
})

test('setting up Telegram: the chat that sent /start, before it’s saved, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings', {
    telegram: { bot: BOT, chat: null, refused: null, found: { id: 42, name: 'Alex', type: 'private' } },
  })
  await page.getByRole('button', { name: 'Изменить уведомления в Telegram' }).click()
  const sheet = page.getByRole('dialog', { name: 'Уведомления в Telegram' })
  await sheet.getByRole('button', { name: 'Найти чат' }).click()
  await expect(sheet.getByRole('group', { name: 'Это нужный чат?' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('telegram-chat-dark-ru.png')
})

test('Telegram connected, the chat refused the last message, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings', { telegram: { ...CONNECTED, refused: 'chat' } })
  await page.getByRole('button', { name: 'Изменить уведомления в Telegram' }).click()
  const sheet = page.getByRole('dialog', { name: 'Уведомления в Telegram' })
  await expect(sheet.getByRole('button', { name: 'Отправить тестовое сообщение' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('telegram-connected-dark-ru.png')
})

/** The words of the connection cards that a line's end breaks; one with a hyphen may break after it. */
const brokenWords = (page: Page) =>
  page.locator('.settings-conns').evaluate((cards) => {
    const broken: string[] = []
    const texts = document.createTreeWalker(cards, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) {
      for (const { 0: word, index } of (texts.currentNode as Text).data.matchAll(/[^\s-]+/g)) {
        const range = document.createRange()
        range.setStart(texts.currentNode, index)
        range.setEnd(texts.currentNode, index + word.length)
        if (new Set([...range.getClientRects()].map(({ top }) => top)).size > 1) broken.push(word)
      }
    }
    return broken
  })

// Every service's card with both its buttons, and long messages (#827).
const LONG_STATES: AppOptions = {
  addressesFromApp: true,
  auth: { enabled: true, source: 'saved' },
  prowlarrDown: 'refused',
  telegram: { ...CONNECTED, refused: 'chat' },
  push: { device: 'on' },
  liveActivity: { device: 'IOABCDEFGH234567', refused: 'device' },
}

// Telegram's two messages in Russian, whose words broke in both; in English only the bot's name did, which the shorter one says.
for (const [lang, refused] of [['ru', 'chat'], ['ru', null], ['en', null]] as const) {
  test(`the connection cards’ words stay whole on narrow phones, Telegram ${refused ? 'refused' : 'connected'}, ${lang === 'ru' ? 'Russian' : 'English'}`, async ({ page }) => {
    await openApp(page, '/settings', { ...LONG_STATES, telegram: { ...CONNECTED, refused }, lang })
    await expect(page.locator('.ks-conn')).toHaveCount(6)
    await expect(page.getByText(lang === 'ru' ? /^Этот порт никто не слушает/ : /^Nothing listens on this port/)).toBeVisible()
    await expect(page.locator('.ks-conn .ks-spin')).toHaveCount(0)
    for (const width of [320, 340, 360, 375, 390, 412, 430]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await brokenWords(page), `at ${width}px`).toEqual([])
    }
  })
}

test('the connection cards’ buttons stay beside a long message where there’s room for both', async ({ page }) => {
  await openApp(page, '/settings', { ...LONG_STATES, telegram: { ...CONNECTED, refused: 'chat' } })
  const card = page.locator('.ks-conn', { hasText: 'Этот порт никто не слушает' }).first()
  await expect(card).toBeVisible()
  await expect(page.locator('.ks-conn .ks-spin')).toHaveCount(0)
  for (const width of [540, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    const text = await card.locator('.settings-conn-text').boundingBox()
    const button = await card.getByRole('button', { name: 'Проверить' }).boundingBox()
    expect(button!.y, `at ${width}px`).toBeLessThan(text!.y + text!.height)
  }
})

test('the connection cards’ longest states on a narrow phone, dark, Russian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await openSettings(page, LONG_STATES, 2)
  await expect(page.getByText(/^Этот порт никто не слушает/)).toBeVisible()
  await expect(page).toHaveScreenshot('settings-narrow-dark-ru.png', { mask: [versionValue(page)] })
})

test('Live Activity set up, dark, Russian', async ({ page }) => {
  await openSettings(page, { liveActivity: { device: 'IOABCDEFGH234567', refused: null } })
  await expect(page.getByRole('status').filter({ hasText: 'Показывает загрузки на устройстве IOABCDEFGH234567' })).toBeVisible()
  await expect(page).toHaveScreenshot('settings-live-activity-dark-ru.png', { mask: [versionValue(page)] })
})

test('setting up Live Activity: the device ID and token, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings', { liveActivity: { device: null, refused: null } })
  await page.getByRole('button', { name: 'Настроить' }).click()
  await expect(page.getByRole('dialog', { name: 'Live Activity на iPhone' }).getByLabel('ID устройства')).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('live-activity-device-dark-ru.png')
})

test('Live Activity set up, the iPhone refused the last one, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings', { liveActivity: { device: 'IOABCDEFGH234567', refused: 'device' } })
  await page.getByRole('button', { name: 'Изменить Live Activity' }).click()
  const sheet = page.getByRole('dialog', { name: 'Live Activity на iPhone' })
  await expect(sheet.getByRole('button', { name: 'Показать тестовую Live Activity' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('live-activity-connected-dark-ru.png')
})

test('qBittorrent’s folders, incomplete downloads apart, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings', { incompleteApart: true })
  await page.getByRole('button', { name: /^Папки qBittorrent/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Папки qBittorrent' })
  await expect(sheet.getByRole('switch', { name: 'Держать недокачанное отдельно' })).toBeChecked()
  await expect(sheet.getByRole('button', { name: /^Недокачанное/ })).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^TV Shows/ })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('folders-dark-ru.png')

  await sheet.getByRole('button', { name: /^Movies/ }).click()
  // The sheet is named after the folder it shows now.
  await expect(page.getByRole('dialog', { name: 'Movies' }).getByRole('group', { name: 'Папки qBittorrent' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('folder-dark-ru.png')
})

test('qBittorrent’s folders unused, automatic management off, light, English', async ({ page }) => {
  await openApp(page, '/settings', { theme: 'light', lang: 'en', autoTmmOff: true })
  await page.getByRole('button', { name: /^qBittorrent folders/ }).click()
  const sheet = page.getByRole('dialog', { name: 'qBittorrent folders' })
  await expect(sheet.getByRole('switch', { name: 'Save to the category’s folder' })).not.toBeChecked()
  await expect(sheet.getByText('Categories’ folders aren’t used now: new downloads go to the default folder.')).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('folders-unused-light-en.png')
})

test('qBittorrent’s speed and queue, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings')
  await page.getByRole('button', { name: /^Скорость и очередь/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Скорость и очередь' })
  await expect(sheet.getByRole('group', { name: 'Обычные', exact: true }).getByRole('textbox', { name: 'Загрузка, МБ/с' })).toHaveValue('25')
  await settle(page)
  await expect(page).toHaveScreenshot('speed-dark-ru.png')

  // The queue, under the speed limits.
  const total = sheet.getByRole('group', { name: 'Очередь' }).getByRole('textbox', { name: 'Всего активных' })
  await total.scrollIntoViewIfNeeded()
  await expect(total).toHaveValue('5')
  await settle(page)
  await expect(page).toHaveScreenshot('speed-queue-dark-ru.png')
})

test('a new category whose name qBittorrent refused, light, English', async ({ page }) => {
  await openApp(page, '/settings', { theme: 'light', lang: 'en' })
  await page.getByRole('button', { name: /^qBittorrent folders/ }).click()
  await page.getByRole('dialog', { name: 'qBittorrent folders' }).getByRole('button', { name: 'New category' }).click()
  const sheet = page.getByRole('dialog', { name: 'New category' })
  await sheet.getByRole('textbox', { name: 'Name' }).fill('Films//HD')
  await sheet.getByRole('button', { name: 'Create' }).click()
  await expect(sheet.getByText(/^qBittorrent didn’t take this name/)).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('folders-new-refused-light-en.png')
})

test('deleting a category asks first, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings')
  await page.getByRole('button', { name: /^Папки qBittorrent/ }).click()
  await page.getByRole('dialog', { name: 'Папки qBittorrent' }).getByRole('button', { name: /^Movies/ }).click()
  await page.getByRole('dialog', { name: 'Movies' }).getByRole('button', { name: 'Удалить категорию' }).click()
  await expect(page.getByRole('alertdialog', { name: 'Удалить категорию?' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('folders-delete-dark-ru.png')
})

test('changing qBittorrent’s and Prowlarr’s addresses saved from the app, dark, Russian', async ({ page }) => {
  await openApp(page, '/settings', { auth: { enabled: true, source: 'saved' }, addressesFromApp: true })
  await page.getByRole('button', { name: 'Изменить адрес и логин qBittorrent' }).click()
  const qbittorrent = page.getByRole('dialog', { name: 'Подключение к qBittorrent' })
  await expect(qbittorrent.getByLabel('Адрес qBittorrent')).toHaveValue('http://192.168.1.10:8080')
  await settle(page)
  await expect(page).toHaveScreenshot('qbittorrent-address-dark-ru.png')

  await page.keyboard.press('Escape')
  await expect(qbittorrent).toBeHidden()
  await page.getByRole('button', { name: 'Изменить адрес и ключ Prowlarr' }).click()
  await expect(page.getByRole('dialog', { name: 'Подключение к Prowlarr' }).getByLabel('Адрес Prowlarr')).toHaveValue('http://192.168.1.10:9696')
  await settle(page)
  await expect(page).toHaveScreenshot('prowlarr-address-dark-ru.png')
})

// A newer release found (#715): the notice in About with how this install updates, the switch in
// Privacy, and the dot on Settings in the tab bar.
const NEWER = { check: { on: true, source: null }, available: '9.0.0' } as const

test('a new version, on Docker Compose, dark, Russian', async ({ page }) => {
  await openSettings(page, { updates: { ...NEWER, install: 'compose' } })
  await expect(page.getByText('Доступна версия 9.0.0')).toBeVisible()
  await expect(page).toHaveScreenshot('settings-update-dark-ru.png', { mask: [versionValue(page)] })
})

// The allowed addresses (#745): a name refused lately, offered to allow, one from the server's
// environment and one saved from the app.
const ALLOWED_HOSTS = {
  any: false,
  env: ['kinopeer.example.com'],
  saved: ['.tail1234.ts.net'],
  refused: [{ name: 'nas.tail5678.ts.net', at: NOW - 5 * 60_000 }],
}

test('allowed addresses, dark, Russian', async ({ page }) => {
  await openSettings(page, { allowedHosts: ALLOWED_HOSTS })
  const section = page.getByRole('region', { name: 'Разрешённые адреса' })
  await expect(section.getByText('Не открылся 5 мин назад')).toBeVisible()
  await section.scrollIntoViewIfNeeded()
  await settle(page)
  await expect(page).toHaveScreenshot('settings-allowed-hosts-dark-ru.png', { mask: [versionValue(page)] })
})

test('adding an allowed address, refused, dark, Russian', async ({ page }) => {
  await page.route('/api/settings/allowed-hosts', (route) => route.fulfill({ status: 422, json: { error: 'too-broad' } }))
  await openSettings(page, { allowedHosts: ALLOWED_HOSTS })
  await page.getByRole('button', { name: /Добавить адрес/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Добавить адрес' })
  await sheet.getByLabel('Адрес').fill('.lan')
  await sheet.getByRole('button', { name: 'Разрешить' }).click()
  await expect(sheet.getByText(/Имя в таком коротком домене/)).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('settings-allowed-hosts-add-dark-ru.png', { mask: [versionValue(page)] })
})

test.describe('desktop', () => {
  test.use(DESKTOP)

  test('allowed addresses beside Kinopeer’s own login, dark, Russian', async ({ page }) => {
    await openSettings(page, { auth: { enabled: true, source: 'saved' }, allowedHosts: ALLOWED_HOSTS })
    await expect(page.getByRole('region', { name: 'Разрешённые адреса' })).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-allowed-hosts-dark-ru.png', { mask: [versionValue(page)] })
  })

  test('a new version, on the image on its own, dark, Russian', async ({ page }) => {
    await openSettings(page, { updates: { ...NEWER, install: 'docker' } })
    await expect(page.getByText('Доступна версия 9.0.0')).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-update-dark-ru.png', { mask: [versionValue(page)] })
  })

  test('what to do when no peer connects, light, English', async ({ page }) => {
    await openNoIncoming(page, { theme: 'light', lang: 'en' })
    await page.getByRole('button', { name: 'What to do' }).click()
    await expect(page.getByRole('dialog', { name: 'Incoming connections' }).getByText(/port 6881/)).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-incoming-light-en.png', { mask: [versionValue(page)] })
  })

  test('Telegram notifications, dark, Russian', async ({ page }) => {
    await openApp(page, '/settings', { telegram: CONNECTED })
    await page.getByRole('button', { name: 'Изменить уведомления в Telegram' }).click()
    const sheet = page.getByRole('dialog', { name: 'Уведомления в Telegram' })
    await expect(sheet.getByRole('button', { name: 'Отправить тестовое сообщение' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-telegram-dark-ru.png', { mask: [versionValue(page)] })
  })

  test('with a password from KINOPEER_PASSWORD, dark, Russian', async ({ page }) => {
    await openSettings(page, { auth: { enabled: true, source: 'env' } })
    await expect(page.getByText(/Пароль задан на сервере/)).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-sign-in-env-dark-ru.png', { mask: [versionValue(page)] })
  })

  test('changing the password, dark, Russian', async ({ page }) => {
    await openApp(page, '/settings', { auth: { enabled: true, source: 'saved' } })
    await page.getByRole('button', { name: /Сменить пароль/ }).click()
    await expect(page.getByRole('dialog', { name: 'Сменить пароль' }).getByLabel('Текущий пароль')).toBeVisible()
    await settle(page)
    // Behind the scrim, but in the picture.
    await expect(page).toHaveScreenshot('desktop-change-password-dark-ru.png', { mask: [versionValue(page)] })
  })

  test('the data sent, dark, Russian', async ({ page }) => {
    const sheet = await openDataSent(page)
    await expect(sheet).toHaveScreenshot('desktop-data-sent-dark-ru.png', { mask: [sheet.getByRole('region', { name: 'События использования' })] })
  })

  test('dark, Russian', async ({ page }) => {
    await openSettings(page)
    await expect(page).toHaveScreenshot('desktop-dark-ru.png', { mask: [versionValue(page)] })
  })

  // A hover drawn the card's full width showed square corners over the card's round ones (#706).
  // Compared at the shared threshold, which a hover's tint is over and glyphs' noise under
  // (docs/TESTING.md → Tolerance), so nothing is masked.
  test('a row of a card on hover, its corners round, dark, Russian', async ({ page }) => {
    // Settled first, so nothing loading late moves the row from under the pointer.
    await openSettings(page)
    const row = page.getByRole('button', { name: /^Папки qBittorrent/ })
    await row.hover()
    await expect(page.getByRole('list').filter({ has: row })).toHaveScreenshot('desktop-row-hover-dark-ru.png')
  })

  // #800: from the connection's sheet, its Back to the address and login.
  test('setting qBittorrent’s password from its connection, dark, Russian', async ({ page }) => {
    await openSettings(page, { auth: { enabled: true, source: 'saved' }, addressesFromApp: true })
    await page.getByRole('button', { name: 'Изменить адрес и логин qBittorrent' }).click()
    await page.getByRole('dialog', { name: 'Подключение к qBittorrent' }).getByRole('button', { name: 'Задать постоянный пароль' }).click()
    await expect(page.getByRole('dialog', { name: 'Пароль qBittorrent' }).getByRole('button', { name: 'Назад' })).toBeVisible()
    await page.mouse.move(0, 0)
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-qbittorrent-password-dark-ru.png', { mask: [versionValue(page)] })
  })

  test('changing qBittorrent’s address saved from the app, dark, Russian', async ({ page }) => {
    await openSettings(page, { auth: { enabled: true, source: 'saved' }, addressesFromApp: true })
    await page.getByRole('button', { name: 'Изменить адрес и логин qBittorrent' }).click()
    await expect(page.getByRole('dialog', { name: 'Подключение к qBittorrent' }).getByLabel('Адрес qBittorrent')).toBeVisible()
    await settle(page)
    // Behind the scrim, the cards saying an address set on the server wins.
    await expect(page).toHaveScreenshot('desktop-qbittorrent-address-dark-ru.png', { mask: [versionValue(page)] })
  })

  test('push notifications on for this device beside Telegram, dark, Russian', async ({ page }) => {
    await openSettings(page, { telegram: CONNECTED, push: { device: 'on' } })
    await expect(page.getByText('Включены на этом устройстве')).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-push-dark-ru.png', { mask: [versionValue(page)] })
  })
})

test.describe('desktop rail', () => {
  test.use(DESKTOP_RAIL)

  test('dark, Russian', async ({ page }) => {
    await openSettings(page)
    await expect(page).toHaveScreenshot('rail-dark-ru.png', { mask: [versionValue(page)] })
  })

  test('a new version, dark, Russian', async ({ page }) => {
    await openSettings(page, { updates: { ...NEWER, install: 'docker' } })
    await expect(page.getByText('Доступна версия 9.0.0')).toBeVisible()
    await expect(page).toHaveScreenshot('rail-update-dark-ru.png', { mask: [versionValue(page)] })
  })
})

test('push notifications on for this device, dark, Russian', async ({ page }) => {
  await openSettings(page, { push: { device: 'on' } })
  await expect(page.getByText('Включены на этом устройстве')).toBeVisible()
  await expect(page).toHaveScreenshot('settings-push-dark-ru.png', { mask: [versionValue(page)] })
})

test('push notifications off for this device, dark, Russian', async ({ page }) => {
  await openSettings(page, { push: { device: 'off' } })
  await expect(page.getByRole('button', { name: 'Включить' })).toBeVisible()
  await expect(page).toHaveScreenshot('settings-push-off-dark-ru.png', { mask: [versionValue(page)] })
})

// No service worker runs the app here (the screenshot tests block it), which says what plain HTTP says.
test('push notifications where no service worker runs the app, dark, Russian', async ({ page }) => {
  await openSettings(page, { push: {} })
  await expect(page.getByText('Нужен Kinopeer по HTTPS с сертификатом, которому доверяет это устройство')).toBeVisible()
  await expect(page).toHaveScreenshot('settings-push-unavailable-dark-ru.png', { mask: [versionValue(page)] })
})
