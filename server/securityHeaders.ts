import type { Middleware } from './prowlarr.ts'

/**
 * Headers every answer of Kinopeer's server carries, the app's files and the bridges' alike: in
 * production (server/main.ts) and from the dev and preview servers, which run the same routes
 * (vite.config.ts). No Strict-Transport-Security: Kinopeer is opened over plain HTTP on the home
 * network as well as over umbrelOS's HTTPS, and a browser told to use HTTPS only would stop
 * opening it there.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  // Nothing is read as another type than it's sent as, a page passed on by a bridge included.
  'X-Content-Type-Options': 'nosniff',
  // No other site shows Kinopeer in a frame, to have its buttons clicked unseen. umbrelOS opens
  // apps in a tab of their own, not a frame.
  'X-Frame-Options': 'DENY',
  // A link out (an indexer's page, TMDB) doesn't tell the site Kinopeer's address.
  'Referrer-Policy': 'same-origin',
  // What Kinopeer never uses isn't there for a script to ask for.
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  // A page Kinopeer opens, or that opens Kinopeer, gets no hold on its window. Browsers apply it
  // over HTTPS only.
  'Cross-Origin-Opener-Policy': 'same-origin',
}

/**
 * What a page of Kinopeer may load and run: only its own files. No inline script (index.html's
 * theme script is /theme.js for this), so neither a script injected into a page nor a
 * `javascript:` link runs; images also as `data:` URLs, which Vite inlines small ones as (TMDB's
 * logo in Settings). The API calls, the service worker and the manifest are all same-origin.
 * `base-uri` and `form-action` keep an injected tag from sending the app's links or forms
 * elsewhere, and `frame-ancestors` is `X-Frame-Options` for browsers that read only this.
 *
 * Not from the dev server, whose pages run Vite's inline scripts: production and `vite preview`
 * send it (`contentSecurityPolicy`), so the test stand runs under it.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

/**
 * What a page of the Alternative WebUI may load and run (#360). qBittorrent's own policy for an
 * Alternative WebUI is only `frame-ancestors 'self'`, with `upgrade-insecure-requests` over its own
 * HTTPS (`WebApplication::configure` in its src/webui/webapplication.cpp, 5.2 and 5.3), so the build
 * puts this one into index.html as a `<meta>` (`webuiPolicyPlugin` in vite.config.ts), and a browser
 * applies both. The same as CONTENT_SECURITY_POLICY but for what the page calls itself, with no
 * Kinopeer server in between: TMDB, through Kinopeer's proxy or with the user's key, and its images
 * from image.tmdb.org, and Prowlarr at whatever address the user gives it, over HTTP too when
 * qBittorrent is opened over HTTP on a home network, so any address, which takes in the telemetry
 * relay's worker too (TELEMETRY_RELAY in src/logic/telemetryProjects.ts). A `<meta>` can't carry
 * `frame-ancestors`, which browsers ignore there, and qBittorrent's header already says it.
 */
export const WEBUI_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "connect-src 'self' https: http:",
  "img-src 'self' data: https://image.tmdb.org",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ')

/** Sets CONTENT_SECURITY_POLICY on the answer, then hands the request on. */
export const contentSecurityPolicy: Middleware = (_request, response, next) => {
  response.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY)
  next()
}

/** Sets SECURITY_HEADERS on the answer, then hands the request on: the first of the server's routes. */
export const securityHeaders: Middleware = (_request, response, next) => {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value)
  next()
}
