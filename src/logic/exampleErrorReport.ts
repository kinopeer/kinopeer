import type { SdkEvent } from './errorReports'

/**
 * Settings' example error report (#652): an event as Sentry's SDK hands it to `beforeSend`, with
 * every field the scrubber (`scrubEvent`) can keep and, beside them, what it drops: an error whose
 * message names the key a property was read with, a frame of the page's own file with its function's
 * name, the pages visited and a call with their queries, a click, a cookie, the SDK's own extras. The
 * scrubber's output, never this, is what Settings shows, so the example can't show less than an error
 * report carries.
 */
export interface ExampleErrorInput {
  /** When it's made, in milliseconds, and its random IDs. */
  now: number
  eventId: string
  traceId: string
  spanId: string
  parentSpanId: string
  release: string
  environment: string
  /** The SDK's own name and version, as it gives them. */
  sdk: { name?: string; version?: string }
  /** The page's address now, where the error is thrown. */
  url: string
  /** A title page of this build, with its search: the page the person came from. */
  titleUrl: string
  /** The page that opened this one (`document.referrer`), which the SDK sends as `Referer`; empty for none. */
  referrer: string
  /** A call to qBittorrent's API with a torrent's hash in its query, as this build makes it. */
  callUrl: string
  /** One of the page's own scripts, as the browser loaded it. */
  script: string
  userAgent: string
}

/** A page's address as the SDK's history breadcrumbs give one on the page's own origin: its path, query and fragment. */
function relative(url: string): string {
  const { pathname, search, hash } = new URL(url)
  return `${pathname}${search}${hash}`
}

/** A torrent's hash, made up: the key a property was read with, and a call's query. */
const HASH = 'c9a3f0e1d2b4a5968778695a4b3c2d1e0f9a8b7c'

/**
 * The SDK's event for an error thrown on the page now, after a title's page, and caught by the page's own handler, with
 * the file it's in stamped with a debug ID. The debug ID is made up, in the form the builds' stamp gives (#663).
 */
export function exampleSdkEvent(input: ExampleErrorInput): SdkEvent {
  const seconds = input.now / 1000
  // As the SDK makes it, with its function's name and the browser's address of the file.
  const frame = { function: 'TorrentRow', filename: input.script, abs_path: input.script, lineno: 1, colno: 48213 }
  const headers = { 'User-Agent': input.userAgent, ...(input.referrer ? { Referer: input.referrer } : {}), Cookie: 'kinopeer_session=…' }
  return {
    event_id: input.eventId,
    timestamp: seconds,
    platform: 'javascript',
    level: 'error',
    release: input.release,
    environment: input.environment,
    exception: {
      values: [
        {
          type: 'TypeError',
          value: `Cannot read properties of undefined (reading '${HASH}')`,
          stacktrace: { frames: [frame] },
          mechanism: { type: 'auto.browser.global_handlers.onerror', handled: false },
        },
      ],
    },
    breadcrumbs: [
      { type: 'navigation', category: 'navigation', timestamp: seconds - 42, data: { from: relative(input.titleUrl), to: relative(input.url) } },
      { type: 'http', category: 'fetch', level: 'info', timestamp: seconds - 41, data: { method: 'GET', url: input.callUrl, status_code: 200 } },
      { category: 'ui.click', message: 'button.ks-btn "Download"' },
      { category: 'console', level: 'warning', message: HASH },
    ],
    contexts: { trace: { trace_id: input.traceId, span_id: input.spanId, parent_span_id: input.parentSpanId } },
    request: { headers },
    sdk: input.sdk,
    debug_meta: { images: [{ type: 'sourcemap', code_file: input.script, debug_id: '7a1e5c3b-9d2f-4e8a-b6c0-1f4d3e2a5b9c' }] },
  }
}

