import { expect, test } from './test.ts'
import { resetStand } from './control.ts'

/**
 * Safari since 26.6, as its networking process ends (#947): every MessageChannel the page has is
 * closed, with no event, while ones made later work. Chromium has no such process, so the page gets
 * what tells WebKit from it and a way to close its channels.
 */
test('what loads still shows once Safari has closed the channels the page had', async ({ page }) => {
  await resetStand({})
  await page.addInitScript(() => {
    const ports: MessagePort[] = []
    const Channel = window.MessageChannel
    Object.assign(window, {
      GestureEvent: class extends UIEvent {},
      MessageChannel: class extends Channel {
        constructor() {
          super()
          ports.push(this.port1, this.port2)
        }
      },
      closeChannels: () => ports.splice(0).forEach((port) => port.close()),
    })
  })
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Загрузки' }).getByRole('listitem').first()).toBeVisible()

  await page.evaluate(() => (window as unknown as { closeChannels: () => void }).closeChannels())

  await page.getByRole('navigation', { name: 'Основное' }).getByRole('link', { name: 'Поиск' }).click()
  await page.getByRole('searchbox', { name: 'Поиск' }).fill('Сёгун')
  await expect(page.getByRole('link', { name: /Сёгун/ })).toBeVisible()
})
