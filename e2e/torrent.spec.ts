import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { atRest, BRIDGE_HEADERS, DESKTOP, LONG_CATEGORIES, everyTitleShown, openApp, settle, showWholePage } from './app.ts'
import { DUNE, duneTorrent, GB, GUESSED, infoHash, movieFiles, TORRENTS, torrentFiles } from './fixtures.ts'

test('downloading series with its files, dark, Russian', async ({ page }) => {
  await openApp(page, '/torrent/a2')
  await expect(page.getByRole('heading', { level: 1, name: 'Сёгун' })).toBeVisible()
  await page.getByRole('button', { name: 'Файлы' }).click()
  await page.getByRole('button', { name: /^Episodes/ }).click()
  await expect(page.getByText(/Shogun\.S01E01/)).toBeVisible()
  await showWholePage(page)
  await expect(page).toHaveScreenshot('series-dark-ru.png')
})

// The narrowest list: a folder's count, size and progress take two lines beside its priority. The boxes and priorities
// of a change on its way are off, a ticked box still showing its tick. A folder with nothing ticked is dimmed.
test('files on a 320px phone, a change on its way, light, Russian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await openApp(page, '/torrent/a2', { theme: 'light' })
  const episode = (index: number, season: number, progress: number, priority: number) =>
    ({ index, name: `Shogun.S01/Season ${season}/Shogun.S0${season}E0${index + 1}.2160p.WEB-DL.DDP5.1.H.265.mkv`, size: 106.87 * GB, progress, priority })
  await page.route('**/qbt/api/v2/torrents/files?*', (route) =>
    route.fulfill({ json: [episode(0, 1, 1, 0), episode(1, 1, 0.37, 1), episode(2, 1, 0, 6), episode(3, 2, 1, 0), episode(4, 3, 1, 0)] }))
  await page.route('**/qbt/api/v2/torrents/filePrio', () => {})
  await page.getByRole('button', { name: 'Файлы' }).click()
  await page.getByRole('button', { name: /^Season 1/ }).click()
  await page.getByRole('checkbox', { name: /S01E03/ }).click()
  await page.getByRole('checkbox', { name: 'Season 2' }).click()
  await expect(page.getByRole('checkbox', { name: 'Season 2' })).toBeDisabled()
  // Whole on the screen, clear of the tab bar.
  await showWholePage(page)
  await expect(page.getByRole('region', { name: /Файлы/ })).toHaveScreenshot('files-320-light-ru.png')
})

// The confirmation at its longest, on the narrowest phone: more files than it names, one whose place on the disk
// isn't sure, whole files beside them that may be renamed until a piece is there again, and qBittorrent's trash. Then the list a deletion was cut off in, its files in a folder, where a whole
// one's size keeps to its line beside the priority, with the button under it.
test('deleting the files that aren’t ticked, on a 320px phone, light, Russian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const root = 'Shogun.S01.2160p.WEB-DL'
  const name = (index: number) => `Shogun.S01E0${index + 1}.2160p.WEB-DL.DDP5.1.H.265.mkv`
  const names = Array.from({ length: 9 }, (_, index) => name(index))
  const torrents = TORRENTS.map((torrent) => ({ ...torrent, content_path: `/downloads/${torrent.hash === 'a2' ? root : torrent.name}` }))
  const left = { ...torrents.find((torrent) => torrent.hash === 'a2')!, hash: 'ff', name: 'Kinopeer temporary a2', tags: 'kinopeer:temporary' }
  await openApp(page, '/torrent/a2', { theme: 'light', torrents: [...torrents, left] })
  await page.route('**/qbt/api/v2/torrents/files?*', (route) =>
    route.fulfill({
      headers: BRIDGE_HEADERS,
      json: names.map((file, index) => ({ index, name: `${root}/Season 1/${file}`, size: 6.4 * GB, progress: 1, priority: index < 7 ? 0 : 1, piece_range: [index * 100, index * 100 + 100] })),
    }),
  )
  await page.route('**/qbt/api/v2/app/getDirectoryContent?*', (route) => {
    const folder = new URL(route.request().url()).searchParams.get('dirPath')!
    return route.fulfill({ headers: BRIDGE_HEADERS, json: (folder.includes('.unwanted') ? [name(5)] : names).map((file) => folder + file) })
  })
  await page.route('**/qbt/api/v2/app/preferences', (route) =>
    route.fulfill({ headers: BRIDGE_HEADERS, json: { torrent_content_remove_option: 'MoveToTrash', incomplete_files_ext: true } }),
  )
  await page.getByRole('button', { name: 'Файлы' }).click()
  await page.getByRole('button', { name: /^Удалить 7 файлов/ }).click()
  await expect(page.getByText('Останется 1 файл')).toBeVisible()
  await expect(page.getByText('медиасервер их не увидит')).toBeVisible()
  // Whole in the window, which on a phone this short it scrolls in.
  await page.setViewportSize({ width: 320, height: 1100 })
  await settle(page)
  await expect(page.getByRole('alertdialog')).toHaveScreenshot('delete-unselected-320-light-ru.png')
  await page.getByRole('button', { name: 'Отмена' }).click()
  await expect(page.getByRole('alertdialog')).toBeHidden()
  // Under its banner, which says the deletion may still run elsewhere, the button doesn't leave it for the screen's bottom.
  await page.setViewportSize({ width: 320, height: 700 })
  await page.getByRole('button', { name: 'Файлы' }).evaluate((toggle) => toggle.scrollIntoView())
  await expect(page.getByRole('checkbox', { name: /S01E01/ })).toBeInViewport()
  await expect(page.getByRole('button', { name: /^Удалить 7 файлов/ })).not.toBeInViewport()
  await showWholePage(page)
  await expect(page.getByRole('region', { name: /Файлы/ })).toHaveScreenshot('delete-unselected-interrupted-320-light-ru.png')

  // At work, a filled button is off, and its ring shows on the fill of one that is.
  await page.route('**/qbt/api/v2/torrents/delete', () => {})
  await page.getByRole('button', { name: /^Удалить 7 файлов/ }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click()
  await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Закрыть' })).toBeVisible()
  await settle(page)
  await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' })).toHaveScreenshot('delete-unselected-busy-320-light-ru.png')

  // The one in the list, at work too, still keeps a tap from the row behind it.
  await page.getByRole('alertdialog').getByRole('button', { name: 'Закрыть' }).click()
  const button = page.getByRole('button', { name: /^Удалить 7 файлов/ })
  await expect(button).toHaveAttribute('aria-busy', 'true')
  await button.scrollIntoViewIfNeeded()
  const at = await middle(button)
  expect(await button.evaluate((element, { x, y }) => element.contains(document.elementFromPoint(x, y)), at)).toBe(true)
})

/** Opens the torrent's Files with 24 episodes, the first `unticked` of them not ticked and whole on the disk. */
async function openLongList(page: Page, options: Parameters<typeof openApp>[2], unticked: number, files: string) {
  await openApp(page, '/torrent/a2', options)
  await page.route('**/qbt/api/v2/torrents/files?*', (route) =>
    route.fulfill({
      json: Array.from({ length: 24 }, (_, index) => ({ index, name: `Shogun.S01E${String(index + 1).padStart(2, '0')}.2160p.WEB-DL.mkv`, size: 106.87 * GB, progress: 1, priority: index < unticked ? 0 : 1, piece_range: [index * 100, index * 100 + 99] })),
    }),
  )
  await page.getByRole('button', { name: files }).click()
  await expect(page.getByRole('checkbox', { name: /S01E24/ })).toBeVisible()
  // The title found, whose release name under it moves the list down: a scroll before that would miss.
  await expect(page.getByRole('heading', { name: options?.lang === 'en' ? 'Shōgun' : 'Сёгун', exact: true }).last()).toBeVisible()
  await settle(page)
  // Off the buttons the scroll brings under it.
  await page.mouse.move(0, 0)
}

const middle = async (part: Locator) => {
  const { x, y, width, height } = (await part.boundingBox())!
  return { x: x + width / 2, y: y + height / 2 }
}

/**
 * Scrolls until a file's row passes under Delete, its progress bar behind the button and the middle of
 * its box `above` the button's top edge: far enough for its controls to keep in view the 24px axe asks of a
 * target, so a scroll's passing state takes no accessibility budget.
 */
async function scrollUnderDelete(page: Page, file: RegExp, above: number) {
  const box = page.getByRole('checkbox', { name: file })
  const button = page.getByRole('button', { name: /^(Удалить|Delete) \d+/ })
  // The list's start in view first: until then the button is held under it, lower than it sticks.
  await box.scrollIntoViewIfNeeded()
  const { y } = (await button.boundingBox())!
  await page.mouse.move((await middle(button)).x, y - 200)
  await page.mouse.wheel(0, (await middle(box)).y - (y - above))
  await expect.poll(async () => Math.abs((await middle(box)).y - (y - above))).toBeLessThan(1)
  await page.mouse.move(0, 0)
}

// Files not ticked at the top of a long list: Delete floats at the bottom of the screen, opaque over the
// row passing under it, and rests under the last one, none of them left behind it.
for (const { width, theme, lang, safeBottom } of [
  { width: 390, theme: 'dark', lang: 'ru', safeBottom: 34 },
  { width: 390, theme: 'light', lang: 'ru', safeBottom: 0 },
  { width: 320, theme: 'light', lang: 'ru', safeBottom: 0 },
  { width: 320, theme: 'dark', lang: 'en', safeBottom: 0 },
] as const) {
  test.describe(`a long list on a ${width}px phone, ${theme}, ${lang}`, () => {
    test.use({ viewport: { width, height: 700 }, locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('deleting the files that aren’t ticked, in view partway through the list and at its end', async ({ page }) => {
      await openLongList(page, { theme, lang }, 20, lang === 'ru' ? 'Файлы' : 'Files')
      await page.evaluate((inset) => document.documentElement.style.setProperty('--safe-bottom', `${inset}px`), safeBottom)
      await settle(page)
      await scrollUnderDelete(page, /S01E16/, 6)
      await expect(page).toHaveScreenshot(`delete-unselected-stuck-${width}-${theme}-${lang}.png`)
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await expect(page).toHaveScreenshot(`delete-unselected-end-${width}-${theme}-${lang}.png`)
    })
  })
}

// Only the button floats over the rows: what's seen under it, down to the tab bar, takes its taps.
test('a file’s box in view under the button that deletes the files that aren’t ticked, tapped', async ({ page }) => {
  await openLongList(page, {}, 3, 'Файлы')
  const button = page.getByRole('button', { name: /^Удалить 3 файла/ })
  const box = page.getByRole('checkbox', { name: /S01E16/ })
  await box.scrollIntoViewIfNeeded()
  // Midway between the button and the tab bar.
  const { y, height } = (await button.boundingBox())!
  const top = (await page.getByRole('navigation').boundingBox())!.y
  await page.evaluate((by) => window.scrollBy(0, by), (await middle(box)).y - (y + height + top) / 2)
  const at = await middle(box)
  expect(at.y).toBeGreaterThan(y + height)
  const sent = page.waitForRequest('**/qbt/api/v2/torrents/filePrio')
  await page.mouse.click(at.x, at.y)
  expect((await sent).postData()).toContain('id=15')
})

// A box's 44px reach out of the list on the left, past the button that hides the box itself.
test('a tap just beside the button that deletes the files that aren’t ticked, a file’s box hidden behind it', async ({ page }) => {
  await openLongList(page, {}, 3, 'Файлы')
  await scrollUnderDelete(page, /S01E16/, -24)
  const { x, y, height } = (await page.getByRole('button', { name: /^Удалить 3 файла/ }).boundingBox())!
  await page.mouse.click(x - 5, y + height / 2)
  await expect(page.getByRole('alertdialog')).toBeVisible()
})

// Files deleted by a page that was closed before it could ask for the recheck, a phone's and the narrowest one.
for (const { width, theme } of [{ width: 390, theme: 'dark' }, { width: 320, theme: 'light' }] as const) {
  test(`files deleted with the recheck still to be asked for, on a ${width}px phone, ${theme}, Russian`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const torrents = TORRENTS.map((torrent) => (torrent.hash === 'a2' ? { ...torrent, tags: 'kinopeer:recheck' } : torrent))
    await openApp(page, '/torrent/a2', { theme, torrents })
    await page.route('**/qbt/api/v2/torrents/files?*', (route) =>
      route.fulfill({
        json: [0, 1, 2].map((index) => ({ index, name: `Shogun.S01E0${index + 1}.2160p.WEB-DL.mkv`, size: 6.4 * GB, progress: 1, priority: index < 2 ? 0 : 1, piece_range: [index * 100, index * 100 + 99] })),
      }),
    )
    await page.getByRole('button', { name: 'Файлы' }).click()
    await expect(page.getByText('перепроверка торрента не закончена')).toBeVisible()
    await showWholePage(page)
    await expect(page.getByRole('region', { name: /Файлы/ })).toHaveScreenshot(`delete-unselected-not-rechecked-${width}-${theme}-ru.png`)
  })
}

test('with notifications set up, the switch in Download, dark, Russian', async ({ page }) => {
  await openApp(page, '/torrent/a2', { telegram: { bot: 'kinopeer_home_bot', chat: { name: 'Alex', type: 'private' }, refused: null } })
  await expect(page.getByRole('switch', { name: 'Уведомить о завершении' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('series-notify-dark-ru.png')
})

// Its status in words, which on a 320px phone leaves the size no room beside it, so the size goes under.
test('started past the queue, said in its status, on a 320px phone, dark, Russian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const torrents = TORRENTS.map((torrent) => (torrent.hash === 'a2' ? { ...torrent, state: 'forcedDL' as const, force_start: true } : torrent))
  await openApp(page, '/torrent/a2', { torrents })
  await expect(page.getByText('Загружается · вне очереди')).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('past-queue-320-dark-ru.png')
})

// Both buttons don't fit one row there, so they go one under the other, as Pause and Delete do (#858).
test('paused, on a 320px phone, dark, Russian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await openApp(page, '/torrent/a5')
  await expect(page.getByRole('button', { name: 'Продолжить' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('paused-320-dark-ru.png')
})

// A category too long for its row is cut, and the Category label beside it stays whole (#803).
test('a long category on a 320px phone, dark, Russian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const category = 'Documentaries and concert recordings from festivals'
  const torrents = TORRENTS.map((torrent) => (torrent.hash === 'a2' ? { ...torrent, category } : torrent))
  await openApp(page, '/torrent/a2', { torrents })
  const row = page.getByRole('button', { name: `Категория: ${category}` })
  // Into the middle of the screen, clear of the tab bar.
  await row.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await settle(page)
  await expect(row).toHaveScreenshot('long-category-320-dark-ru.png')
})

test('title guessed from the release name, dark, Russian', async ({ page }) => {
  await openApp(page, '/torrent/b1', { torrents: [...TORRENTS, GUESSED] })
  await expect(page.getByRole('heading', { level: 1, name: 'Начало' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('guess-dark-ru.png')
})

/** What More says beside its dot when no title was found. */
const UNMATCHED = 'Торрент не сопоставлен с фильмом или сериалом'

test('no title found, a dot on More, dark, Russian', async ({ page }) => {
  // TMDB finds nothing for its name.
  await openApp(page, '/torrent/a9')
  await expect(page.getByRole('button', { name: /^Ещё действия/ })).toHaveAccessibleDescription(UNMATCHED)
  await settle(page)
  await expect(page).toHaveScreenshot('no-title-dark-ru.png')
})

test('no title found, a dot on More, light, Russian', async ({ page }) => {
  // More is the same dark glass in both themes, and so is its dot.
  await openApp(page, '/torrent/a9', { theme: 'light' })
  await expect(page.getByRole('button', { name: /^Ещё действия/ })).toHaveAccessibleDescription(UNMATCHED)
  await settle(page)
  await expect(page).toHaveScreenshot('no-title-light-ru.png')
})

test('no title found, its menu with Match title in the accent, dark, Russian', async ({ page }) => {
  await openApp(page, '/torrent/a9')
  await expect(page.getByRole('button', { name: /^Ещё действия/ })).toHaveAccessibleDescription(UNMATCHED)
  await page.getByRole('button', { name: /^Ещё действия/ }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Сопоставить' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('no-title-menu-dark-ru.png')
})

// The status's chip lies on a sheet there, lighter than a card in the dark theme (#860). Queued has
// Paused's colors.
for (const { hash, title, status, shot } of [
  { hash: 'a5', title: 'Оппенгеймер', status: 'Пауза', shot: 'paused-menu-dark-ru.png' },
  { hash: 'a8', title: 'Во все тяжкие', status: 'Ошибка', shot: 'error-menu-dark-ru.png' },
]) {
  test(`a torrent’s menu, its status ${status}, dark, Russian`, async ({ page }) => {
    await openApp(page, `/torrent/${hash}`)
    await page.getByRole('button', { name: `Ещё действия: ${title}` }).click()
    await expect(page.getByRole('dialog', { name: title }).getByText(status, { exact: true })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot(shot)
  })
}

test('fixing the match, dark, Russian', async ({ page }) => {
  await openApp(page, '/torrent/b1', { torrents: [...TORRENTS, GUESSED] })
  await page.getByRole('button', { name: 'Ещё действия: Начало' }).click()
  await page.getByRole('dialog', { name: 'Начало' }).getByRole('button', { name: 'Исправить сопоставление' }).click()
  const sheet = page.getByRole('dialog', { name: 'Сопоставление' })
  await expect(sheet.getByRole('button', { name: /^Начало/ })).toBeVisible()
  await settle(page)
  await atRest(sheet)
  // A long list's sheet keeps its opening height with one result, its footer at the bottom.
  const footer = await sheet.locator('.ks-sheet-foot').boundingBox()
  expect(footer && footer.y + footer.height).toBe(page.viewportSize()?.height)
  await expect(page).toHaveScreenshot('change-title-dark-ru.png')
  // On a phone the sheet scrolls, its title row with the search and the type pinned over the results:
  // a search that finds most of the titles, on a phone as short as an iPhone SE, makes them run under it.
  await page.setViewportSize({ width: 390, height: 667 })
  await sheet.getByRole('searchbox').fill('а')
  await expect(sheet.getByRole('listitem')).not.toHaveCount(0)
  await expect(sheet.locator('[aria-busy="true"]')).toHaveCount(0)
  await sheet.evaluate((dialog) => dialog.scrollTo(0, dialog.scrollHeight))
  expect(await sheet.evaluate((dialog) => dialog.scrollTop)).toBeGreaterThan(0)
  await expect(sheet.getByRole('searchbox')).toBeInViewport()
  // Off the row the menu's button left it over, which would show its hover.
  await page.mouse.move(0, 0)
  await settle(page)
  await expect(page).toHaveScreenshot('change-title-scrolled-dark-ru.png')
})

test('changing the category, which moves the files, dark, Russian', async ({ page }) => {
  // Under automatic management, so the sheet shows where each category would move the files.
  const torrents = TORRENTS.map((item) => (item.hash === 'a2' ? { ...item, auto_tmm: true } : item))
  await openApp(page, '/torrent/a2', { torrents })
  await page.getByRole('button', { name: 'Категория: TV Shows' }).click()
  const sheet = page.getByRole('dialog', { name: 'Категория' })
  await sheet.getByText('Movies', { exact: true }).click()
  await expect(sheet.getByText('qBittorrent перенесёт файлы в /downloads/movies.')).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('category-dark-ru.png')
})

// A name that's one long word breaks, and the sheet doesn't scroll sideways (#804).
test('changing the category, long names on a 320px phone, dark, Russian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await openApp(page, '/torrent/a2', { categories: LONG_CATEGORIES })
  await page.getByRole('button', { name: /^Категория: / }).click()
  await expect(page.getByRole('dialog', { name: 'Категория' }).getByText(Object.keys(LONG_CATEGORIES)[2], { exact: true })).toBeVisible()
  // Off the row the click on the page's row left it over, which would show its hover.
  await page.mouse.move(0, 0)
  await settle(page)
  await expect(page).toHaveScreenshot('category-long-320-dark-ru.png')
})

test('keeping the files in the category’s folder, which moves them there, dark, Russian', async ({ page }) => {
  await openApp(page, '/torrent/a2')
  await page.getByRole('switch', { name: 'Хранить в папке категории' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Перенести в папку категории?' })
  await expect(dialog.getByText(/qBittorrent перенесёт файлы в \/downloads\/tv и дальше/)).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('auto-management-dark-ru.png')
})

test('missing files, dark, Russian', async ({ page }) => {
  await openApp(page, '/torrent/a8')
  await expect(page.getByRole('heading', { level: 1, name: 'Во все тяжкие' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('error-dark-ru.png')
})

test('naming a movie for a media server, dark, Russian', async ({ page }) => {
  await openApp(page, `/torrent/${DUNE.hash}`, { torrents: [DUNE] })
  await page.getByRole('button', { name: /^Ещё действия/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Назвать для медиасервера' }).click()
  const sheet = page.getByRole('dialog', { name: 'Назвать для медиасервера' })
  await expect(sheet.getByRole('button', { name: 'Переименовать' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('names-dark-ru.png')
})

// A release's own name may have no place to break: here `_` stands for its hyphens, and the files are named already (#804).
test('restoring a long original name, on a 320px phone, dark, Russian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const original = Buffer.from(duneTorrent().toString('latin1').replaceAll('WEB-DL', 'WEB_DL'), 'latin1')
  const hash = infoHash(original)
  await openApp(page, '/', { torrents: [{ ...DUNE, hash }] })
  await page.route('**/qbt/api/v2/torrents/export?*', (route) => route.fulfill({ contentType: 'application/x-bittorrent', headers: BRIDGE_HEADERS, body: original }))
  await page.route('**/qbt/api/v2/torrents/files?*', (route) => route.fulfill({ headers: BRIDGE_HEADERS, json: movieFiles('Дюна - Часть вторая (2024)') }))
  await page.getByRole('button', { name: 'Ещё действия: Дюна: Часть вторая' }).click()
  // The click below scrolls the menu to its item, by less while the sheet still slides in.
  await atRest(page.getByRole('dialog'))
  await page.getByRole('dialog').getByRole('button', { name: 'Назвать для медиасервера' }).click()
  await page.getByRole('button', { name: 'Вернуть исходные имена' }).click()
  await expect(page.getByRole('dialog', { name: 'Вернуть исходные имена' }).getByRole('button', { name: 'Вернуть' })).toBeVisible()
  await settle(page)
  await expect(page).toHaveScreenshot('names-restore-long-320-dark-ru.png')
})

test.describe('light, English', () => {
  test.use({ locale: 'en-US' })

  test('naming a series for a media server, with a video whose episode isn’t read', async ({ page }) => {
    await openApp(page, '/torrent/a2', { theme: 'light', lang: 'en' })
    // The Shōgun release with an extra beside its episodes, which naming leaves as it is and lists.
    const files = torrentFiles()
    const extra = { index: files.length, name: 'Shogun.S01.2160p/Extras/Making of.mkv', size: 2 * GB, progress: 1, priority: 1 }
    await page.route('**/qbt/api/v2/torrents/files?*', (route) => route.fulfill({ json: [...files, extra], headers: BRIDGE_HEADERS }))
    await page.getByRole('button', { name: /^More actions/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Name for a media server' }).click()
    const sheet = page.getByRole('dialog', { name: 'Name for a media server' })
    const unread = sheet.getByRole('region', { name: 'Episode not read' })
    await unread.scrollIntoViewIfNeeded()
    await expect(unread).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('names-series-light-en.png')
  })
})

test.describe('desktop drawer', () => {
  test.use(DESKTOP)

  test('over Downloads, dark, Russian', async ({ page }) => {
    await openApp(page, '/torrent/a2')
    const drawer = page.getByRole('dialog', { name: 'Сёгун' })
    await expect(drawer.getByRole('heading', { level: 2, name: 'Сёгун' })).toBeVisible()
    await drawer.getByRole('button', { name: 'Файлы' }).click()
    await drawer.getByRole('button', { name: /^Episodes/ }).click()
    await expect(drawer.getByText(/Shogun\.S01E01/)).toBeVisible()
    await everyTitleShown(page)
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-drawer-dark-ru.png')
  })

  for (const theme of ['dark', 'light'] as const) {
    test(`deleting the files that aren’t ticked, in view partway through a long list, ${theme}, Russian`, async ({ page }) => {
      await openLongList(page, { theme }, 3, 'Файлы')
      await everyTitleShown(page)
      await settle(page)
      // The priority beside the box reaches lower.
      await scrollUnderDelete(page, /S01E16/, 12)
      await expect(page.getByRole('dialog', { name: 'Сёгун' })).toHaveScreenshot(`desktop-drawer-delete-stuck-${theme}-ru.png`)
    })
  }

  // The drawer's progress card lies on --sunken, darker than any other background a status chip
  // sits on in the light theme, so its Completed chip has contrast of its own to keep (#432).
  test.describe('light, English', () => {
    test.use({ locale: 'en-US' })

    test('a completed torrent', async ({ page }) => {
      await openApp(page, '/torrent/a6', { theme: 'light', lang: 'en' })
      const drawer = page.getByRole('dialog', { name: 'The Bear' })
      await expect(drawer.getByText('Completed', { exact: true })).toBeVisible()
      await everyTitleShown(page)
      await settle(page)
      await expect(page).toHaveScreenshot('desktop-drawer-completed-light-en.png')
    })

    test('restoring the names a movie was named over', async ({ page }) => {
      await openApp(page, `/torrent/${DUNE.hash}`, { torrents: [DUNE], theme: 'light', lang: 'en' })
      const openNames = async () => {
        await page.getByRole('dialog', { name: 'Dune: Part Two' }).getByRole('button', { name: /^More actions/ }).click()
        await page.getByRole('menuitem', { name: 'Name for a media server' }).click()
      }
      await openNames()
      await page.getByRole('button', { name: 'Rename' }).click()
      await expect(page.getByText('Files of “Dune: Part Two” named for a media server')).toBeVisible()
      await openNames()
      await page.getByRole('button', { name: 'Restore original names' }).click()
      const sheet = page.getByRole('dialog', { name: 'Restore original names' })
      await expect(sheet.getByRole('button', { name: 'Restore' })).toBeVisible()
      await settle(page)
      await expect(page).toHaveScreenshot('desktop-names-restore-light-en.png')
    })
  })

  /** The drawer of the torrent TMDB finds nothing for, its More with the dot. */
  const openUnmatched = async (page: Page) => {
    await openApp(page, '/')
    await everyTitleShown(page)
    await page.getByRole('link', { name: /Unknown\.Nature/ }).click()
    const more = page.getByRole('dialog', { name: /^Unknown\.Nature/ }).getByRole('button', { name: /^Ещё действия/ })
    await expect(more).toHaveAccessibleDescription(UNMATCHED)
    return more
  }

  test('no title found, a dot on More, dark, Russian', async ({ page }) => {
    await openUnmatched(page)
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-drawer-no-title-dark-ru.png')
  })

  test('no title found, its menu with Match title in the accent, dark, Russian', async ({ page }) => {
    await (await openUnmatched(page)).click()
    await expect(page.getByRole('menuitem', { name: 'Сопоставить' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-drawer-no-title-menu-dark-ru.png')
  })

  test('over the title page it was opened from, back to it on Escape, dark, Russian', async ({ page }) => {
    await openApp(page, '/title/movie/693134')
    await expect(page.getByRole('heading', { level: 1, name: 'Дюна: Часть вторая' })).toBeVisible()
    const card = page.getByRole('region', { name: /^В загрузках/ }).getByRole('link').first()
    await card.click()
    const drawer = page.getByRole('dialog', { name: 'Дюна: Часть вторая' })
    await expect(drawer.getByRole('heading', { level: 2, name: 'Дюна: Часть вторая' })).toBeVisible()
    await settle(page)
    await expect(page).toHaveScreenshot('desktop-drawer-over-title-dark-ru.png')

    // A real Escape on a native <dialog>, which jsdom only simulates.
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/title\/movie\/693134$/)
    await expect(card).toBeFocused()
  })
})
