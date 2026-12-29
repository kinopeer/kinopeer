/**
 * Kinopeer's telemetry relay for the WebUI build, a Cloudflare Worker (docs/DEVELOPMENT.md → The
 * telemetry relay): the WebUI build has no Kinopeer server to send its error reports and usage
 * statistics through, so its pages send them here, and the worker forwards them to Kinopeer's own
 * Sentry and PostHog projects as Kinopeer's server does (server/telemetryRelay.ts, whose `relay` it
 * runs, with the same paths and checks):
 *
 * https://relay.kinopeer.com/relay/sentry → Kinopeer's Sentry project
 * https://relay.kinopeer.com/relay/posthog/batch/ → https://eu.i.posthog.com/batch/
 *
 * A worker's subrequest carries only the headers it's given, so the vendors get none of the
 * client's address (Cloudflare's "CF-Connecting-IP in Worker subrequests"): they see Cloudflare's.
 * PostHog would take the country from that address, so each usage event gets the caller's own, which
 * Cloudflare knows, and nothing finer (#931); an error report gets no location at all.
 * Nothing is logged (wrangler.jsonc). Calls are limited per IP (an IPv6 caller's /64, as the TMDB
 * proxy counts), against a script that would spend Kinopeer's quotas.
 *
 * CORS headers go only to a page on a private origin (`isPrivateOrigin`, the TMDB proxy's rule and
 * the WebUI build's), where qBittorrent serves Kinopeer as its Alternative WebUI; a page on a public
 * origin can still send (a POST with a plain content type needs no preflight) but not read the
 * answer, and a JSON one gets no preflight, so the WebUI build behind a public domain sends nothing
 * that needs one (docs/SPEC.md's decision log, 2026-12-05).
 */
import { isPrivateOrigin } from '../src/logic/privateOrigin.ts'
import { fail, isRelayTarget, relay, type RelayDeps } from '../server/telemetryRelay.ts'
import { limitKey, type RateLimiter } from '../tmdb-proxy/worker.ts'

/** The worker's bindings (wrangler.jsonc). */
export interface Env {
  /** Workers' rate limiting, keyed by the caller's IP; every environment in wrangler.jsonc has one. */
  LIMITER?: RateLimiter
}

/** What Cloudflare says of a request beside the request itself (its docs: Request → IncomingRequestCfProperties). */
type CloudflareRequest = Request & { cf?: { country?: string | null } }

/** What Cloudflare gives in place of a country: none known, and Tor. */
const NO_COUNTRY = new Set(['XX', 'T1'])

/**
 * What each usage event gets: the caller's country, under the name PostHog's own GeoIP step gives it,
 * so both builds' countries read as one property, and `$geoip_disable`, which has that step leave the
 * event alone rather than write the country of Cloudflare's address. With no country known the event
 * goes without one, never with one the page claims.
 */
function countryProperties(request: CloudflareRequest): Record<string, unknown> {
  const country = request.cf?.country
  return { $geoip_country_code: country && !NO_COUNTRY.has(country) ? country : undefined, $geoip_disable: true }
}

/** What a browser keeps a preflight for, in seconds: two hours, Chromium's cap. */
const PREFLIGHT_MAX_AGE = '7200'

/** Response headers a page's script may read beyond the safelisted ones: Sentry's and PostHog's waits, which their SDKs honour. */
const EXPOSED_HEADERS = 'Retry-After, X-Sentry-Rate-Limits'

/** `response` with the CORS headers for `origin`, only for a private one; a preflight also gets what it asks. */
function withCors(response: Response, origin: string | null, preflight: boolean): Response {
  const answer = new Response(response.body, response)
  answer.headers.append('Vary', 'Origin')
  if (!isPrivateOrigin(origin)) return answer
  answer.headers.set('Access-Control-Allow-Origin', origin as string)
  answer.headers.set('Access-Control-Expose-Headers', EXPOSED_HEADERS)
  if (preflight) {
    answer.headers.set('Access-Control-Allow-Methods', 'POST')
    // Kept for a sender of a JSON body, preflighted for its Content-Type; Kinopeer's page sends plain text, which needs none.
    answer.headers.set('Access-Control-Allow-Headers', 'Content-Type')
    answer.headers.set('Access-Control-Max-Age', PREFLIGHT_MAX_AGE)
  }
  return answer
}

export async function handle(request: Request, env: Env, deps: Omit<RelayDeps, 'signal'> = {}): Promise<Response> {
  const origin = request.headers.get('Origin')
  if (request.method === 'OPTIONS') {
    // Answered without the limit or the vendors: a preflight only asks what the POST may send, and
    // is admitted only on a path the relay forwards.
    if (!isRelayTarget(new URL(request.url).pathname)) return withCors(fail(404, 'Not found'), origin, false)
    return withCors(new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS', 'Cache-Control': 'no-store' } }), origin, true)
  }
  // A worker deployed without its environment has no limiter; it mustn't read as "no limit".
  if (!env.LIMITER) return withCors(fail(500, 'The relay has no rate limiter'), origin, false)
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  if (!(await env.LIMITER.limit({ key: limitKey(ip) })).success) {
    return withCors(fail(429, 'Too many requests', { 'Retry-After': '60' }), origin, false)
  }
  return withCors(await relay(request, { ...deps, eventProperties: countryProperties(request) }), origin, false)
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env)
  },
}
