import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { BRIDGE_HEADERS, DESKTOP, openApp, settle, type AppOptions } from './app.ts'

/** The server's settings for a step: the environment's addresses, the TMDB key missing for its step, nothing for a fresh install. */
function settingsFor(step: 'tmdb' | 'address' | 'prowlarr') {
  const none = { source: null }
  return {
    tmdb: { configured: step !== 'tmdb', source: step === 'tmdb' ? null : 'saved', fallback: null },
    prowlarr:
      step === 'tmdb'
        ? { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }
        : { configured: false, source: null, serverKey: false, address: none },
    qbittorrent: { configured: true, source: 'saved', address: step === 'tmdb' ? { source: 'env' } : none },
    downloads: null,
    // Beyond Umbrel, where the app saves addresses: behind Kinopeer's own login.
    auth: step === 'tmdb' ? { enabled: false } : { enabled: true, source: 'saved' },
  }
}

/** Opens the app, then answers as a fresh install would and reloads, so the given setup step shows. */
async function openOnboarding(page: Page, step: 'connect' | 'tmdb' | 'address' | 'prowlarr', options: AppOptions = {}) {
  await openApp(page, '/', options)
  // Routes added later take precedence over the app's mocks.
  if (step === 'connect') {
    await page.route(
      (url) => url.pathname === '/qbt/api/v2/app/version',
      (route) => route.fulfill({ status: 403, headers: BRIDGE_HEADERS, body: 'Forbidden' }),
    )
  } else {
    await page.route(
      // The connect screen keeps the install told about telemetry, and Downloads' sheet dismissed, as it
      // shows (#641, #679), answered with the settings.
      (url) => url.pathname === '/api/settings' || url.pathname === '/api/settings/telemetry/dismissed',
      (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(settingsFor(step)) }),
    )
  }
  if (step === 'address') {
    // The bridge's mark when it has no address (server/qbittorrent.ts), written out as BRIDGE_HEADERS is.
    await page.route(
      (url) => url.pathname === '/qbt/api/v2/app/version',
      (route) => route.fulfill({ status: 503, headers: { 'x-kinopeer-bridge': 'no-address' }, body: 'qBittorrent has no address' }),
    )
  }
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await settle(page)
}

/** Signs in on the connect screen with a password, as with qBittorrent's temporary one, so the offer of a permanent one shows (#800). */
async function openPasswordOffer(page: Page) {
  await openOnboarding(page, 'connect')
  const saved = { ...settingsFor('prowlarr'), prowlarr: { configured: true, source: 'env', serverKey: true, address: { source: 'env' } }, qbittorrent: { configured: true, source: 'saved', address: { source: 'env' } } }
  await page.route(
    (url) => url.pathname === '/api/settings/qbittorrent',
    (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(saved) }),
  )
  // qBittorrent lets the server in once the login is saved: routes added later take precedence.
  await page.route(
    (url) => url.pathname === '/qbt/api/v2/app/version',
    (route) => route.fulfill({ headers: BRIDGE_HEADERS, body: 'v5.2.4' }),
  )
  await page.getByRole('textbox', { name: 'Логин' }).fill('admin')
  await page.getByLabel('Пароль').fill('tmpPass1')
  await page.getByRole('button', { name: 'Подключить' }).click()
  await expect(page.getByRole('heading', { name: 'Задайте пароль qBittorrent' })).toBeVisible()
  await page.mouse.move(0, 0)
  await settle(page)
}

test.describe('onboarding, desktop', () => {
  test.use(DESKTOP)

  test('connect to qBittorrent, dark, Russian', async ({ page }) => {
    await openOnboarding(page, 'connect')
    await expect(page.getByRole('button', { name: 'Подключить' })).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-connect-dark-ru.png')
  })

  test('a permanent password for qBittorrent, dark, Russian', async ({ page }) => {
    await openPasswordOffer(page)
    await expect(page).toHaveScreenshot('desktop-qbittorrent-password-offer-dark-ru.png')
  })

  // #357: no address on the server, beyond Umbrel: the form asks for one.
  test('qBittorrent’s address, dark, Russian', async ({ page }) => {
    await openOnboarding(page, 'address')
    await expect(page.getByRole('textbox', { name: 'Адрес qBittorrent' })).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-connect-address-dark-ru.png')
  })

  // #357: Prowlarr's address and key, after qBittorrent connects.
  test('Prowlarr, dark, Russian', async ({ page }) => {
    await openOnboarding(page, 'prowlarr')
    await expect(page.getByRole('textbox', { name: 'Адрес Prowlarr' })).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-prowlarr-dark-ru.png')
  })

  test('TMDB key, dark, Russian', async ({ page }) => {
    await openOnboarding(page, 'tmdb')
    await expect(page.getByRole('textbox', { name: 'Ключ API или токен доступа' })).toBeVisible()
    await expect(page).toHaveScreenshot('desktop-tmdb-key-dark-ru.png')
  })

  // #359: qBittorrent too old, the state in the form's card.
  test('qBittorrent too old, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { qbittorrentVersion: '4.5.5' })
    await expect(page.getByRole('heading', { name: 'qBittorrent 4.5.5 слишком старый' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-unsupported-dark-ru.png')
  })

  // #357: an address saved from the app can be changed there, under the state in the card.
  test('qBittorrent too old at an address saved from the app, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { qbittorrentVersion: '4.5.5', auth: { enabled: true, source: 'saved' }, addressesFromApp: true })
    await expect(page.getByRole('button', { name: 'Изменить адрес qBittorrent' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-unsupported-address-dark-ru.png')
  })

  // #311: the session check got no answer: the state in the form's card, in place of the form.
  test('Kinopeer doesn’t answer the session check, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { serviceWorkerAnswers: true, sessionUnreached: true })
    await expect(page.getByRole('heading', { name: 'Kinopeer не отвечает' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-connect-unreached-dark-ru.png')
  })
})

test.describe('onboarding, phone', () => {
  test('a permanent password for qBittorrent, dark, Russian', async ({ page }) => {
    await openPasswordOffer(page)
    await expect(page).toHaveScreenshot('qbittorrent-password-offer-dark-ru.png')
  })

  // #311: the session check got no answer: the state in place of the form, with Retry and Open again.
  test('Kinopeer doesn’t answer the session check, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { serviceWorkerAnswers: true, sessionUnreached: true })
    await expect(page.getByRole('heading', { name: 'Kinopeer не отвечает' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Открыть заново' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('connect-unreached-dark-ru.png')
  })

  // #359: qBittorrent answers, but it's older than Kinopeer works with.
  test('qBittorrent too old, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { qbittorrentVersion: '4.5.5' })
    await expect(page.getByRole('heading', { name: 'qBittorrent 4.5.5 слишком старый' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('unsupported-dark-ru.png')
  })

  // #357: an address saved from the app can be changed there, under the state.
  test('qBittorrent too old at an address saved from the app, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { qbittorrentVersion: '4.5.5', auth: { enabled: true, source: 'saved' }, addressesFromApp: true })
    await expect(page.getByRole('button', { name: 'Изменить адрес qBittorrent' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('unsupported-address-dark-ru.png')
  })

  // #357: no address on the server: the address, and a login only where qBittorrent wants one.
  test('qBittorrent’s address, dark, Russian', async ({ page }) => {
    await openOnboarding(page, 'address')
    await expect(page.getByRole('textbox', { name: 'Адрес qBittorrent' })).toBeVisible()
    await expect(page).toHaveScreenshot('connect-address-dark-ru.png')
  })

  test('Prowlarr, dark, Russian', async ({ page }) => {
    await openOnboarding(page, 'prowlarr')
    await expect(page.getByRole('textbox', { name: 'Адрес Prowlarr' })).toBeVisible()
    await expect(page).toHaveScreenshot('prowlarr-dark-ru.png')
  })

  // #511: Find lists where the server found qBittorrent, one tap each.
  test('qBittorrent’s addresses found, dark, Russian', async ({ page }) => {
    await openOnboarding(page, 'address')
    await page.route('/api/settings/qbittorrent/find', (route) =>
      route.fulfill({ json: { addresses: ['http://qbittorrent:8080', 'http://192.168.1.20:8080'] } }),
    )
    await page.getByRole('button', { name: 'Найти qBittorrent' }).click()
    await expect(page.getByRole('button', { name: 'http://192.168.1.20:8080' })).toBeVisible()
    // Off the button just pressed, so it doesn't show its hover in some runs and not in others.
    await page.mouse.move(0, 0)
    await settle(page)
    await expect(page).toHaveScreenshot('connect-address-found-dark-ru.png')
  })

  // Two addresses may differ only in the port, so a long one wraps rather than being cut (#804).
  test('long addresses found, on a 320px phone, dark, Russian', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await openOnboarding(page, 'address')
    const host = 'http://qbittorrent-nox.media-server.svc.cluster.local'
    await page.route('/api/settings/qbittorrent/find', (route) => route.fulfill({ json: { addresses: [`${host}:8080`, `${host}:18080`] } }))
    await page.getByRole('button', { name: 'Найти qBittorrent' }).click()
    await expect(page.getByRole('button', { name: `${host}:18080` })).toBeVisible()
    await page.mouse.move(0, 0)
    await settle(page)
    await expect(page).toHaveScreenshot('connect-address-found-long-320-dark-ru.png')
  })

  // The hint's button is too long to stand beside its text on a phone, so it goes under it (#804).
  test('localhost in a container, the host’s address offered, on a 320px phone, dark, Russian', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await openOnboarding(page, 'address')
    await page.route('/api/settings/qbittorrent', (route) =>
      route.fulfill({ status: 502, json: { error: 'unreachable', failure: 'refused', container: { hostAddress: 'http://host.docker.internal:8080' } } }),
    )
    await page.getByRole('textbox', { name: 'Адрес qBittorrent' }).fill('http://localhost:8080')
    await page.getByRole('button', { name: 'Подключить' }).click()
    const use = page.getByRole('button', { name: 'Подставить этот адрес' })
    await expect(use).toBeVisible()
    await use.evaluate((button) => button.scrollIntoView({ block: 'center' }))
    await page.mouse.move(0, 0)
    await settle(page)
    await expect(page).toHaveScreenshot('connect-localhost-320-dark-ru.png')
  })

  test('a wrong password, dark, Russian', async ({ page }) => {
    await openOnboarding(page, 'connect', { wrongLogin: true })
    await page.getByRole('textbox', { name: 'Логин' }).fill('admin')
    await page.getByLabel('Пароль').fill('wrong')
    await page.getByRole('button', { name: 'Подключить' }).click()
    await expect(page.getByText('Неверный логин или пароль')).toBeVisible()
    await expect(page).toHaveScreenshot('connect-invalid-dark-ru.png')
  })
})

test.describe('Kinopeer’s own login, phone', () => {
  test('setting the password, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { signIn: 'set-up' })
    await expect(page.getByRole('heading', { name: 'Задайте пароль' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('set-up-password-dark-ru.png')
  })

  test('signing in, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { signIn: 'sign-in' })
    await expect(page.getByRole('heading', { name: 'Вход в Kinopeer' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('sign-in-dark-ru.png')
  })

  test('a wrong password, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { signIn: 'sign-in' })
    await page.getByLabel('Пароль').fill('wrong password')
    await page.getByRole('button', { name: 'Войти' }).click()
    await expect(page.getByText('Неверный пароль')).toBeVisible()
    // Off the button, which the click left in its hover shade (#287).
    await page.mouse.move(0, 0)
    await expect(page).toHaveScreenshot('sign-in-invalid-dark-ru.png')
  })

  test('too many wrong passwords, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { signIn: 'throttled' })
    await page.getByLabel('Пароль').fill('wrong password')
    await page.getByRole('button', { name: 'Войти' }).click()
    await expect(page.getByRole('alert')).toHaveText(/Попробуйте через 15 минут/)
    await expect(page).toHaveScreenshot('sign-in-throttled-dark-ru.png')
  })
})

test.describe('Kinopeer’s own login, desktop', () => {
  test.use(DESKTOP)

  test('setting the password, dark, Russian', async ({ page }) => {
    await openApp(page, '/', { signIn: 'set-up' })
    await expect(page.getByRole('heading', { name: 'Задайте пароль' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-set-up-password-dark-ru.png')
  })

  test('signing in, light, English', async ({ page }) => {
    await openApp(page, '/', { signIn: 'sign-in', theme: 'light', lang: 'en' })
    await expect(page.getByRole('heading', { name: 'Sign in to Kinopeer' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-sign-in-light-en.png')
  })
})
