import { describe, expect, it } from 'vitest'
import { pageOf, scrubEvent } from './errorReports'
import { exampleSdkEvent, type ExampleErrorInput } from './exampleErrorReport'

const INPUT: ExampleErrorInput = {
  now: 1_765_000_000_000,
  eventId: 'e'.repeat(32),
  traceId: 't'.repeat(32),
  spanId: 's'.repeat(16),
  parentSpanId: 'p'.repeat(16),
  release: '1.3.0',
  environment: 'production',
  sdk: { name: 'sentry.javascript.react', version: '11.20.0' },
  url: 'http://192.168.1.10:8080/proxy/#/settings',
  titleUrl: 'http://192.168.1.10:8080/proxy/#/title/movie/603?q=The%20Matrix',
  callUrl: 'http://192.168.1.10:8080/proxy/api/v2/torrents/properties?hash=c9a3f0e1d2b4a5968778695a4b3c2d1e0f9a8b7c',
  script: 'http://192.168.1.10:8080/proxy/assets/index-Bx1.js',
  referrer: 'http://192.168.1.10:8080/proxy/?from=The%20Matrix',
  userAgent: 'Mozilla/5.0',
}

const page = pageOf(INPUT.url, true)
const scrubbed = scrubEvent(exampleSdkEvent(INPUT), { url: INPUT.url, page, build: 'webui', installId: 'install-1' })

describe('exampleSdkEvent', () => {
  // So Settings' example can't show less than a report carries: each field the scrubber may keep is there.
  it('carries every field an error report may carry, once scrubbed', () => {
    expect(Object.keys(scrubbed).sort()).toEqual(
      ['breadcrumbs', 'contexts', 'debug_meta', 'environment', 'event_id', 'exception', 'level', 'platform', 'release', 'request', 'sdk', 'tags', 'timestamp', 'transaction', 'user'].sort(),
    )
    expect(scrubbed).toEqual({
      event_id: INPUT.eventId,
      timestamp: INPUT.now / 1000,
      platform: 'javascript',
      level: 'error',
      release: '1.3.0',
      environment: 'production',
      sdk: { name: 'sentry.javascript.react', version: '11.20.0', settings: { infer_ip: 'never' } },
      transaction: '/settings',
      tags: { build: 'webui' },
      user: { id: 'install-1' },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: "Cannot read properties of undefined (reading '…')",
            stacktrace: { frames: [{ filename: 'app:///assets/index-Bx1.js', abs_path: 'app:///assets/index-Bx1.js', lineno: 1, colno: 48213, in_app: true }] },
            mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false },
          },
        ],
      },
      breadcrumbs: [
        { type: 'navigation', category: 'navigation', timestamp: INPUT.now / 1000 - 42, data: { from: '/title/movie/:id', to: '/settings' } },
        { type: 'http', category: 'fetch', level: 'info', timestamp: INPUT.now / 1000 - 41, data: { url: '/api/v2/torrents/properties', method: 'GET', status_code: 200 } },
      ],
      contexts: { trace: { trace_id: INPUT.traceId, span_id: INPUT.spanId, parent_span_id: INPUT.parentSpanId } },
      request: { headers: { 'User-Agent': 'Mozilla/5.0' } },
      debug_meta: { images: [{ type: 'sourcemap', code_file: 'app:///assets/index-Bx1.js', debug_id: '7a1e5c3b-9d2f-4e8a-b6c0-1f4d3e2a5b9c' }] },
    })
  })

  it('has what the scrubber drops, so the example shows it dropped: the hash, a function, the queries, the proxy’s path, a click, a console line, the cookie', () => {
    const raw = JSON.stringify(exampleSdkEvent(INPUT))
    for (const dropped of ['c9a3f0e1', 'TorrentRow', 'The%20Matrix', '/proxy/', 'Download', 'console', 'kinopeer_session']) {
      expect(raw).toContain(dropped)
      expect(JSON.stringify(scrubbed)).not.toContain(dropped)
    }
  })
})
