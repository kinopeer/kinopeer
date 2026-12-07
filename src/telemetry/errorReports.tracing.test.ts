import { close, flush } from '@sentry/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TELEMETRY_PROJECTS } from '../test/fixtures'
import { startErrorReports } from './errorReports'
import { IDLE_MS } from '../logic/tracing'
import { screenMeasurer, traceScreen, traceTorrentList } from './tracing'

// A file of its own: the SDK and the tracer each wrap `fetch` once per page, so a test after another
// that started them would see neither through its own fake.

afterEach(async () => {
  vi.useRealTimers()
  await close()
})

it('sends a traced screen through the SDK’s transport to the relay, with the trace carried to the server', async () => {
  const relay = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', relay)
  vi.spyOn(Math, 'random').mockReturnValue(0)
  // The screen's timers only: the page's clock stays real, which the times below are read by.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  startErrorReports({ consent: () => ({ errors: true, installId: 'install-1' }), version: '1.3.0', webui: false, dsn: TELEMETRY_PROJECTS.sentryDsn, url: () => 'http://192.168.1.10:8080/title/movie/9876543210' })
  traceScreen('/title/movie/9876543210')
  await fetch('/tmdb/movie/9876543210?language=ru')
  traceTorrentList()
  screenMeasurer()({ search: 1234 })
  await vi.advanceTimersByTimeAsync(IDLE_MS)
  // The SDK's flush waits on its own timer.
  vi.useRealTimers()
  await flush(1000)
  const call = relay.mock.calls.find(([url]) => String(url) === '/tmdb/movie/9876543210?language=ru')
  expect(new Headers(call?.[1]?.headers).get('sentry-trace')).toMatch(/^[0-9a-f]{32}-[0-9a-f]{16}-1$/)
  const envelope = relay.mock.calls.find(([url]) => String(url) === '/relay/sentry')
  const [header, item, body] = String(envelope?.[1]?.body).trimEnd().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  expect(header).toMatchObject({ dsn: TELEMETRY_PROJECTS.sentryDsn })
  expect(item).toMatchObject({ type: 'transaction' })
  expect(body).toMatchObject({ type: 'transaction', transaction: '/title/:type/:id', spans: [{ description: 'GET /tmdb/movie/:id', tags: { link: 'kinopeer' } }] })
  // The speed metrics (#646) go with it as they were read, past the SDK's transport.
  expect(body.measurements).toEqual({ torrent_list: { value: expect.any(Number), unit: 'millisecond' }, search: { value: 1234, unit: 'millisecond' } })
  // By the page's own clock, in seconds since the epoch: the page load from when the page opened, its end after that, by now.
  const [start, end] = [body.start_timestamp as number, body.timestamp as number]
  expect(start).toBe(performance.timeOrigin / 1000)
  expect(end).toBeGreaterThan(start)
  expect(end).toBeLessThanOrEqual(Date.now() / 1000)
  expect(String(envelope?.[1]?.body)).not.toMatch(/9876543210|language|192\.168/)
}, 10_000)
