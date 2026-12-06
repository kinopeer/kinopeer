import type { CapturedEvent, UsageTransport } from './usageCapture.ts'

/**
 * A transport for `createUsageCapture` over PostHog's batch API (`POST /batch/` with the project
 * key as `api_key` and the events as `batch`), the same for the server, which sends to PostHog EU,
 * and for a client that sends through Kinopeer's relay. No PostHog library: the API is one request,
 * and the server's image has no `node_modules`.
 *
 * Pure logic the server will send through too (#648): `.ts` import paths.
 */

export interface PostHogBatchOptions {
  /** The batch endpoint: PostHog's or the relay's. */
  readonly url: string
  /** The PostHog project key, public by design. */
  readonly apiKey: string
  readonly headers?: Readonly<Record<string, string>>
  /** Lets a page's last batch go out as it closes (the body must stay under 64 KiB). */
  readonly keepalive?: boolean
  /**
   * Sends the JSON body as `text/plain`, a content type a cross-origin POST needs no CORS preflight
   * for, so a page's batch to a relay on another origin is one request, which a closing page's
   * `keepalive` carries. Kinopeer's relays read the body as JSON whatever its type and forward it as
   * `application/json`; PostHog itself is sent `application/json`.
   */
  readonly plainText?: boolean
  /** `manual` gives the batch up on a redirect rather than following it (a proxy's sign-in). */
  readonly redirect?: 'follow' | 'manual'
  readonly timeoutMs?: number
  readonly fetch?: typeof fetch
}

/** Long enough for a slow link, short enough that a stalled batch doesn't hold a connection. */
export const BATCH_TIMEOUT_MS = 15_000

export class PostHogBatchError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`PostHog's batch API answered ${status}`)
    this.name = 'PostHogBatchError'
    this.status = status
  }
}

export function postHogBatchTransport(options: PostHogBatchOptions): UsageTransport {
  const { url, apiKey, headers = {}, keepalive = false, plainText = false, redirect = 'follow', timeoutMs = BATCH_TIMEOUT_MS, fetch: send = fetch } = options
  return async (events: readonly CapturedEvent[]) => {
    const response = await send(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': plainText ? 'text/plain;charset=UTF-8' : 'application/json' },
      body: JSON.stringify({ api_key: apiKey, batch: events }),
      keepalive,
      redirect,
      // fetch's default credentials, same-origin: a proxy in front of Kinopeer's relay (Umbrel's
      // app_proxy) signs in with its cookie, and a relay on another origin gets none.
      signal: AbortSignal.timeout(timeoutMs),
    })
    // The body says nothing the status doesn't; cancelled so the connection is let go at once.
    await response.body?.cancel()
    if (!response.ok) throw new PostHogBatchError(response.status)
  }
}
