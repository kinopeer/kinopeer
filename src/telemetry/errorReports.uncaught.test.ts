import { close, flush } from '@sentry/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TELEMETRY_PROJECTS } from '../test/fixtures'
import { startErrorReports } from './errorReports'

// A file of its own: the SDK wraps `fetch` for its breadcrumbs, and its transport keeps the `fetch` it
// finds, once per module, so a test after another that started it would see neither through its own fake.

afterEach(async () => {
  await close()
})

it('reports an error no one caught, through the integrations the client set up, with a breadcrumb of the call before it', async () => {
  const relay = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', relay)
  startErrorReports({ consent: () => ({ errors: true, installId: 'install-1' }), version: '1.3.0', webui: false, dsn: TELEMETRY_PROJECTS.sentryDsn, url: () => 'http://192.168.1.10:8080/title/movie/603' })
  await fetch('/qbt/api/v2/torrents/info?hash=8c4f1a2b')
  // How the browser hands the page an error no one caught: an `error` event on the window, which `globalHandlersIntegration` listens for.
  window.dispatchEvent(
    new ErrorEvent('error', { message: 'Uncaught TypeError: x', filename: 'http://192.168.1.10:8080/assets/index-Bx1.js', lineno: 1, colno: 2, error: new TypeError('No releases for The Matrix') }),
  )
  await flush(1000)
  const envelope = relay.mock.calls.find(([url]) => String(url) === '/relay/sentry')
  const [, , body] = String(envelope?.[1]?.body).split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  expect(body).toMatchObject({
    transaction: '/title/movie/:id',
    exception: { values: [{ type: 'TypeError', mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false } }] },
    breadcrumbs: [{ category: 'fetch', data: { method: 'GET', url: '/qbt/api/v2/torrents/info', status_code: 200 } }],
  })
  expect(String(envelope?.[1]?.body)).not.toMatch(/Matrix|8c4f1a2b|192\.168/)
})
