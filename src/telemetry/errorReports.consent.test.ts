import { captureException, close, flush } from '@sentry/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TELEMETRY_PROJECTS } from '../test/fixtures'
import { startErrorReports } from './errorReports'

// A file of its own, as `errorReports.uncaught.test.ts` is: the SDK's transport keeps the `fetch` it
// finds once per module, so after another test that sent, this one's fake would see nothing either way.

afterEach(async () => {
  await close()
})

it('sends nothing for an error while the switch is off, and the error once it’s on', async () => {
  const relay = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', relay)
  let errors = false
  startErrorReports({ consent: () => ({ errors }), version: '1.3.0', webui: false, dsn: TELEMETRY_PROJECTS.sentryDsn, url: () => 'http://192.168.1.10:8080/' })
  captureException(new Error('x'))
  await flush(1000)
  expect(relay).not.toHaveBeenCalled()
  // The same fake sees the next error, so the silence above is the switch's.
  errors = true
  captureException(new TypeError('y'))
  await flush(1000)
  expect(relay.mock.calls.map(([url]) => String(url))).toEqual(['/relay/sentry'])
})
